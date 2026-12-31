/**
 * The picture of a public link when the member edits the photo's file in a
 * watched folder.
 *
 * The data server gives each content a record of its own and links a watched
 * file instead of copying it. After an edit the first record therefore keeps its
 * id and its fingerprint, while its original reads the new content. An album
 * holds the first record, so a picture of the new content would show a chat
 * something that the album does not hold.
 *
 * Photos' real route signs its requests to a data server that keeps its
 * originals as links into a folder on the disk, as the platform's does.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it } from "vitest";
import { clearAppCredentialsCache } from "@starkeep/app-client";
import { POST } from "../../src/routes/link-picture";

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const photo = (background: string, long = 800) =>
  sharp({ create: { width: long, height: long * 0.75, channels: 3, background } }).jpeg().toBuffer();

let dir: string;
let server: Server;
let base: string;
const earlierDir = process.env.STARKEEP_DIR;
/** The records by id: the fingerprint of each and the stored preview it has, if any. */
let records: Record<string, { hash: string; preview?: string }>;

/** The watcher finds `file`: a record for its content, and a link to the file. */
function watch(file: string): string {
  const hash = sha256(readFileSync(file));
  const id = `rec-${hash.slice(0, 8)}`;
  records[id] = { hash };
  symlinkSync(file, join(dir, "objects", hash));
  return id;
}

async function pictureOf(photoId: string) {
  const res = await POST(
    new Request("http://app.local/api/link-picture", { method: "POST", body: JSON.stringify({ photoId }) }),
  );
  expect(res.status).toBe(200);
  const { picture } = (await res.json()) as { picture: { recordId: string; bytes: string } | null };
  if (picture === null) return null;
  const { dominant } = await sharp(Buffer.from(picture.bytes, "base64")).stats();
  return { recordId: picture.recordId, shows: dominant.r > dominant.b ? "red" : "blue" };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "photos-link-picture-"));
  for (const name of ["app-creds", "objects", "folder"]) mkdirSync(join(dir, name));
  records = {};
  server = createServer((req, res) => {
    const url = new URL(req.url!, base);
    const json = (status: number, body: unknown) => res.writeHead(status).end(JSON.stringify(body));
    const object = /^\/data\/files\/(.+)$/.exec(url.pathname)?.[1];
    if (object) return res.writeHead(200).end(readFileSync(join(dir, "objects", object)));
    if (!req.headers["x-starkeep-app-sig"]) return json(401, { error: "unsigned" });
    const original = /^\/data\/records\/(.+)\/file-url$/.exec(url.pathname)?.[1];
    if (original) return json(200, { url: `${base}/data/files/${records[original]!.hash}` });
    const { id } = JSON.parse(url.searchParams.get("where")!) as { id: string };
    const { hash, preview } = records[id]!;
    const sizes = preview
      ? [{ fidelity: 1280, role: "smaller", record_id: "s", type: "image/jpeg", size_bytes: 1, placement: "here", url: `${base}/data/files/${preview}` }]
      : [];
    return json(200, {
      records: [{ id, type: "image/jpeg", mime_type: null, content_hash: hash, stand_ins: { category: "image", fidelity: 4000, status: "archivable", top: 1280, sizes } }],
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  writeFileSync(
    join(dir, "app-creds", "photos.json"),
    JSON.stringify({ appId: "photos", hmacSecret: "s", dataServerUrl: base }),
  );
  process.env.STARKEEP_DIR = dir;
  clearAppCredentialsCache();
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
  process.env.STARKEEP_DIR = earlierDir;
  clearAppCredentialsCache();
});

it("never shows the edited content as the photo that the album holds", async () => {
  const file = join(dir, "folder", "beach.jpg");
  writeFileSync(file, await photo("#c81e1e"));
  const inTheAlbum = watch(file);
  expect(await pictureOf(inTheAlbum)).toEqual({ recordId: inTheAlbum, shows: "red" });

  writeFileSync(file, await photo("#1e1ec8"));
  const edited = watch(file);
  expect(await pictureOf(inTheAlbum)).toBeNull();
  expect(await pictureOf(edited)).toEqual({ recordId: edited, shows: "blue" });
});

it("shows the album's photo from its stored preview after an edit", async () => {
  const file = join(dir, "folder", "beach.jpg");
  writeFileSync(file, await photo("#c81e1e"));
  const inTheAlbum = watch(file);
  records[inTheAlbum]!.preview = "preview-of-red";
  writeFileSync(join(dir, "objects", "preview-of-red"), await photo("#c81e1e", 1280));

  writeFileSync(file, await photo("#1e1ec8"));
  watch(file);
  expect(await pictureOf(inTheAlbum)).toEqual({ recordId: inTheAlbum, shows: "red" });
});
