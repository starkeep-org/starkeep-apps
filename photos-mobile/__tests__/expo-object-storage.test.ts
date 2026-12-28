/**
 * `ObjectStorageAdapter` over expo-file-system (item 11b).
 *
 * The fake filesystem below implements expo-file-system's *shape* — the
 * class-based `File` with `readableStream`, `writableStream` and an `open()`
 * handle carrying an `offset` — over an in-memory map. What that leaves untested
 * is whether expo-file-system honours its own documented behaviour, which only a
 * device settles and is recorded as a gap.
 *
 * The ranged read is the case worth the most attention: it is what video seeking
 * depends on, and reading from zero and discarding the prefix would satisfy
 * every assertion about *content* while turning a seek to the ten-minute mark
 * into a ten-minute read.
 */
import { createHash } from "node:crypto";
import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { ChecksumMismatchError, hashFactory, setHashFactory } from "@starkeep/storage-adapter";
import { ExpoObjectStorageAdapter } from "../src/storage/expo-object-storage";
import { fakeExpoFs } from "./helpers/fake-expo-fs";

const HASH = "abcdef0123456789".repeat(4);
const drain = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> => {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
};

let harness: ReturnType<typeof fakeExpoFs>;
let adapter: ExpoObjectStorageAdapter;

// Distinct per position, so an off-by-one is visible rather than hidden inside
// a run of identical bytes.
const PAYLOAD = new Uint8Array(Array.from({ length: 64 }, (_, i) => i));
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

beforeEach(async () => {
  harness = fakeExpoFs();
  adapter = new ExpoObjectStorageAdapter({ fs: harness.fs, basePath: "/docs/objects" });
  await adapter.init();
});

describe("basic storage", () => {
  it("round-trips bytes", async () => {
    await adapter.put(HASH, PAYLOAD);
    const result = await adapter.get(HASH);
    expect(result!.size).toBe(64);
    expect(Buffer.from(result!.data).equals(Buffer.from(PAYLOAD))).toBe(true);
  });

  it("reports absence rather than throwing", async () => {
    expect(await adapter.get("nope")).toBeNull();
    expect(await adapter.getStream("nope")).toBeNull();
    expect(await adapter.stat("nope")).toBeNull();
    expect(await adapter.has("nope")).toBe(false);
  });

  // Content-addressed keys are uniformly distributed hex, and a flat directory
  // of 60k entries is a listing nothing wants to perform.
  it("shards a bare hash into a two-character prefix", async () => {
    await adapter.put(HASH, PAYLOAD);
    expect([...harness.files.keys()].some((p) => p.includes(`/${HASH.slice(0, 2)}/`))).toBe(true);
  });

  it("leaves an already-pathed key alone", async () => {
    await adapter.put("common-data/image/ab/thing", PAYLOAD);
    expect(harness.files.has("/docs/objects/common-data/image/ab/thing")).toBe(true);
  });
});

describe("ranged reads", () => {
  beforeEach(async () => {
    await adapter.put(HASH, PAYLOAD);
  });

  it("returns exactly the requested inclusive range", async () => {
    const stream = await adapter.getStream(HASH, { start: 10, end: 19 });
    const bytes = await drain(stream!);
    // Ten bytes, because both ends are inclusive — matching HTTP and S3, so no
    // layer in between has to translate.
    expect(bytes.byteLength).toBe(10);
    expect(Buffer.from(bytes).equals(Buffer.from(PAYLOAD.subarray(10, 20)))).toBe(true);
  });

  it("reads to the end when no end is given", async () => {
    const bytes = await drain((await adapter.getStream(HASH, { start: 60 }))!);
    expect(Buffer.from(bytes).equals(Buffer.from(PAYLOAD.subarray(60)))).toBe(true);
  });

  // The property that makes seeking cheap. Reading from zero and slicing would
  // pass every content assertion above while doing the work this exists to
  // avoid.
  it("starts reading at the offset rather than from the beginning", async () => {
    await drain((await adapter.getStream(HASH, { start: 40, end: 47 }))!);
    expect(harness.state.rangedReads[0]!.offset).toBe(40);
    expect(harness.state.rangedReads.reduce((n, r) => n + r.length, 0)).toBe(8);
  });

  it("clamps an end past the end of the file", async () => {
    const bytes = await drain((await adapter.getStream(HASH, { start: 60, end: 9999 }))!);
    expect(bytes.byteLength).toBe(4);
  });

  it("returns an empty stream for a range past the end", async () => {
    const bytes = await drain((await adapter.getStream(HASH, { start: 999 }))!);
    expect(bytes.byteLength).toBe(0);
  });

  // A phone's open-file limit is low enough that a leak matters inside one
  // session, not just eventually.
  it("closes the handle when the range is fully read", async () => {
    await drain((await adapter.getStream(HASH, { start: 0, end: 63 }))!);
    expect(harness.state.openHandles).toBe(0);
  });

  it("closes the handle when a reader gives up early", async () => {
    const stream = await adapter.getStream(HASH, { start: 0, end: 63 });
    const reader = stream!.getReader();
    await reader.read();
    await reader.cancel();
    expect(harness.state.openHandles).toBe(0);
  });
});

describe("streamed writes", () => {
  const source = (bytes: Uint8Array) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });

  it("round-trips a streamed write", async () => {
    await adapter.putStream(HASH, source(PAYLOAD), { contentType: "image/jpeg" });
    const bytes = await drain((await adapter.getStream(HASH))!);
    expect(Buffer.from(bytes).equals(Buffer.from(PAYLOAD))).toBe(true);
    expect((await adapter.stat(HASH))?.contentType).toBe("image/jpeg");
  });

  it("accepts a stream matching the expected digest", async () => {
    await adapter.putStream(HASH, source(PAYLOAD), { expectedSha256Hex: sha256(PAYLOAD) });
    expect(await adapter.has(HASH)).toBe(true);
  });

  // The write goes to a temporary name and is moved into place, so a stream
  // that fails partway leaves nothing at the key. A half-written file there
  // would look exactly like a complete one to has() — which is how a corrupt
  // object becomes something the durability predicate counts as a replica.
  it("leaves nothing at the key when the digest disagrees", async () => {
    await expect(
      adapter.putStream(HASH, source(PAYLOAD), { expectedSha256Hex: "0".repeat(64) }),
    ).rejects.toThrow();
    expect(await adapter.has(HASH)).toBe(false);
  });

  it("leaves no temporary file behind after a failed write", async () => {
    await expect(
      adapter.putStream(HASH, source(PAYLOAD), { expectedSha256Hex: "0".repeat(64) }),
    ).rejects.toThrow();
    expect([...harness.files.keys()].filter((p) => p.endsWith(".partial"))).toEqual([]);
  });

  // The temp file used to be read whole and written across, because "expo-file-
  // system has no rename on the File class in this shape". It does. The copy
  // materialized the entire object one line after the streaming write that
  // existed to avoid materializing it — on a phone, for a video, that is the
  // allocation that kills the process.
  it("renames the temporary file rather than copying its bytes", async () => {
    await adapter.putStream(HASH, source(PAYLOAD));
    expect(harness.state.moves).toEqual([
      { from: `/docs/objects/ab/${HASH}.partial`, to: `/docs/objects/ab/${HASH}` },
    ]);
  });

  it("overwrites an object already at the key", async () => {
    await adapter.put(HASH, new Uint8Array([9, 9, 9]));
    await adapter.putStream(HASH, source(PAYLOAD));
    expect(Buffer.from((await adapter.get(HASH))!.data).equals(Buffer.from(PAYLOAD))).toBe(true);
  });
});

// JavaScript hashes slowly on a phone (`sha256Bytes` in `platform.ts`), so the
// check of a 4 MB photo would hold its thread for seconds.
describe("a streamed write on a phone that hashes files natively", () => {
  const inJavaScript = hashFactory();
  beforeEach(() => {
    setHashFactory(() => {
      throw new Error("hashed in JavaScript");
    });
    adapter = new ExpoObjectStorageAdapter({
      fs: harness.fs,
      basePath: "/docs/objects",
      hashUri: async (uri) => ({ hex: sha256(harness.files.get(uri)!) }),
    });
  });
  afterEach(() => setHashFactory(inJavaScript));
  const write = (expectedSha256Hex: string) =>
    adapter.putStream(HASH, new Response(PAYLOAD).body!, { expectedSha256Hex });

  it("keeps a file that matches its digest", async () => {
    await write(sha256(PAYLOAD));
    expect(Buffer.from((await adapter.get(HASH))!.data).equals(Buffer.from(PAYLOAD))).toBe(true);
  });

  it("keeps nothing of a file that does not", async () => {
    await expect(write("0".repeat(64))).rejects.toThrow(ChecksumMismatchError);
    expect(harness.files.size).toBe(0);
  });
});

describe("naming a file for the platform to send", () => {
  it("names a stored object", async () => {
    await adapter.put(HASH, PAYLOAD);
    expect(adapter.localFileUriFor(HASH)).toBe(`/docs/objects/ab/${HASH}`);
  });

  // Handing back a URI for a key this node does not hold would point the
  // uploader at a missing file: the transfer would fail rather than fall back
  // to the stream path, which is the one outcome the capability must not have.
  it("names nothing for a key it does not hold", () => {
    expect(adapter.localFileUriFor(HASH)).toBeNull();
  });
});

describe("what a phone cannot claim", () => {
  beforeEach(async () => {
    await adapter.put(HASH, PAYLOAD);
  });

  // Synthesising a hash here would be a lie about provenance: it would say the
  // store confirmed these bytes when nothing did. Callers must read null as
  // "unknown", never as "verified" and never as "mismatch".
  it("reports no checksum, because local storage verifies nothing", async () => {
    expect((await adapter.stat(HASH))?.checksumSha256).toBeNull();
  });

  it("reports instant availability, because there is no third state", async () => {
    expect((await adapter.stat(HASH))?.availability).toEqual({ state: "instant" });
  });

  it("satisfies a restore request rather than erroring", async () => {
    // A caller that restores defensively should not have to know which node it
    // is talking to. "already-in-progress" is the honest answer of the two
    // available — it means "do not wait on me", where "started" would invite
    // polling for a transition that never comes.
    await expect(adapter.restoreObject(HASH, { tier: "Standard", days: 1 })).resolves.toBe(
      "already-in-progress",
    );
  });

  // Tags are inert on a phone — there are no lifecycle rules — but stored so a
  // phone can answer the same questions a cloud node can.
  it("stores tags even though nothing acts on them", async () => {
    await adapter.setTags(HASH, { intent: "instant" });
    expect((await adapter.stat(HASH))?.contentType).toBeUndefined();
    await adapter.setTags(HASH, { ladder: "complete" });
    expect(await adapter.has(HASH)).toBe(true);
  });

  // This used to throw, on the argument that nothing on the phone path lists
  // object storage. That stopped being true when the resident-set index gained
  // a reconcile: the index is a cache of what this store holds, and a cache
  // with no way to be rebuilt drifts silently — a process killed between
  // `delete()` and the index update leaves a row claiming bytes that are gone.
  it("lists every stored key by walking the tree", async () => {
    await adapter.put(HASH, PAYLOAD);
    const other = "b".repeat(64);
    await adapter.put(`common-data/image/${other.slice(0, 2)}/${other}`, PAYLOAD);

    const { keys } = await adapter.list("");
    expect(keys).toContain(`common-data/image/${other.slice(0, 2)}/${other}`);
    expect(keys).toContain(`${HASH.slice(0, 2)}/${HASH}`);
  });

  it("filters by prefix", async () => {
    await adapter.put(HASH, PAYLOAD);
    const shared = `common-data/image/aa/${"c".repeat(64)}`;
    await adapter.put(shared, PAYLOAD);

    expect((await adapter.list("common-data/")).keys).toEqual([shared]);
  });

  // A sidecar is this adapter's own bookkeeping and a `.tmp.` file is a write
  // still in flight. Reporting either as a stored object would have a reconcile
  // adopt something that is not one — and, for the sidecar, charge a budget for
  // a few bytes of JSON under a key no record names.
  it("does not report sidecars or half-written files as objects", async () => {
    await adapter.put(HASH, PAYLOAD, { contentType: "image/jpeg" });
    harness.files.set(`/docs/objects/common-data/image/aa/x.tmp.1`, PAYLOAD);

    const { keys } = await adapter.list("");
    expect(keys.some((k) => k.endsWith(".meta.json"))).toBe(false);
    expect(keys.some((k) => k.includes(".tmp."))).toBe(false);
  });
});

describe("deleting", () => {
  it("removes the object and its sidecar", async () => {
    await adapter.put(HASH, PAYLOAD, { contentType: "image/jpeg" });
    await adapter.delete(HASH);
    expect(await adapter.has(HASH)).toBe(false);
    expect([...harness.files.keys()].filter((p) => p.endsWith(".meta.json"))).toEqual([]);
  });

  it("is a no-op for something that is not there", async () => {
    await expect(adapter.delete("nope")).resolves.toBeUndefined();
  });
});

describe("moving a key prefix", () => {
  // Binding a library renames the `local` user segment on disk. See
  // `src/library-binding.ts`.
  const local = (name: string) => `common-data/local/image/ab/${name}`;
  const bound = (name: string) => `common-data/u1/image/ab/${name}`;

  it("moves every file under the prefix, sidecars with it", async () => {
    await adapter.put(local("one"), PAYLOAD, { contentType: "image/avif" });
    await adapter.put(local("two"), PAYLOAD);

    expect(adapter.movePrefix("common-data/local/", "common-data/u1/")).toBe(true);

    expect(await adapter.has(local("one"))).toBe(false);
    expect((await adapter.get(bound("one")))!.contentType).toBe("image/avif");
    expect(await adapter.has(bound("two"))).toBe(true);
    expect(harness.fs.directory("/docs/objects/common-data/local").exists).toBe(false);
  });

  it("merges into files already there, keeping the destination's copy", async () => {
    await adapter.put(bound("one"), PAYLOAD);
    await adapter.put(local("one"), new Uint8Array([9]));
    await adapter.put(local("two"), PAYLOAD);

    adapter.movePrefix("common-data/local/", "common-data/u1/");
    expect(harness.state.renames).toEqual([]);

    expect((await adapter.get(bound("one")))!.size).toBe(64);
    expect(await adapter.has(bound("two"))).toBe(true);
    expect((await adapter.list("common-data/")).keys.sort()).toEqual([bound("one"), bound("two")]);
  });

  // `put` writes in place, so a stop in the middle leaves the start of a file.
  it("keeps the whole file where a stopped write left a shorter one under the new name", async () => {
    await adapter.put(bound("one"), PAYLOAD.slice(0, 10));
    await adapter.put(bound("two"), new Uint8Array(0));
    await adapter.put(local("one"), PAYLOAD);
    await adapter.put(local("two"), PAYLOAD);
    adapter.movePrefix("common-data/local/", "common-data/u1/");
    expect((await adapter.get(bound("one")))!.data).toEqual(PAYLOAD);
    expect((await adapter.get(bound("two")))!.data).toEqual(PAYLOAD);
    expect((await adapter.list("")).keys.sort()).toEqual([bound("one"), bound("two")]);
  });

  // Android answers an empty list for a folder that it fails to read.
  it("deletes no file that the walk did not see", async () => {
    await adapter.put(bound("one"), PAYLOAD);
    await adapter.put(local("two"), PAYLOAD);
    const { directory } = harness.fs;
    let failures = 1;
    harness.fs.directory = (path) => {
      const dir = directory(path);
      if (!path.endsWith("/common-data/local")) return dir;
      const list = dir.list.bind(dir);
      return Object.defineProperty(dir, "list", { value: () => (failures-- > 0 ? [] : list()) });
    };
    expect(() => adapter.movePrefix("common-data/local/", "common-data/u1/")).toThrow(/still holds files/);
    expect((await adapter.get(local("two")))!.data).toEqual(PAYLOAD);

    adapter.movePrefix("common-data/local/", "common-data/u1/");
    expect((await adapter.list("")).keys.sort()).toEqual([bound("one"), bound("two")]);
  });

  it("takes one rename, and reads no folder, however many files there are", async () => {
    await adapter.put(local("one"), PAYLOAD);
    await adapter.put(local("two"), PAYLOAD);
    const { directory } = harness.fs;
    harness.fs.directory = (path) =>
      Object.defineProperty(directory(path), "list", {
        value: () => {
          throw new Error(`read ${path}`);
        },
      });
    expect(adapter.movePrefix("common-data/local/", "common-data/u1/")).toBe(true);
    expect(harness.state.renames).toEqual([
      { from: "/docs/objects/common-data/local", to: "/docs/objects/common-data/u1" },
    ]);
    expect(harness.state.moves).toEqual([]);
  });

  // The second rename reports success and moved nothing: it makes an empty
  // folder under the new name and leaves the old one.
  it.each(["refuses", "leaves an empty folder"])("moves the files one by one when the rename %s", async (how) => {
    await adapter.put(local("one"), PAYLOAD);
    await adapter.put(local("two"), PAYLOAD);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { directory } = harness.fs;
    harness.fs.directory = (path) => {
      const dir = directory(path);
      Object.defineProperty(dir, "rename", {
        value: () => {
          if (how === "refuses") throw new Error("not permitted");
          directory("/docs/objects/common-data/u1").create();
        },
      });
      return dir;
    };
    expect(adapter.movePrefix("common-data/local/", "common-data/u1/")).toBe(true);
    expect((await adapter.list("")).keys.sort()).toEqual([bound("one"), bound("two")]);
    warn.mockRestore();
  });

  it("moves every other file when one cannot move, and names the cause", async () => {
    await adapter.put(bound("zero"), PAYLOAD);
    for (const name of ["one", "two", "three"]) await adapter.put(local(name), PAYLOAD);
    const { file } = harness.fs;
    harness.fs.file = (path) => {
      if (path.endsWith(bound("one"))) throw new Error("I/O error");
      return file(path);
    };
    expect(() => adapter.movePrefix("common-data/local/", "common-data/u1/")).toThrow(/still holds 1 file.*I\/O error/);
    harness.fs.file = file;
    expect((await adapter.list("")).keys.sort()).toEqual([local("one"), bound("three"), bound("two"), bound("zero")]);
  });

  it("moves nothing when the prefix holds nothing", () => {
    expect(adapter.movePrefix("common-data/local/", "common-data/u1/")).toBe(false);
  });
});
