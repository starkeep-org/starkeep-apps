/**
 * A stand-in for Photos in the cloud, with invented photos, for one browser on
 * this computer.
 *
 * It builds the client as the cloud bundle has it and serves it below
 * `/apps/photos`. Its own answers replace Photos' routes and everything behind
 * them: two libraries in memory, the list of views, and pictures that it
 * draws. The answers have the form of the real ones, and the rules that the
 * page relies on: a page continues after the last photo's place, a view opens
 * only its own reads, and an ended view answers 404 with `NO_LIBRARY_VIEW`.
 *
 * What it does not cover: the sign-in, the data server and its rights, and
 * the making of missing sizes.
 */
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { canonicalTarget, currentRenditionPolicies } from "../src/photos-lib/rendition-policy";

const BASE = "/apps/photos";
const POLICIES = currentRenditionPolicies();
export const VIEW_ID = "22222222-2222-4222-8222-222222222222";

export interface StandInPhoto {
  /** The same file has the same name in both libraries, and so the same id. */
  name: string;
  /** Null for a file without a date, such as a screenshot. */
  capturedAt: string | null;
  arrivedAt: string;
  portrait?: boolean;
  albums?: string[];
  caption?: string;
}

interface Kept extends StandInPhoto {
  id: string;
  albums: string[];
  /** The number of the change that brought it to its present state. */
  change: number;
}

const idOf = (name: string) => createHash("sha256").update(name).digest("hex").slice(0, 32);

/** Capture time downwards with unknown ones last, then arrival downwards, then the id. */
function compare(a: Kept, b: Kept): number {
  if (a.capturedAt !== b.capturedAt) {
    if (a.capturedAt === null) return 1;
    if (b.capturedAt === null) return -1;
    return a.capturedAt < b.capturedAt ? 1 : -1;
  }
  if (a.arrivedAt !== b.arrivedAt) return a.arrivedAt < b.arrivedAt ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export class StandInLibrary {
  private changes = 0;
  private readonly photos = new Map<string, Kept>();
  private readonly deleted = new Map<string, number>();
  readonly albums = new Map<string, { title: string; createdAtMs: number }>();
  /** The most photos in one page. */
  pageSize = 500;
  /** How long each answer takes, in milliseconds. */
  delay = 0;
  /** Whether the library answers, answers with a failure, or stays silent. */
  mood: "answers" | "fails" | "silent" = "answers";

  add(photo: StandInPhoto): string {
    const id = idOf(photo.name);
    this.photos.set(id, { ...photo, id, albums: photo.albums ?? [], change: ++this.changes });
    return id;
  }

  remove(id: string): void {
    if (this.photos.delete(id)) this.deleted.set(id, ++this.changes);
  }

  find(id: string): Kept | undefined {
    return this.photos.get(id);
  }

  /** The names of all photos, in the library's order. */
  names(): string[] {
    return this.inOrder().map((p) => p.name);
  }

  inOrder(): Kept[] {
    return [...this.photos.values()].sort(compare);
  }

  addAlbum(title: string): string {
    const id = idOf(`album ${title}`);
    this.albums.set(id, { title, createdAtMs: this.albums.size + 1 });
    return id;
  }

  changeAlbum(album: string, add: readonly string[], remove: readonly string[]): void {
    for (const photo of this.photos.values()) {
      const kept = photo.albums.filter((id) => id !== album);
      if (add.includes(photo.id)) photo.albums = [...kept, album];
      else if (remove.includes(photo.id)) photo.albums = kept;
    }
  }

  private render(photo: Kept) {
    const [width, height] = photo.portrait ? [3000, 4000] : [4000, 3000];
    return {
      id: photo.id,
      type: "image/jpeg",
      mime_type: "image/jpeg",
      size_bytes: 3_000_000,
      created_at: photo.arrivedAt,
      updated_at: new Date(Date.UTC(2026, 11, 1) + photo.change).toISOString(),
      sync_status: "synced",
      content_hash: photo.id,
      object_storage_key: `common-data/image/${photo.id}`,
      original_filename: `${photo.name}.jpg`,
      parent_id: null,
      metadata: { recordId: photo.id, width, height, captured_at: photo.capturedAt, exif_present: true },
      labels: photo.albums.map((value) => ({ app_id: "photos", key: "album", value, label: "photos/album" })),
    };
  }

  /** The answer of `library`, for each of its questions. */
  list(query: URLSearchParams) {
    const all = this.inOrder();
    const id = query.get("id");
    if (id !== null) return { records: all.filter((p) => p.id === id).map((p) => this.render(p)), nextCursor: null, policies: POLICIES };
    if (query.get("albums") === "only") {
      return { records: all.filter((p) => p.albums.length > 0).map((p) => this.render(p)), nextCursor: null, policies: POLICIES };
    }
    const cursor = query.get("cursor");
    const rest = cursor === null ? all : all.filter((p) => compare(p, JSON.parse(cursor) as Kept) > 0);
    const page = rest.slice(0, this.pageSize);
    return {
      records: page.map((p) => this.render(p)),
      nextCursor: rest.length > page.length ? JSON.stringify(page.at(-1)) : null,
      ...(cursor === null ? { since: String(this.changes) } : {}),
      policies: POLICIES,
    };
  }

  changesSince(since: number) {
    return {
      records: this.inOrder().filter((p) => p.change > since).map((p) => this.render(p)),
      deleted: [...this.deleted].filter(([, change]) => change > since).map(([id]) => id),
      hasMore: false,
      next: String(this.changes),
      policies: POLICIES,
    };
  }

  sizes(requests: Array<{ recordId: string; requiredLongEdge: number }>, owner: string) {
    return {
      policies: POLICIES,
      results: requests.map(({ recordId, requiredLongEdge }) => {
        const target = canonicalTarget(POLICIES.still, requiredLongEdge)!;
        const short = Math.round(target * 0.75);
        const [width, height] = this.find(recordId)?.portrait ? [short, target] : [target, short];
        return {
          recordId,
          status: "resolved",
          mediaKind: "still",
          policyVersion: POLICIES.still.version,
          canonicalTargetLongEdge: target,
          decision: {
            ideal: {
              id: `${recordId}-${target}`,
              available: true,
              longEdge: target,
              width,
              height,
              url: `/pictures/${owner}/${recordId}.svg?w=${width}&h=${height}`,
            },
          },
        };
      }),
    };
  }

  albumList() {
    return {
      albums: [...this.albums].map(([id, { title, createdAtMs }]) => ({ id, title, coverRecordId: null, createdAtMs })),
      deletedIds: [],
    };
  }
}

/** A landscape, in colours that the photo's id picks, with the photo's name. */
function picture(photo: Kept, width: number, height: number): string {
  const byte = (i: number) => parseInt(photo.id.slice(i * 2, i * 2 + 2), 16);
  const hue = (byte(0) / 255) * 360;
  const hill = (from: number, shade: number) => {
    const y = (i: number) => (from + (byte(i) / 255) * 0.18) * height;
    return `<path fill="hsl(${hue + 90} 35% ${shade}%)" d="M0 ${y(1)} Q${width * 0.25} ${y(2)} ${width * 0.5} ${y(3)} T${width} ${y(4)} V${height} H0Z"/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="hsl(${hue} 60% 55%)"/><stop offset="1" stop-color="hsl(${hue + 40} 80% 82%)"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#s)"/>
<circle cx="${(0.15 + (byte(5) / 255) * 0.7) * width}" cy="${0.28 * height}" r="${0.07 * width}" fill="#fff" opacity=".85"/>
${hill(0.5, 42)}${hill(0.66, 28)}
<text x="50%" y="93%" text-anchor="middle" font-family="sans-serif" font-size="${width / 20}" fill="#fff">${photo.name}</text></svg>`;
}

export interface StandInCloud {
  /** The address of Photos. */
  readonly url: string;
  readonly own: StandInLibrary;
  readonly theirs: StandInLibrary;
  /** The other member's address, while the member may view the photos. Null ends the view. */
  viewOf: string | null;
  /** Every request for data that reached the server, as `METHOD path`. */
  readonly requests: string[];
  /** The most requests for data under way at once since the last reset. */
  mostAtOnce: number;
  /** End every request that waits for a silent library, with a failure. */
  release(): void;
  /** Two empty libraries, and one member who lets this one view them. */
  reset(): void;
  close(): Promise<void>;
}

/** Build the client with the two facts that the cloud's bundle gives it (`vite.config.ts`). */
async function buildClient(outDir: string): Promise<void> {
  process.env.STARKEEP_APP_BASE_PATH = BASE;
  process.env.STARKEEP_FORCE_REMOTE = "true";
  const root = resolve(fileURLToPath(import.meta.url), "../..");
  await build({ root, configFile: join(root, "vite.config.ts"), logLevel: "warn", build: { outDir, emptyOutDir: true } });
}

const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".html": "text/html" };

async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of req) text += String(chunk);
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function startStandInCloud(port = 0): Promise<StandInCloud> {
  const client = await mkdtemp(join(tmpdir(), "photos-stand-in-"));
  await buildClient(client);

  let own = new StandInLibrary();
  let theirs = new StandInLibrary();
  let viewOf: string | null = null;
  let mostAtOnce = 0;
  let underWay = 0;
  const requests: string[] = [];
  const silent = new Set<() => void>();

  const answer = async (method: string, path: string, query: URLSearchParams, req: IncomingMessage): Promise<[number, unknown]> => {
    if (path === "/starkeep-runtime-config") return [200, { apiGatewayUrl: "http://stand-in.invalid", lambdaConcurrency: 10 }];
    if (path === "/api/session") return [200, { signedIn: true }];

    const received = viewOf === null ? [] : [{ id: VIEW_ID, ownerEmail: viewOf }];
    if (path === "/api/library-views" && method === "GET") return [200, { given: [], received }];
    const [, viewId, read] = /^\/api\/library-views\/([^/]+)(?:\/(.+))?$/.exec(path) ?? [];
    if (viewId && !read && method === "DELETE") {
      viewOf = null;
      return [200, { ended: viewId }];
    }
    const library = viewId ? theirs : own;
    await wait(library.delay);
    if (library.mood === "silent") {
      await new Promise<void>((done) => silent.add(done));
      return [500, { error: "no answer" }];
    }
    if (library.mood === "fails") return [500, { error: "down" }];
    if (viewId && viewOf === null) return [404, { error: "No such view", code: "NO_LIBRARY_VIEW" }];

    // The reads that both libraries have. A view has no other.
    const name = viewId ? read! : path.replace(/^\/api\/(photos\/)?/, "");
    if (method === "GET" && name === "library") return [200, library.list(query)];
    if (method === "POST" && name === "library/changes") return [200, library.changesSince(Number((await bodyOf(req)).since))];
    if (method === "POST" && name === "renditions") {
      const { requests: asked } = (await bodyOf(req)) as { requests: Array<{ recordId: string; requiredLongEdge: number }> };
      return [200, library.sizes(asked, viewId ? "theirs" : "own")];
    }
    if (method === "GET" && name === "albums") return [200, library.albumList()];
    const [, captioned] = /^captions\/(.+)$/.exec(name) ?? [];
    if (method === "GET" && captioned) return [200, { caption: library.find(captioned)?.caption ?? null }];
    if (viewId) return [400, { error: `a view does not open ${method} ${read}` }];

    if (name === "cover") return [200, { url: null }];
    if (name === "public-links") return [200, { available: true, mayPublish: true, viewerBaseUrl: null, links: [] }];
    if (method === "POST" && name === "albums") {
      const { title } = await bodyOf(req);
      const id = own.addAlbum(String(title));
      return [200, { album: own.albumList().albums.find((album) => album.id === id) }];
    }
    const [, album] = /^albums\/(\w+)\/members$/.exec(name) ?? [];
    if (method === "POST" && album) {
      const { add = [], remove = [] } = (await bodyOf(req)) as { add?: string[]; remove?: string[] };
      own.changeAlbum(album, add, remove);
      return [200, { ok: true }];
    }
    if (method === "PUT" && captioned) {
      const photo = own.find(captioned);
      if (photo) photo.caption = String((await bodyOf(req)).caption);
      return [200, { ok: true }];
    }
    const photo = own.find(name);
    if (photo && method === "DELETE") {
      own.remove(photo.id);
      return [200, { ok: true }];
    }
    if (photo && method === "GET") {
      const [width, height] = photo.portrait ? [3000, 4000] : [4000, 3000];
      return [200, {
        image: {
          id: photo.id, contentHash: photo.id, mimeType: "image/jpeg", objectStorageKey: "", sizeBytes: 3_000_000,
          createdAt: photo.arrivedAt, updatedAt: photo.arrivedAt, parentId: null, derivedKind: null, variants: {}, thumbHash: null,
          width, height, exif: { capturedAt: photo.capturedAt, present: true }, originalFilename: `${photo.name}.jpg`,
          effectiveDateTaken: photo.capturedAt ?? photo.arrivedAt, caption: photo.caption ?? null,
        },
      }];
    }
    if (path.startsWith("/api/vision/")) return [501, { error: "only on a computer" }];
    return [404, { error: `the stand-in has no ${method} ${path}` }];
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url!, "http://stand-in.invalid");
    const method = req.method!;
    const send = (status: number, type: string, content: string | Buffer) =>
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }).end(content);

    const [, owner, id] = /^\/pictures\/(own|theirs)\/(\w+)\.svg$/.exec(url.pathname) ?? [];
    if (owner) {
      const photo = (owner === "own" ? own : theirs).find(id!);
      if (!photo) return void send(404, "text/plain", "no such picture");
      return void send(200, "image/svg+xml", picture(photo, Number(url.searchParams.get("w")), Number(url.searchParams.get("h"))));
    }
    // For a person who tries the page: /stand-in?theirs=silent
    if (url.pathname === "/stand-in") {
      const mood = url.searchParams.get("theirs");
      if (mood !== "answers" && mood !== "fails" && mood !== "silent") return void send(400, "text/plain", "theirs: answers, fails or silent");
      theirs.mood = mood;
      release();
      return void send(200, "text/plain", `The other library now ${mood === "silent" ? "stays silent" : mood}.`);
    }
    if (!url.pathname.startsWith(BASE)) return void res.writeHead(302, { Location: `${BASE}/` }).end();

    const path = url.pathname.slice(BASE.length) || "/";
    if (path.startsWith("/api/") || path === "/starkeep-runtime-config") {
      const data = /^\/api\/(photos|albums|public-links|library-views)/.test(path);
      if (data) {
        requests.push(`${method} ${path}`);
        mostAtOnce = Math.max(mostAtOnce, ++underWay);
      }
      try {
        const [status, body] = await answer(method, path, url.searchParams, req);
        send(status, "application/json", JSON.stringify(body));
      } finally {
        if (data) underWay -= 1;
      }
      return;
    }
    // The client's files, and its page for every other address.
    const file = resolve(client, `.${decodeURIComponent(path)}`);
    const inside = extname(file) !== "" && file.startsWith(client + sep);
    const content = inside ? await readFile(file).catch(() => null) : await readFile(join(client, "index.html"));
    if (content === null) return void send(404, "text/plain", "no such file");
    send(200, TYPES[inside ? extname(file) : ".html"] ?? "application/octet-stream", content);
  };

  function release(): void {
    for (const done of silent) done();
    silent.clear();
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      // A page that closes takes its requests with it.
      if ((err as { code?: string }).code !== "ECONNRESET") console.error("[stand-in]", err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((done, failed) => {
    server.once("error", failed);
    server.listen(port, "127.0.0.1", done);
  });

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${BASE}/`,
    get own() {
      return own;
    },
    get theirs() {
      return theirs;
    },
    get viewOf() {
      return viewOf;
    },
    set viewOf(email) {
      viewOf = email;
    },
    requests,
    get mostAtOnce() {
      return mostAtOnce;
    },
    set mostAtOnce(n) {
      mostAtOnce = n;
    },
    release,
    reset() {
      release();
      own = new StandInLibrary();
      theirs = new StandInLibrary();
      viewOf = "sam@example.com";
      requests.length = 0;
      mostAtOnce = 0;
    },
    async close() {
      release();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      await rm(client, { recursive: true, force: true });
    },
  };
}

/** Two libraries that share a summer: photos of two cameras, six common files, screenshots without a date, and albums. */
export function fillLibraries({ own, theirs }: Pick<StandInCloud, "own" | "theirs">): void {
  const day = (n: number, hour = 12) => new Date(Date.UTC(2026, 11, 20, hour) - n * 86_400_000).toISOString();
  const lake = own.addAlbum("Lake");
  const garden = theirs.addAlbum("Garden");
  for (let i = 0; i < 90; i++) {
    own.add({
      name: `Lake ${i + 1}`,
      capturedAt: day(3 + i * 3),
      arrivedAt: day(2 + i * 3),
      portrait: i % 4 === 1,
      albums: i % 9 === 0 ? [lake] : [],
      ...(i === 0 ? { caption: "First ice on the lake" } : {}),
    });
  }
  for (let i = 0; i < 120; i++) {
    theirs.add({
      name: `Garden ${i + 1}`,
      capturedAt: day(1 + i * 2, 15),
      arrivedAt: day(i * 2),
      portrait: i % 5 === 2,
      albums: i % 10 === 0 ? [garden] : [],
      ...(i === 0 ? { caption: "The roses still bloom" } : {}),
    });
  }
  for (let i = 0; i < 6; i++) {
    const both = { name: `Picnic ${i + 1}`, capturedAt: day(10 + i, 9) };
    own.add({ ...both, arrivedAt: day(9), caption: "Our picnic" });
    theirs.add({ ...both, arrivedAt: day(8), caption: "A windy picnic" });
  }
  for (let i = 0; i < 5; i++) {
    own.add({ name: `Screenshot ${i + 1}`, capturedAt: null, arrivedAt: day(20 + i * 7), portrait: true });
    theirs.add({ name: `Ticket ${i + 1}`, capturedAt: null, arrivedAt: day(23 + i * 7), portrait: true });
  }
}
