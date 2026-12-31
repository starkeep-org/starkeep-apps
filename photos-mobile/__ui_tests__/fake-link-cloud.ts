/**
 * The cloud's public-link routes, as `src/photos/public-links.ts` reaches them
 * from the phone, with the link rules of starkeep-core's cloud data server:
 * any number of links per album or photo, listed oldest first, and "Not found"
 * for a link that is already gone.
 *
 * A test puts it behind the app with
 * `jest.mock("../src/platform", () => require("./fake-link-cloud").platform)`.
 */
import { ALBUM_LABEL_KEY } from "@starkeep/photos-albums";

type Source =
  | { readonly kind: "label"; readonly key: string; readonly value: string }
  | { readonly kind: "record"; readonly recordId: string };

export interface Share {
  readonly id: string;
  linkToken: string;
  readonly source: Source;
  readonly title: string;
  readonly createdAtMs: number;
  expiresAtMs: number | null;
}

const DAY = 24 * 60 * 60 * 1000;
const LIFETIMES: Record<string, number | null> = { "1d": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "1y": 365 * DAY, never: null };

function answer(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: async () => body } as unknown as Response;
}

class FakeLinkCloud {
  shares: Share[] = [];
  /**
   * How the next requests fare: "offline" never reach the cloud, "busy" ones
   * are turned away, "refused" ones come from an account without access,
   * "lost" ones take effect and lose their answer, and "cut" ones take effect
   * and lose their answer after its first bytes.
   */
  connection: "good" | "offline" | "busy" | "refused" | "lost" | "cut" = "good";
  /** The link that the cloud fails to stop, by its ID. It answers every other request. */
  refusesToStop: string | null = null;
  /** The main address that the cloud names with its links. An older cloud names none. */
  mainBaseUrl: string | undefined;
  /** Every request, as "GET", "POST", "PATCH" or "DELETE". */
  readonly requests: string[] = [];
  private gates: { method: string; gate: Promise<void> }[] = [];
  private seq = 0;

  reset(): void {
    this.shares = [];
    this.connection = "good";
    this.refusesToStop = null;
    this.mainBaseUrl = undefined;
    this.requests.length = 0;
    this.gates = [];
  }

  /** Make the next request with `method` wait until the test releases it. */
  hold(method: string): () => void {
    let release = () => {};
    this.gates.push({ method, gate: new Promise((resolve) => (release = resolve)) });
    return release;
  }

  addAlbumLink(albumId: string, expiresAtMs: number | null = null): Share {
    return this.add({ kind: "label", key: ALBUM_LABEL_KEY, value: albumId }, "Beach", expiresAtMs);
  }

  linksTo(id: string): Share[] {
    return this.shares.filter((s) => (s.source.kind === "label" ? s.source.value : s.source.recordId) === id);
  }

  private add(source: Source, title: string, expiresAtMs: number | null): Share {
    this.seq += 1;
    const share: Share = {
      id: `00000000-0000-0000-0000-${String(this.seq).padStart(12, "0")}`,
      linkToken: `tok${this.seq}`,
      source,
      title,
      createdAtMs: this.seq,
      expiresAtMs,
    };
    this.shares.push(share);
    return share;
  }

  readonly fetch = async (url: string, init?: { method?: string; body?: string }): Promise<Response> => {
    const method = init?.method ?? "GET";
    this.requests.push(method);
    const held = this.gates.findIndex((g) => g.method === method);
    if (held >= 0) await this.gates.splice(held, 1)[0]!.gate;
    // The connection as it is once the request leaves.
    if (this.connection === "offline") throw new TypeError("Network request failed");
    if (this.connection === "busy") return answer(503, { message: "Service Unavailable" });
    if (this.connection === "refused") return answer(403, { error: "This account has no data library on this cloud" });
    const result = this.handle(method, new URL(url).pathname, init?.body ? JSON.parse(init.body) : {});
    if (this.connection === "lost") throw new TypeError("Network request failed");
    if (this.connection === "cut") {
      return { ok: result.ok, status: result.status, json: () => Promise.reject(new TypeError("Network request failed")) } as Response;
    }
    return result;
  };

  private handle(method: string, path: string, body: Record<string, unknown>): Response {
    const id = path.replace(/^\/apps\/photos\/data\/public-shares\/?/, "");
    const { mainBaseUrl } = this;
    if (method === "GET") {
      return answer(200, { publicShares: this.shares.map((s) => ({ ...s })), mayPublish: true, mainBaseUrl });
    }
    const expiry = (lifetime: unknown) => {
      const ms = LIFETIMES[String(lifetime)]!;
      return ms === null ? null : Date.now() + ms;
    };
    if (method === "POST") {
      const share = this.add(body["source"] as Source, String(body["title"]), expiry(body["lifetime"]));
      return answer(201, { publicShare: { ...share }, mainBaseUrl });
    }
    const share = this.shares.find((s) => s.id === id);
    if (!share) return answer(404, { error: "Not found" });
    if (method === "DELETE" && id === this.refusesToStop) return answer(409, { error: "Try again" });
    if (method === "DELETE") {
      this.shares = this.shares.filter((s) => s !== share);
      return answer(200, { deleted: id });
    }
    if (body["lifetime"] !== undefined) share.expiresAtMs = expiry(body["lifetime"]);
    if (body["rotateLink"] === true) share.linkToken = `tok${(this.seq += 1)}`;
    return answer(200, { publicShare: { ...share }, mainBaseUrl });
  }
}

export const cloud = new FakeLinkCloud();

/** What `src/platform` gives the link code of a signed-in phone. */
export const platform = {
  currentLinkChannel: () => ({ baseUrl: "https://cloud.example", fetch: cloud.fetch }),
};
