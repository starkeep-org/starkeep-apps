// @vitest-environment jsdom
/**
 * The People view, over the real People routes.
 *
 * The browser's requests go to the route handlers themselves, with the face
 * results in a throwaway state directory, so what the view shows after an edit
 * is what the routes stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assignUnclusteredFaces, facesByPerson, renamePerson } from "@/vision/clustering";
import { encodeEmbedding, normalize } from "@/vision/embeddings";
import { FACE_MODEL_ID } from "@/vision/models";
import { readPeople } from "@/vision/people";
import { writeFaceSidecar } from "@/vision/sidecars";
import { FACE_SIDECAR_VERSION } from "@/vision/types";
import { writeVisionConfig } from "@/vision/config";
import { GET as facesGet } from "../src/routes/vision/faces";
import { GET as peopleGet, PUT as peoplePut } from "../src/routes/vision/people";
import { FaceOverlay } from "../src/photos-ui/components/vision/face-overlay";
import { PeopleView } from "../src/photos-ui/components/vision/people-view";

/** The labels the computer's data server holds: `recordId` → key → values. */
const sharedLabels = vi.hoisted(() => new Map<string, Map<string, string[]>>());

vi.mock("@starkeep/app-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@starkeep/app-client")>();
  return {
    ...actual,
    loadAppCredentials: async () => ({
      appId: "photos",
      hmacSecret: "s",
      dataServerUrl: "http://data.test",
    }),
    signedFetch: async (_creds: unknown, path: string, init?: RequestInit) => {
      if (path !== "/data/labels/values" || init?.method !== "POST") {
        return new Response("not found", { status: 404 });
      }
      const { labels } = JSON.parse(String(init.body)) as {
        labels: Array<{ recordId: string; key: string; values: string[] }>;
      };
      for (const { recordId, key, values } of labels) {
        const keys = sharedLabels.get(recordId) ?? new Map<string, string[]>();
        keys.set(key, values);
        sharedLabels.set(recordId, keys);
      }
      return Response.json({ ok: true });
    },
  };
});

let root: string;
let previousDir: string | undefined;

/** One face per photo, `angle` radians around the first two axes of a 4-d space. */
function seed(recordId: string, angle: number): void {
  writeFaceSidecar(recordId, {
    v: FACE_SIDECAR_VERSION,
    model: FACE_MODEL_ID,
    processedAt: "2026-12-11T00:00:00.000Z",
    w: 640,
    h: 480,
    faces: [
      {
        bbox: [10, 20, 30, 40],
        score: 0.9,
        kps: [
          [1, 1],
          [2, 1],
          [1.5, 2],
          [1, 3],
          [2, 3],
        ],
        embedding: encodeEmbedding(
          normalize(new Float32Array([Math.cos(angle), Math.sin(angle), 0, 0])),
        ),
        personId: null,
      },
    ],
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "starkeep-people-view-"));
  previousDir = process.env.STARKEEP_DIR;
  process.env.STARKEEP_DIR = root;
  sharedLabels.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const faces = /\/api\/vision\/faces\/([^/?]+)$/.exec(String(url));
      if (faces) {
        return facesGet(new Request(`http://localhost${String(url)}`), decodeURIComponent(faces[1]!));
      }
      if (!String(url).endsWith("/api/vision/people")) {
        return new Response("not found", { status: 404 });
      }
      if (init?.method === "PUT") {
        return peoplePut(new Request("http://localhost/api/vision/people", init));
      }
      return peopleGet();
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (previousDir === undefined) delete process.env.STARKEEP_DIR;
  else process.env.STARKEEP_DIR = previousDir;
  rmSync(root, { recursive: true, force: true });
});

describe("naming a group with a name already in use", () => {
  // Expected to fail until STA-252 is fixed: People keeps two rows with the
  // same name and offers nothing.
  it.fails("offers to merge the two groups of that name (PHOTOS-PEOPLE-040)", async () => {
    // Two photos of Alice in one group, and a third, far enough from them at
    // a strict threshold, in a group of its own.
    seed("alice-1.jpg", 0);
    seed("alice-2.jpg", 0.05);
    seed("alice-3.jpg", 0.6);
    assignUnclusteredFaces(0.9);
    expect(readPeople()).toHaveLength(2);
    const named = [...facesByPerson()].find(([, faces]) => faces.length === 2)![0];
    renamePerson(named, "Alice");

    const confirm = vi.fn((_message?: string) => false);
    vi.stubGlobal("confirm", confirm);
    render(<PeopleView onClose={() => {}} />);

    const unnamed = await waitFor(() => {
      const box = screen
        .getAllByPlaceholderText("Add a name")
        .find((input) => (input as HTMLInputElement).value === "");
      expect(box).toBeTruthy();
      return box as HTMLInputElement;
    });
    unnamed.focus();
    fireEvent.change(unnamed, { target: { value: "Alice" } });
    fireEvent.keyDown(unnamed, { key: "Enter" });
    // The offer may come before or after People saves the name, so the test
    // waits for the offer itself rather than for the save.
    const offers = () => [
      ...confirm.mock.calls.map(([message]) => String(message)).filter((m) => /merge/i.test(m)),
      ...screen
        .queryAllByText(/merge/i)
        .map((element) => element.textContent ?? "")
        .filter((text) => text.trim() !== "Merge"),
    ];
    await waitFor(() => expect(offers(), "People offers no merge").not.toEqual([]));
  });
});

describe("naming a group with a name too long to share", () => {
  // Expected to fail until STA-258 is fixed: Photos saves and shows the name,
  // and leaves it out of the shared labels without a word.
  it.fails(
    "says the name is too long to share, and keeps showing it in People and the viewer (PHOTOS-PEOPLE-063)",
    async () => {
      // 50 Chinese characters: 150 bytes, over the 128 a shared label holds.
      const longName = "王".repeat(50);
      seed("beach.jpg", 0);
      assignUnclusteredFaces(0.45);
      writeVisionConfig({ faces: { enabled: true, threshold: 0.45, publishLabels: true } });

      render(<PeopleView onClose={() => {}} />);
      const box = (await screen.findByPlaceholderText("Add a name")) as HTMLInputElement;
      box.focus();
      fireEvent.change(box, { target: { value: longName } });
      fireEvent.keyDown(box, { key: "Enter" });
      await waitFor(() => expect(readPeople()[0]!.name).toBe(longName));
      await waitFor(() => expect(sharedLabels.get("beach.jpg")?.get("faces")).toEqual([]));
      await waitFor(() =>
        expect((screen.getByPlaceholderText("Add a name") as HTMLInputElement).disabled).toBe(false),
      );

      expect((screen.getByPlaceholderText("Add a name") as HTMLInputElement).value).toBe(longName);
      expect(
        screen.queryByText(/too long/i),
        `People reads: ${document.body.textContent ?? ""}`,
      ).not.toBeNull();

      cleanup();
      render(<FaceOverlay recordId="beach.jpg" visible />);
      expect(await screen.findByText(longName)).toBeDefined();
    },
  );
});
