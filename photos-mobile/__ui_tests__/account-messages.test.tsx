/**
 * What Photos tells a member about the phone's sign-in: a sign-in refused
 * because the library belongs to another account, and a sign-in the cloud
 * operator ended.
 *
 * The sign-in runs the real `signInPhone` over a fake cloud, a fake sign-in
 * page and a fake Keystore. The ended sign-in runs the real token source over a
 * fake pool, which tells the real session listeners, as `platform.ts` wires
 * them. The grid's hooks are mocked, as in `photos-notices.test.tsx`.
 */
import { createHash, randomBytes } from "node:crypto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { createCloudTokenSource, createCognitoClient } from "@starkeep/protocol-primitives";
import {
  createSessionStore,
  notifySessionRejected,
  signInPhone,
  type SecureStore,
} from "../src/auth/session";
import type { AuthSessionResult } from "../src/auth/browser-sign-in";
import type { MobileNode } from "../src/node";
import { HomeScreen } from "../src/ui/HomeScreen";
import { SettingsScreen } from "../src/ui/SettingsScreen";
import { SignInScreen } from "../src/ui/SignInScreen";
import type { ForegroundWork } from "../src/ui/use-foreground-work";

const CLOUD = "https://d111111abcdef8.cloudfront.net";
const DOMAIN = "starkeep-1.auth.us-east-2.amazoncognito.com";
const AUTH = {
  region: "us-east-2",
  userPoolId: "us-east-2_Pool1",
  mobileClientId: "mobileclient1",
  cognitoDomain: DOMAIN,
};

jest.mock("../src/platform", () => ({
  signIn: (args: { baseUrl: string }) => mockSignIn(args),
  signOutThisPhone: async () => "revoked",
}));

/** Whether the phone is signed in to a cloud. */
let mockSignedIn = true;

jest.mock("../src/ui/use-library", () => ({
  useNode: () => ({
    state: {
      status: "ready",
      node: {},
      identity: {},
      clock: {},
      connection: mockSignedIn
        ? {
            kind: "session",
            baseUrl: "https://d111111abcdef8.cloudfront.net",
            email: "member@example.com",
          }
        : null,
    },
    // The app reopens the node, which comes up without its cloud.
    reopen: async () => undefined,
  }),
  useLibrary: () => ({
    items: [],
    loading: false,
    loaded: true,
    loadingMore: false,
    hasMore: false,
    loadMoreError: null,
    error: null,
    reload: async () => undefined,
    loadMore: async () => undefined,
  }),
  useStorage: () => ({ report: null, error: null, refresh: () => undefined, ceilings: null }),
}));
jest.mock("../src/ui/use-albums", () => ({ useAlbums: () => ({ cards: [], loaded: true }) }));
jest.mock("../src/ui/use-links", () => ({
  useLinks: () => ({
    sharedAlbumIds: new Set(),
    list: null,
    client: null,
    refresh: async () => undefined,
  }),
}));
jest.mock("../src/ui/use-share", () => ({
  useShare: () => ({ available: false, share: () => undefined }),
}));

const mockIdleWork: ForegroundWork = {
  syncing: false,
  syncError: null,
  updateNeeded: null,
  uploads: null,
  syncNow: () => undefined,
  signOut: async () => undefined,
  catchUpNow: async () => undefined,
  mediaAccess: "granted",
  requestMediaAccess: async () => undefined,
  importGate: "open",
  importWithoutPull: () => undefined,
};
jest.mock("../src/ui/use-foreground-work", () => ({ useForegroundWork: () => mockIdleWork }));

/** An in-memory `expo-secure-store`. */
function memoryStore(): SecureStore {
  const items = new Map<string, string>();
  return {
    getItemAsync: async (key) => items.get(key) ?? null,
    setItemAsync: async (key, value) => void items.set(key, value),
    deleteItemAsync: async (key) => void items.delete(key),
  };
}

function idToken(claims: Record<string, unknown>): string {
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
}

const sha256 = async (bytes: Uint8Array) =>
  new Uint8Array(createHash("sha256").update(bytes).digest());

/**
 * The cloud as a sign-in meets it: its discovery route, its managed login page
 * and token endpoint, and its pool's revocation. The page signs in `userId`.
 */
function cloudSigningIn(userId: string) {
  const fetchImpl = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url === `${CLOUD}/auth/config`)
      return new Response(JSON.stringify({ ...AUTH, deviceClientId: "d" }));
    if (url === `https://${DOMAIN}/oauth2/token`) {
      return new Response(
        JSON.stringify({
          id_token: idToken({
            sub: userId,
            email: "member@example.com",
            exp: 2_000_000_000,
            "cognito:groups": ["starkeep-users"],
          }),
          access_token: "access",
          refresh_token: "refresh-1",
          expires_in: 900,
        }),
      );
    }
    if (url === "https://cognito-idp.us-east-2.amazonaws.com/") return new Response("{}");
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return {
    async openAuthSession(url: string): Promise<AuthSessionResult> {
      const state = new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("state");
      return { type: "success", url: `starkeep-photos://auth/callback?code=code-1&state=${state}` };
    },
    randomBytes: (n: number) => new Uint8Array(randomBytes(n)),
    sha256,
    attestedKey: {
      generate: async () => ["bGVhZg=="],
      signDigest: async () => "c2ln",
      remove: async () => undefined,
    },
    fetch: fetchImpl,
  };
}

/** The phone's sign-in, as `platform.ts` runs it for the library on this phone. */
let mockSignIn: (args: { baseUrl: string }) => Promise<unknown>;

/** A rendered element, as the test renderer holds it. */
type Instance = typeof screen.UNSAFE_root;

/** The words a rendered element shows, nested text included. */
function textOf(instance: Instance): string {
  return instance.children
    .map((child: string | Instance) => (typeof child === "string" ? child : textOf(child)))
    .join("");
}

function allTexts(): string[] {
  return screen.UNSAFE_root.findAll((n: Instance) => n.type === "Text").map(textOf);
}

/** The words on every control the member can tap. */
function controlLabels(): string[] {
  const labels: string[] = screen.UNSAFE_root.findAll(
    (n: Instance) => typeof n.type !== "string" && typeof n.props.onPress === "function",
  )
    .map(textOf)
    .filter((label: string) => label !== "");
  return [...new Set(labels)];
}

beforeEach(() => {
  mockSignedIn = true;
});

describe("a phone whose library belongs to another member", () => {
  // STA-236: the screen tells the member to reset the phone's library first,
  // and Photos offers no way to do that.
  it.failing(
    "says that the library belongs to another account, and names a step Photos offers to use the phone (PHOTOS-MOB-064)",
    async () => {
      // Another member signed the phone in earlier, so the library is theirs.
      mockSignIn = (args) =>
        signInPhone(
          memoryStore(),
          { ...args, libraryOwner: "user-earlier" },
          cloudSigningIn("user-now"),
        );

      const signInScreen = render(
        <SignInScreen onSignedIn={async () => undefined} onCancel={() => undefined} />,
      );
      fireEvent.changeText(screen.getByPlaceholderText("https://…"), CLOUD);
      // The screen's title reads "Sign in" too; the button comes after it.
      fireEvent.press(screen.getAllByText("Sign in").at(-1)!);
      await waitFor(() =>
        expect(allTexts()).toContainEqual(expect.stringMatching(/\bbelongs to another account\b/i)),
      );
      const message = allTexts().find((text) => /\bbelongs to another account\b/i.test(text))!;
      const offered = controlLabels();
      signInScreen.unmount();

      // Settings, where the phone stays signed out.
      const node = {
        engine: null,
        uploads: null,
        libraryOwner: () => "user-earlier",
      } as unknown as MobileNode;
      const settings = render(
        <SettingsScreen
          node={{
            status: "ready",
            node,
            identity: {} as never,
            clock: {} as never,
            connection: null,
          }}
          storage={{
            report: null,
            error: null,
            refresh: () => undefined,
            ceilings: null,
            setCeiling: () => undefined,
          }}
          work={mockIdleWork}
          sessionEnded={null}
          onSignIn={() => undefined}
          onSignedOut={async () => undefined}
          onClose={() => undefined}
        />,
      );
      offered.push(...controlLabels());
      settings.unmount();

      // The grid's menu, signed out.
      mockSignedIn = false;
      render(<HomeScreen onConnect={() => undefined} />);
      fireEvent.press(screen.getByLabelText("Menu"));
      offered.push(...controlLabels());

      // "Sign in" names signing in as the other member, which this member
      // cannot do, "Cancel" leaves the phone as it is, and the grid's tabs and
      // its "Settings" item only lead elsewhere. The message names a step when
      // it holds every word of the step's label.
      const notSteps = new Set(["Sign in", "Cancel", "Photos", "Albums", "Settings"]);
      const steps = offered.filter((label) => !notSteps.has(label));
      const words = (text: string) =>
        text
          .toLowerCase()
          .replace(/\u2019/g, "'")
          .match(/[\p{L}\p{N}']+/gu) ?? [];
      const said = new Set(words(message));
      const named = steps.filter(
        (label) => words(label).length > 0 && words(label).every((word) => said.has(word)),
      );
      expect({ message, stepsTheMessageNames: named }).toEqual({
        message,
        stepsTheMessageNames: expect.arrayContaining([expect.any(String)]),
      });
    },
  );
});

describe("a phone whose sign-in a cloud operator ended", () => {
  // STA-238: Settings shows the sign-in service's own error text.
  it.failing(
    "says in Settings that the sign-in ended and that signing in again resumes syncing, with no error text from the sign-in service (PHOTOS-MOB-067)",
    async () => {
      render(<HomeScreen onConnect={() => undefined} />);

      // The operator chose "Sign out all devices", so the pool refuses the
      // phone's refresh token the next time the phone needs an ID token: within
      // fifteen minutes, when the open app's next sync asks for one.
      const store = createSessionStore(memoryStore());
      await store.write({ refreshToken: "refresh-1", email: "member@example.com" });
      const revokedPool = (async () =>
        new Response(
          JSON.stringify({
            __type: "NotAuthorizedException",
            message: "Refresh Token has been revoked",
          }),
          { status: 400 },
        )) as typeof fetch;
      const tokens = createCloudTokenSource({
        client: createCognitoClient({
          region: AUTH.region,
          userPoolClientId: AUTH.mobileClientId,
          fetch: revokedPool,
        }),
        store,
        onRejected: (reason) => {
          // The session is already cleared, and the node reopens without it.
          mockSignedIn = false;
          notifySessionRejected(reason);
        },
      });
      await act(async () => {
        await tokens.current();
      });

      fireEvent.press(screen.getByLabelText("Menu"));
      fireEvent.press(screen.getByText("Settings"));
      expect(screen.getByText("Storage")).toBeTruthy();

      const texts = allTexts();
      expect({
        explains: texts.some((text) =>
          /^(?=.*\bsign-in ended\b)(?=.*\bsign in again\b)/i.test(text),
        ),
        serviceText: texts.filter((text) => text.includes("Refresh Token has been revoked")),
        offersSignIn: screen.queryByText("Sign in") !== null,
      }).toEqual({ explains: true, serviceText: [], offersSignIn: true });
    },
  );
});
