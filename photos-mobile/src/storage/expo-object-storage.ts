/**
 * `ObjectStorageAdapter` over expo-file-system (item 11b).
 *
 * ## The interface already fits
 *
 * Item 2 typed the adapter's streams as **web** `ReadableStream`/`WritableStream`
 * rather than Node streams, on the argument that "the same adapter interface has
 * to be implementable on React Native, where Node streams do not exist".
 * expo-file-system 57 returns exactly those types, so this is a mapping and not
 * a shim:
 *
 * | Adapter | expo-file-system |
 * |---|---|
 * | `getStream(key)`        | `File.readableStream()` |
 * | `getStream(key, range)` | `File.open()` → `FileHandle.offset` + `readBytes()` |
 * | `putStream(key, body)`  | `File.writableStream()` |
 * | `stat(key)`             | `File.size`, `File.exists` |
 *
 * ## What a phone cannot answer
 *
 * `checksumSha256` is `null` and `availability` is always instant. A local
 * filesystem verifies nothing at write time, so reporting a checksum here would
 * be a lie about *provenance* — it would claim the store confirmed these bytes
 * when nothing did. The fs adapter says the same thing for the same reason, and
 * callers are required to read `null` as "unknown" rather than "mismatch".
 *
 * Tags are stored in a sidecar and are inert: a phone has no lifecycle rules.
 * They are kept rather than dropped so a phone can answer the same questions a
 * cloud node can, and so a test can assert what was written without a cloud.
 */

import type {
  ByteRange,
  GetResult,
  ListOptions,
  ListResult,
  ObjectFacts,
  ObjectStorageAdapter,
  PutOptions,
  PutStreamOptions,
} from "@starkeep/storage-adapter";
import { ChecksumMismatchError, verifyingStream } from "@starkeep/storage-adapter";

/**
 * The slice of expo-file-system this needs, declared structurally.
 *
 * Not imported, so this module and its tests run in Node against a fake. The
 * real module is supplied at the app's edge — which is the only place that
 * genuinely has to be a phone.
 */
export interface ExpoFileHandle {
  offset: number;
  readBytes(length: number): Uint8Array;
  close(): void;
}

export interface ExpoFile {
  readonly exists: boolean;
  readonly size: number | null;
  readableStream(): ReadableStream<Uint8Array>;
  writableStream(): WritableStream<Uint8Array>;
  open(): ExpoFileHandle;
  create(options?: { intermediates?: boolean; overwrite?: boolean }): void;
  /**
   * Move this file over another path.
   *
   * The destination is passed as a file rather than a string because that is
   * expo's own signature — it takes a `File` or `Directory` shared object, and
   * a path string would have to be turned back into one at the edge.
   */
  moveSync(destination: ExpoFile, options?: { overwrite?: boolean }): void;
  delete(): void;
  text(): Promise<string>;
  write(contents: string | Uint8Array): void;
  /**
   * The whole file, at once.
   *
   * Needed because `content://` assets cannot be streamed — see
   * {@link streamFromFile}. Every other caller should prefer the stream.
   */
  bytesSync(): Uint8Array;
  readonly uri: string;
}

export interface ExpoDirectory {
  create(options?: { intermediates?: boolean; idempotent?: boolean }): void;
  list(): Array<ExpoFile | ExpoDirectory>;
  /** Give this directory another name in its parent. The contents go with it. */
  rename(newName: string): void;
  /** Recursive. Only ever called on paths this app created. */
  delete(): void;
  readonly exists: boolean;
  readonly uri: string;
}

export interface ExpoFileSystem {
  file(path: string): ExpoFile;
  directory(path: string): ExpoDirectory;
}

/**
 * Whether a directory listing entry is a directory.
 *
 * expo's `Directory.list()` returns a union of `File` and `Directory` with no
 * discriminator on it, so this tests for the one method only directories have.
 * Structural, like every other assumption this module makes about the module it
 * deliberately does not import.
 */
function isDirectory(entry: ExpoFile | ExpoDirectory): entry is ExpoDirectory {
  return typeof (entry as ExpoDirectory).list === "function";
}

/** The file system's words for a full phone. */
const NO_ROOM = /ENOSPC|no space left/i;

/** {@link ExpoObjectStorageAdapter.movePrefix} moved every file but these, which the phone refuses one by one. */
export class FilesLeftError extends Error {
  constructor(prefix: string, count: number, cause: unknown) {
    super(`${prefix} still holds ${count} file(s) that cannot move: ${String(cause)}`, { cause });
    this.name = "FilesLeftError";
  }
}

export interface ExpoObjectStorageOptions {
  readonly fs: ExpoFileSystem;
  /** Root directory for object storage, e.g. `documentDirectory + "objects"`. */
  readonly basePath: string;
  /**
   * The SHA-256 of a file, computed off the JavaScript thread. Omitted, a
   * streamed write hashes its bytes in JavaScript, which holds that thread for
   * seconds per photo on a phone (`sha256Bytes` in `platform.ts`).
   */
  readonly hashUri?: (uri: string) => Promise<{ readonly hex: string }>;
}

export class ExpoObjectStorageAdapter implements ObjectStorageAdapter {
  private readonly fs: ExpoFileSystem;
  private readonly basePath: string;
  private readonly hashUri: ExpoObjectStorageOptions["hashUri"];

  constructor(options: ExpoObjectStorageOptions) {
    this.fs = options.fs;
    this.hashUri = options.hashUri;
    this.basePath = options.basePath.replace(/\/$/, "");
  }

  async init(): Promise<void> {
    this.fs.directory(this.basePath).create({ intermediates: true, idempotent: true });
  }

  async close(): Promise<void> {
    // Nothing to release: a filesystem is not a connection.
  }

  async healthCheck(): Promise<boolean> {
    return this.fs.directory(this.basePath).exists;
  }

  /**
   * Sharded the same way the fs adapter shards, so a key means the same thing
   * on every node.
   *
   * Not cosmetic: content-addressed keys are uniformly distributed hex, and a
   * flat directory of 60k entries is a directory listing nothing wants to do.
   */
  private pathFor(key: string): string {
    return key.includes("/")
      ? `${this.basePath}/${key}`
      : `${this.basePath}/${key.slice(0, 2)}/${key}`;
  }

  private metaPathFor(key: string): string {
    return `${this.pathFor(key)}.meta.json`;
  }

  async put(key: string, data: Uint8Array, options?: PutOptions): Promise<void> {
    const file = this.fs.file(this.pathFor(key));
    file.create({ intermediates: true, overwrite: true });
    file.write(data);
    if (options?.contentType || options?.metadata) {
      this.writeSidecar(key, { contentType: options.contentType, metadata: options.metadata });
    }
  }

  async get(key: string): Promise<GetResult | null> {
    const stream = await this.getStream(key);
    if (!stream) return null;
    const chunks: Uint8Array[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    const size = chunks.reduce((n, c) => n + c.byteLength, 0);
    const data = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      data.set(chunk, at);
      at += chunk.byteLength;
    }
    const sidecar = await this.readSidecar(key);
    return {
      data,
      size,
      ...(sidecar?.contentType ? { contentType: sidecar.contentType } : {}),
      ...(sidecar?.metadata ? { metadata: sidecar.metadata } : {}),
    };
  }

  async getStream(key: string, range?: ByteRange): Promise<ReadableStream<Uint8Array> | null> {
    return streamFromFile(this.fs.file(this.pathFor(key)), range);
  }

  async putStream(
    key: string,
    body: ReadableStream<Uint8Array>,
    options?: PutStreamOptions,
  ): Promise<void> {
    // Written to a temporary name and moved into place, matching the fs
    // adapter: a stream can fail partway — deliberately, when a checksum does
    // not match — and a half-written file at the real key would look exactly
    // like a complete one to `has()`, which is how a corrupt object becomes
    // something the durability predicate counts as a replica.
    const finalPath = this.pathFor(key);
    const tempPath = `${finalPath}.partial`;
    const temp = this.fs.file(tempPath);
    temp.create({ intermediates: true, overwrite: true });

    const expected = options?.expectedSha256Hex;
    const { hashUri } = this;
    const verified = expected && !hashUri ? verifyingStream(body, { key, expectedSha256Hex: expected }) : body;

    try {
      await verified.pipeTo(temp.writableStream());
      if (expected && hashUri) {
        const { hex } = await hashUri(temp.uri);
        if (hex !== expected) throw new ChecksumMismatchError(key, expected, hex);
      }
    } catch (err) {
      try {
        temp.delete();
      } catch {
        // Already gone, or never created. Not worth masking the real error.
      }
      throw err;
    }

    // Moved rather than read back and written across. The old copy materialized
    // the whole object just to change its name — on a phone that is the same
    // allocation the streaming write above exists to avoid, arriving one line
    // after it succeeded. The temp file was created under the same shard
    // directory, so this is a rename and the parent already exists.
    temp.moveSync(this.fs.file(finalPath), { overwrite: true });

    if (options?.contentType || options?.metadata) {
      this.writeSidecar(key, { contentType: options.contentType, metadata: options.metadata });
    }
  }

  async has(key: string): Promise<boolean> {
    return this.fs.file(this.pathFor(key)).exists;
  }

  /**
   * Where these bytes are, as a file the platform can read.
   *
   * This is what lets a transfer hand the object to a native uploader instead
   * of pulling it through the JS heap — see
   * `ObjectStorageAdapter.localFileUriFor` for the negotiation. A phone cannot
   * afford the heap: pushing a 24.5 MB video through `fetch` buffered it whole,
   * three times over, and crashed the app.
   *
   * Existence is checked rather than assumed, because returning a URI for a key
   * this node does not hold would send the uploader at a missing file — the
   * transfer would fail rather than falling back, which is the one outcome the
   * capability must not produce.
   */
  localFileUriFor(key: string): string | null {
    const file = this.fs.file(this.pathFor(key));
    return file.exists ? file.uri : null;
  }

  async stat(key: string): Promise<ObjectFacts | null> {
    const file = this.fs.file(this.pathFor(key));
    if (!file.exists) return null;
    const sidecar = await this.readSidecar(key);
    return {
      sizeBytes: file.size ?? 0,
      // A phone's filesystem verifies nothing at write time. Synthesising a
      // hash here would claim the store confirmed these bytes when nothing did.
      checksumSha256: null,
      storageClass: null,
      // Bytes on local storage are readable or absent; there is no third state.
      availability: { state: "instant" },
      ...(sidecar?.contentType ? { contentType: sidecar.contentType } : {}),
      ...(sidecar?.metadata ? { metadata: sidecar.metadata } : {}),
    };
  }

  async setTags(key: string, tags: Record<string, string>): Promise<void> {
    const existing = (await this.readSidecar(key)) ?? {};
    this.writeSidecar(key, { ...existing, tags });
  }

  async restoreObject(
    _key: string,
    _options: { tier: string; days: number },
  ): Promise<"started" | "already-in-progress"> {
    // Nothing here is ever archived, so a restore is already complete the
    // moment it is asked for. "already-in-progress" is the honest answer of the
    // two available: it means "do not wait on me", which is exactly right, where
    // "started" would invite a caller to poll for a transition that never comes.
    return "already-in-progress";
  }

  async delete(key: string): Promise<void> {
    const file = this.fs.file(this.pathFor(key));
    if (file.exists) file.delete();
    const meta = this.fs.file(this.metaPathFor(key));
    if (meta.exists) meta.delete();
  }

  /**
   * Every key under `prefix`, by walking the directory tree.
   *
   * This used to throw, on the argument that "residency works from the database,
   * not from a directory walk". That was true and stopped being true: the
   * resident-set index is a *cache* of what this store holds, and a cache with
   * no way to be rebuilt drifts silently — a process killed between
   * `localStorage.delete()` and the index update leaves a row claiming bytes
   * that are gone, and nothing ever corrects it. `ResidentSetIndex.reconcile`
   * is that correction, and this is the only thing that can answer it.
   *
   * Keys are paths relative to the base, which is exactly how `pathFor` writes
   * them, so no reconstruction is needed. Two kinds of file are skipped: the
   * `.meta.json` sidecars, which are this adapter's own bookkeeping and not
   * objects, and `.tmp.*` files, which are `putStream` writes still in flight
   * or abandoned — reporting either as a stored object would have the index
   * adopt something that is not one.
   *
   * Unpaginated in practice: `nextCursor` is always null and the whole tree is
   * walked. A phone's object store holds renditions and fetched blobs rather
   * than a library, and the caller (a reconcile) needs the complete set anyway —
   * a partial listing would read as "these keys are gone" and mark live rows
   * departed, which is the wrong answer rather than a slow one.
   */
  async list(prefix: string, _options?: ListOptions): Promise<ListResult> {
    const keys: string[] = [];
    const walk = (dir: ExpoDirectory, relative: string): void => {
      if (!dir.exists) return;
      for (const entry of dir.list()) {
        const name = entry.uri.replace(/\/$/, "").split("/").pop() ?? "";
        const key = relative === "" ? name : `${relative}/${name}`;
        if (isDirectory(entry)) {
          walk(entry, key);
          continue;
        }
        if (name.endsWith(".meta.json") || name.includes(".tmp.")) continue;
        if (key.startsWith(prefix)) keys.push(key);
      }
    };
    walk(this.fs.directory(this.basePath), "");
    return { keys, nextCursor: null, hasMore: false };
  }

  /**
   * Move every file under one key prefix to another, sidecars included, and
   * merge into whatever the destination already holds. Of two files under one
   * key, the longer one stays: the same key names the same bytes, so a shorter
   * file is one that a stop cut off while {@link put} wrote it.
   *
   * Binding a library uses this to rename the `local` user segment once a
   * cloud names the user, and an upgrade to rename the folder of common data.
   * It runs synchronously, so no write on this thread lands between the
   * listing and the moves.
   *
   * A folder whose new name is free takes it in one step, which cannot stop
   * halfway and takes as long for ten files as for ten thousand. That is why
   * the answer says whether anything moved, and not how many files. The merge
   * serves a name already taken, a rename that the phone refuses, and one that
   * reports success and moved nothing. The merge goes on past a file that
   * cannot move, and then throws {@link FilesLeftError}. Any other error means
   * that the phone has no room or cannot read a folder.
   */
  movePrefix(fromPrefix: string, toPrefix: string): boolean {
    const from = `${this.basePath}/${fromPrefix.replace(/\/$/, "")}`;
    const to = `${this.basePath}/${toPrefix.replace(/\/$/, "")}`;
    if (!this.fs.directory(from).exists) return false;
    let moved = false;

    const parentOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));
    if (parentOf(from) === parentOf(to) && !this.fs.directory(to).exists) {
      try {
        this.fs.directory(from).rename(to.slice(to.lastIndexOf("/") + 1));
      } catch (err) {
        console.warn(`[storage] could not rename ${fromPrefix}, so its files move one by one: ${String(err)}`);
      }
      if (!this.fs.directory(from).exists) return true;
    }

    let left = 0;
    let cause: unknown;
    const walk = (dir: ExpoDirectory, relative: string): void => {
      const parent = relative === "" ? to : `${to}/${relative}`;
      this.fs.directory(parent).create({ intermediates: true, idempotent: true });
      for (const entry of dir.list()) {
        const name = entry.uri.replace(/\/$/, "").split("/").pop() ?? "";
        if (isDirectory(entry)) {
          walk(entry, relative === "" ? name : `${relative}/${name}`);
          continue;
        }
        try {
          const target = this.fs.file(`${parent}/${name}`);
          if (target.exists && (target.size ?? 0) >= (entry.size ?? 0)) {
            entry.delete();
            continue;
          }
          entry.moveSync(target, { overwrite: true });
          moved = true;
        } catch (err) {
          // On a full phone every file fails, and none of them is at fault.
          if (NO_ROOM.test(String(err))) throw err;
          left += 1;
          cause ??= err;
        }
      }
    };
    const root = this.fs.directory(from);
    walk(root, "");
    // Deleting takes everything below with it, and Android answers an empty
    // list for a folder that it fails to read.
    if (this.countFiles(root) > left) throw new Error(`${fromPrefix} still holds files after its move`);
    if (left > 0) throw new FilesLeftError(fromPrefix, left, cause);
    root.delete();
    return moved;
  }

  private countFiles(dir: ExpoDirectory): number {
    return dir.list().reduce((n, entry) => n + (isDirectory(entry) ? this.countFiles(entry) : 1), 0);
  }

  private writeSidecar(key: string, value: unknown): void {
    const meta = this.fs.file(this.metaPathFor(key));
    meta.create({ intermediates: true, overwrite: true });
    meta.write(JSON.stringify(value));
  }

  private async readSidecar(key: string): Promise<{
    contentType?: string;
    metadata?: Record<string, string>;
    tags?: Record<string, string>;
  } | null> {
    const meta = this.fs.file(this.metaPathFor(key));
    if (!meta.exists) return null;
    try {
      return JSON.parse(await meta.text()) as Record<string, never>;
    } catch {
      // A corrupt sidecar costs a content type, not the object. Throwing here
      // would make an unreadable scrap of JSON hide a perfectly good file.
      return null;
    }
  }
}

/**
 * Whether these bytes live behind a content provider rather than in a file.
 *
 * Load-bearing, and the reason is a real limitation rather than a preference —
 * see {@link streamFromFile}.
 */
export function isContentUri(uri: string): boolean {
  return uri.startsWith("content://");
}

/**
 * Read a file, whole or by range, as a stream. Null when it does not exist.
 *
 * Exported because the device-media overlay (`device-media-storage.ts`) reads
 * `content://` assets through the *same* `ExpoFile` port, so an aliased
 * original and a stored blob differ only in the string handed to `fs.file()`.
 * A second copy of the handle and chunking logic would be the kind of
 * near-duplicate that drifts — one of them eventually learning to close its
 * handle on cancel and the other not.
 *
 * ## Content URIs cannot be streamed, and that is expo's limitation not ours
 *
 * `File.readableStream()` calls `open()`, and `FileSystemFile.openHandle`
 * dispatches on the resolved file implementation:
 *
 * ```kotlin
 * is JavaFile        -> forJavaFile(...)
 * is SAFDocumentFile -> forContentURI(...)
 * else               -> throw "File handle is not supported for $uri"
 * ```
 *
 * A MediaStore URI is a content URI but **not** a SAF one — `isSAFUri` requires
 * `DocumentsContract.isDocumentUri` or `isTreeUri`, and neither holds for
 * `content://media/external/images/media/N`. So it resolves to
 * `ContentProviderFile`, falls to the `else`, and throws. Every camera-roll
 * asset, every time.
 *
 * What *does* work for that implementation is `inputStream()`, which backs
 * `bytes()`, `text()`, `base64()` and `md5`. So the fallback here reads the
 * asset whole and serves the requested slice from memory.
 *
 * **The cost is real and is bounded by the caller, not here.** Materialising a
 * 4K video is exactly the OOM streaming exists to avoid, so the import loop
 * refuses anything above its own ceiling rather than trying (see
 * `import.ts`'s `MAX_INLINE_READ_BYTES`). The honest fix is a native streaming
 * read over `ContentResolver`, which is item 13b territory.
 */
export function streamFromFile(
  file: ExpoFile,
  range?: ByteRange,
): ReadableStream<Uint8Array> | null {
  if (!file.exists) return null;

  if (isContentUri(file.uri)) {
    // Read on the first pull, not here. Constructing a stream must not be the
    // thing that allocates 24 MB: a caller that decides against reading — the
    // transfer path, once it has handed the file to a native uploader — would
    // otherwise pay the whole cost of the read it avoided.
    return new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const all = file.bytesSync();
          if (!range) {
            controller.enqueue(all);
            controller.close();
            return;
          }
          const end = Math.min(range.end ?? all.byteLength - 1, all.byteLength - 1);
          if (end >= range.start) controller.enqueue(all.subarray(range.start, end + 1));
          controller.close();
        },
      },
      // The default high-water mark of 1 fires `pull` at construction, which
      // would make the read eager again while looking lazy.
      { highWaterMark: 0 },
    );
  }

  if (!range) return file.readableStream();

  // Ranged reads go through a handle rather than the stream, because a stream
  // has no way to start anywhere but the beginning — reading from zero and
  // discarding the prefix would satisfy every assertion about content while
  // turning a seek to the ten-minute mark of a video into a ten-minute read.
  const size = file.size ?? 0;
  const end = Math.min(range.end ?? size - 1, size - 1);
  const length = end - range.start + 1;
  if (length <= 0) return emptyStream();

  const handle = file.open();
  handle.offset = range.start;
  // Chunked rather than one `readBytes(length)`: a range can legitimately be
  // most of a large file, and materialising it whole is the thing streaming
  // exists to avoid.
  const CHUNK = 256 * 1024;
  let remaining = length;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining <= 0) {
        handle.close();
        controller.close();
        return;
      }
      const chunk = handle.readBytes(Math.min(CHUNK, remaining));
      if (chunk.byteLength === 0) {
        handle.close();
        controller.close();
        return;
      }
      remaining -= chunk.byteLength;
      controller.enqueue(chunk);
    },
    cancel() {
      // A reader that stops early must not leak the handle — on a phone the
      // open-file limit is low enough that this matters within one session.
      handle.close();
    },
  });
}

function emptyStream(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.close();
    },
  });
}
