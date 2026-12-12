/**
 * A real sync exchange carried by the phone's adapters (item 12).
 *
 * The adapters are unit-tested apart; what none of those tests can show is
 * whether the *engine* runs on them. This assembles the node exactly as the app
 * will — SQLite through the op-sqlite driver, object storage through
 * expo-file-system — and syncs it against a peer, so the question "can the phone
 * actually be a peer" gets an answer here rather than on a handset.
 *
 * The peer is in-process and its adapters are mocks. That is the right
 * asymmetry: the thing under test is the phone's side, and using a real cloud
 * would test AWS.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { createHLCClock } from "@starkeep/protocol-primitives";
import { MockDatabaseAdapter, MockObjectStorageAdapter } from "@starkeep/storage-adapter";
import { createHttpSyncTransport, createInProcessSyncTransport } from "@starkeep/sync-engine";
import { createMobileNode, MOBILE_MAX_BYTES, MOBILE_MAX_ITEMS, type MobileNode } from "../src/node";
import { createOpSqliteDriver, type OpSqliteConnection } from "../src/db/op-sqlite-driver";
import { ExpoObjectStorageAdapter } from "../src/storage/expo-object-storage";
import { fakeExpoFs } from "./helpers/fake-expo-fs";
import { cloudHealth } from "./helpers/cloud-health";
import type { DataRecord } from "@starkeep/protocol-primitives";
import { describeUploads } from "../src/ui/upload-text";

/** op-sqlite's shape over a real SQLite engine — see op-sqlite-driver.test.ts. */
function fakeOpSqlite() {
  const db = new DatabaseSync(":memory:");
  const connection: OpSqliteConnection = {
    executeSync(query: string, params?: unknown[]) {
      const stmt = db.prepare(query);
      // Rows for any statement that yields them, `INSERT … RETURNING` included,
      // as op-sqlite returns them.
      if (stmt.columns().length > 0) {
        return { rows: stmt.all(...((params ?? []) as never[])) as unknown[] };
      }
      stmt.run(...((params ?? []) as never[]));
      return { rows: [] };
    },
    close() {
      db.close();
    },
  };
  return { open: () => connection };
}

let phone: MobileNode;
let cloudDb: MockDatabaseAdapter;
let cloudStorage: MockObjectStorageAdapter;

/**
 * Bytes first, then the hash of those bytes.
 *
 * Not a detail: blob transfer verifies the stream against the record's
 * contentHash and aborts the write on a mismatch, so a fixture with an invented
 * hash does not merely look wrong — it fails every transfer, and reads as a
 * sync bug rather than as the fixture lying.
 */
let seq = 0;
const bytesFor = (n: number) => new Uint8Array([n, n + 1, n + 2, n + 3, n + 4, n + 5, n + 6, n + 7]);
const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const record = (over: Partial<DataRecord> = {}): DataRecord => {
  seq += 1;
  const hash = hashOf(bytesFor(seq));
  return {
    id: `rec-${seq}`,
    type: "image/jpeg",
    createdAt: { wallTime: Date.UTC(2026, 0, 1), counter: seq, nodeId: "cloud" },
    updatedAt: { wallTime: Date.UTC(2026, 0, 1), counter: seq, nodeId: "cloud" },
    deletedAt: null,
    version: 1,
    contentHash: hash,
    objectStorageKey: `common-data/image/${hash.slice(0, 2)}/${hash}`,
    mimeType: "image/jpeg",
    sizeBytes: 8,
    originAppId: "photos",
    parentId: null,
    originalFilename: `photo-${seq}.jpg`,
    // Small enough to stand in for itself and within the phone's ceiling, so
    // residency lets it through and these cases test the exchange alone.
    fidelity: 1000,
    ...over,
  } as DataRecord;
};

/** What the cloud's settings route answers: a document, none, or a failure. */
let cloudSettings: unknown = null;

beforeEach(async () => {
  seq = 0;
  cloudSettings = null;
  cloudDb = new MockDatabaseAdapter();
  cloudStorage = new MockObjectStorageAdapter();
  await cloudDb.init();
  await cloudStorage.init();

  const harness = fakeExpoFs();
  phone = await createMobileNode({
    nodeId: "phone-a",
    databasePath: "/data/starkeep/local.sqlite",
    sqliteDriver: createOpSqliteDriver(fakeOpSqlite()),
    localObjectStorage: new ExpoObjectStorageAdapter({
      fs: harness.fs,
      basePath: "/docs/objects",
    }),
    cloud: {
      remoteObjectStorage: cloudStorage,
      transport: createInProcessSyncTransport({
        databaseAdapter: cloudDb,
        clock: createHLCClock({ nodeId: "cloud" }),
        objectStorage: cloudStorage,
      }),
      health: cloudHealth(),
      readSyncUser: async () => ({ userId: "8f1c2d3e-0000-4000-8000-0000000000aa" }),
      readDeploymentSettings: async () => {
        if (cloudSettings === "fail") throw new Error("the cloud answered 503");
        return cloudSettings;
      },
    },
  });
});

afterEach(async () => {
  await phone.close();
});

/** Put a record and its bytes on the cloud side. */
async function seedCloud(count: number): Promise<DataRecord[]> {
  const records: DataRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    const r = record();
    await cloudDb.put(r);
    await cloudStorage.put(r.objectStorageKey!, bytesFor(records.length + 1));
    records.push(r);
  }
  return records;
}

describe("the deployment's settings on the phone", () => {
  it("reads a value set in the cloud after a round, and stamps by it from then on", async () => {
    // With no document set the defaults are the value, so the phone knows it
    // and stamps what it imports rather than waiting.
    expect(phone.librarySettings.knowsLibraryValue()).toBe(true);
    expect(phone.librarySettings.standards().image.canonicalThreshold).toBe(4272);

    cloudSettings = { standIns: { image: { canonicalThreshold: 6000 } } };
    await phone.sync();
    expect(phone.librarySettings.knowsLibraryValue()).toBe(true);
    expect(phone.librarySettings.standards().image.canonicalThreshold).toBe(6000);
  });

  it("keeps the last value through a round whose read fails", async () => {
    cloudSettings = { standIns: { image: { canonicalThreshold: 6000 } } };
    await phone.sync();
    cloudSettings = "fail";
    await phone.sync();
    expect(phone.librarySettings.standards().image.canonicalThreshold).toBe(6000);
  });
});

describe("the phone as a peer", () => {
  it("pulls a record the cloud has and it does not", async () => {
    const [seeded] = await seedCloud(1);
    await phone.exchange();
    const local = await phone.databaseAdapter.get(seeded!.id);
    expect(local).not.toBeNull();
    expect(local!.contentHash).toBe(seeded!.contentHash);
  });

  it("lands the bytes, not just the metadata", async () => {
    const [seeded] = await seedCloud(1);
    await phone.exchange();
    // The record existing without its bytes is `Elided`, which is a real and
    // valid state — so asserting the row alone would pass on a node that
    // fetched nothing.
    expect(await phone.objectStorage.has(seeded!.objectStorageKey!)).toBe(true);
  });

  it("pushes a record the phone has and the cloud does not", async () => {
    const bytes = bytesFor(99);
    const local = record({
      contentHash: hashOf(bytes),
      objectStorageKey: `common-data/image/${hashOf(bytes).slice(0, 2)}/${hashOf(bytes)}`,
      createdAt: { wallTime: Date.UTC(2026, 0, 2), counter: 1, nodeId: "phone-a" },
      updatedAt: { wallTime: Date.UTC(2026, 0, 2), counter: 1, nodeId: "phone-a" },
    });
    await phone.databaseAdapter.put(local);
    await phone.objectStorage.put(local.objectStorageKey!, bytes);

    await phone.exchange();
    expect(await cloudDb.get(local.id)).not.toBeNull();
  });

  it("converges without duplicating when run twice", async () => {
    await seedCloud(3);
    await phone.exchange();
    await phone.exchange();
    const { records } = await phone.databaseAdapter.query({});
    expect(records).toHaveLength(3);
  });

  // Constraint 1 of the phase: no sync round may be assumed to complete. This
  // is the cheapest honest version of that — the OS killing the app mid-round
  // is what a device does, and an abandoned exchange must leave the node able to
  // finish later rather than stuck or duplicated.
  it("resumes after an exchange is abandoned partway", async () => {
    await seedCloud(5);
    // Abandon the first round without awaiting it, then run to completion.
    void phone.exchange();
    await new Promise((r) => setTimeout(r, 0));
    await phone.exchange();
    await phone.exchange();
    const { records } = await phone.databaseAdapter.query({});
    expect(records).toHaveLength(5);
    expect(new Set(records.map((r) => r.id)).size).toBe(5);
  });

  // Rounds are small on purpose: the OS decides when the app stops, and a round
  // that takes thirty seconds gets abandoned partway on a real handset over and
  // over, making progress impossible rather than merely slow. Bytes are the
  // budget that binds here, because this channel carries photos.
  it("bounds a round to a few photos' worth of bytes", async () => {
    expect(MOBILE_MAX_BYTES).toBeLessThanOrEqual(16 * 1024 * 1024);
  });

  it("carries more records than fit in one round, across rounds", async () => {
    await seedCloud(MOBILE_MAX_ITEMS + 20);
    for (let i = 0; i < 5; i += 1) await phone.exchange();
    const { records } = await phone.databaseAdapter.query({});
    expect(records.length).toBe(MOBILE_MAX_ITEMS + 20);
  }, 60_000);

  // One tap must be one sync. A single round moves at most one round's budget,
  // so a first upload of a real library needs hundreds of them.
  it("sync() drains the backlog in one call", async () => {
    await seedCloud(MOBILE_MAX_ITEMS + 20);
    const result = await phone.sync();
    expect(result?.complete).toBe(true);
    const { records } = await phone.databaseAdapter.query({});
    expect(records.length).toBe(MOBILE_MAX_ITEMS + 20);
  }, 60_000);
});

/**
 * A metered connection: rows on both channels, and no file until Wi-Fi.
 */
describe("a rows-only sync", () => {
  it("brings the cloud's records and leaves their files in the cloud", async () => {
    const seeded = await seedCloud(3);
    const result = await phone.sync({ downloadFiles: false });
    expect(result?.applied).toBe(3);
    for (const r of seeded) {
      expect(await phone.databaseAdapter.get(r.id)).not.toBeNull();
      expect(await phone.objectStorage.has(r.objectStorageKey!)).toBe(false);
    }
  });

  it("sends the phone's own records", async () => {
    const bytes = bytesFor(99);
    const local = record({
      contentHash: hashOf(bytes),
      objectStorageKey: `common-data/image/${hashOf(bytes).slice(0, 2)}/${hashOf(bytes)}`,
      createdAt: { wallTime: Date.UTC(2026, 0, 2), counter: 1, nodeId: "phone-a" },
      updatedAt: { wallTime: Date.UTC(2026, 0, 2), counter: 1, nodeId: "phone-a" },
    });
    await phone.databaseAdapter.put(local);
    await phone.objectStorage.put(local.objectStorageKey!, bytes);

    await phone.sync({ downloadFiles: false });
    expect(await cloudDb.get(local.id)).not.toBeNull();
    // The file waits for Wi-Fi in this direction too.
    expect(await cloudStorage.has(local.objectStorageKey!)).toBe(false);
  });

  it("is what sends a change at once, so a removal downloads nothing", async () => {
    const seeded = await seedCloud(3);
    phone.sendChanges();
    await vi.waitFor(async () => {
      for (const r of seeded) expect(await phone.databaseAdapter.get(r.id)).not.toBeNull();
    });
    // Time for a download, had the sync asked for one.
    await new Promise((resolve) => setTimeout(resolve, 100));
    for (const r of seeded) expect(await phone.objectStorage.has(r.objectStorageKey!)).toBe(false);
  });

  it("leaves the files owed, so the next full sync downloads them", async () => {
    const seeded = await seedCloud(3);
    await phone.sync({ downloadFiles: false });
    const result = await phone.sync();
    expect(result?.complete).toBe(true);
    for (const r of seeded) {
      expect(await phone.objectStorage.has(r.objectStorageKey!)).toBe(true);
    }
  });
});

/**
 * One engine, one operation at a time — on the phone too.
 *
 * `syncState` is read-modify-write with no compare-and-set: a round loads the
 * watermarks, the repair floors and the inbound floors, decides where they
 * should be, and writes them back. Two of those at once compute from the same
 * snapshot and the later write wins, which costs a re-ship for a watermark and
 * costs the repair entirely for a floor — the floor is the only record that a
 * hole still needs filling.
 *
 * The local-data-server learned this when a tick's `exchange()` became a whole
 * `sync()` drain (`engine-runner.ts`). The phone was single-flight only because
 * `HomeScreen` disables its buttons, which is a lock made of UI state and stops
 * being one the moment sync is scheduled as background work.
 */
describe("two callers at once", () => {
  it("serializes concurrent syncs rather than interleaving their rounds", async () => {
    await seedCloud(3);

    // Overlap is counted at the responder's scan, which is inside a round and
    // therefore the place two rounds running at once would show up.
    let seen = 0;
    let maxSeen = 0;
    const original = cloudDb.querySince.bind(cloudDb);
    cloudDb.querySince = async (...args: Parameters<typeof original>) => {
      seen += 1;
      maxSeen = Math.max(maxSeen, seen);
      // Yield, so an unserialized second caller would overlap here.
      await new Promise((r) => setTimeout(r, 1));
      try {
        return await original(...args);
      } finally {
        seen -= 1;
      }
    };

    await Promise.all([phone.sync(), phone.sync(), phone.verify()]);

    expect(maxSeen, "two operations touched the engine at once").toBe(1);
    cloudDb.querySince = original;
  });

  it("hands the queue on after a failed round", async () => {
    // A rejected predecessor must not wedge the node: the lock chains through
    // rejections as well as fulfilments.
    const original = cloudDb.querySince.bind(cloudDb);
    let fail = true;
    cloudDb.querySince = async (...args: Parameters<typeof original>) => {
      if (fail) {
        fail = false;
        throw new Error("[test] one bad round");
      }
      return original(...args);
    };

    await expect(phone.sync()).rejects.toThrow();
    fail = false;
    cloudDb.querySince = original;
    await expect(phone.sync()).resolves.not.toBeNull();
  });
});

/**
 * The sync trace (plan step 6): every round, with what started the sync and
 * why it stopped, in the node's own database.
 */
describe("the sync trace", () => {
  it("records a sync's rounds under its trigger, with the stop reason on the last", async () => {
    await seedCloud(3);
    const result = await phone.sync({ trigger: "timer" });
    expect(result?.complete).toBe(true);

    const rows = phone.syncTrace(50);
    expect(rows.length).toBe(result!.rounds);
    expect(rows.every((row) => row.trigger === "timer")).toBe(true);
    expect(rows[0]!.stopReason).toBe("complete");
    expect(rows.slice(1).every((row) => row.stopReason === null)).toBe(true);
    expect(rows.reduce((sum, row) => sum + row.applied, 0)).toBe(3);
  });

  it("records a failed sync as an error, and still throws", async () => {
    cloudDb.querySince = async () => {
      throw new Error("[test] the round failed");
    };
    await expect(phone.sync({ trigger: "media-change" })).rejects.toThrow();
    const [last] = phone.syncTrace(1);
    expect(last).toMatchObject({ trigger: "media-change" });
    expect(last!.stopReason).toMatch(/^error: /);
  });

  it("calls the caller's own round callback as well", async () => {
    await seedCloud(2);
    let rounds = 0;
    await phone.sync({ trigger: "button", onRound: () => void rounds++ });
    expect(rounds).toBeGreaterThan(0);
    expect(phone.syncTrace(100).filter((row) => row.trigger === "button")).toHaveLength(rounds);
  });
});

describe("durability across a restart", () => {
  // A phone is killed constantly. The watermark and the records must be in the
  // same file for this to hold — a watermark newer than the records it
  // describes makes a record invisible to sync forever.
  it("keeps its records and does not re-pull them", async () => {
    await seedCloud(2);
    await phone.exchange();
    const before = (await phone.databaseAdapter.query({})).records.length;
    expect(before).toBe(2);

    // The in-memory SQLite cannot survive a real close, so this asserts the
    // weaker but still meaningful property: a second exchange after the first
    // has settled pulls nothing new.
    await phone.exchange();
    expect((await phone.databaseAdapter.query({})).records).toHaveLength(2);
  });
});

/**
 * A deployment that is busy for a minute: it turns the phone's requests away
 * with 503, as API Gateway does while the data server's Lambda functions are at
 * their concurrency limit, and answers again after that.
 *
 * Runs on fake timers, so a phone that waits before it tries again waits in
 * virtual time. The node is opened before the timers are faked.
 */
describe("a deployment that is busy for a minute", () => {
  const BUSY_MS = 60_000;
  const MB = 1024 * 1024;
  let busyPhone: MobileNode | null = null;
  /** The requests the deployment turned away. */
  let turnedAway = 0;

  /** The phone, over a cloud whose sync route and file routes the test supplies. */
  async function phoneOver(cloud: { transport?: ReturnType<typeof createHttpSyncTransport>; remote?: unknown }) {
    const harness = fakeExpoFs();
    busyPhone = await createMobileNode({
      nodeId: "phone-b",
      databasePath: "/data/starkeep/local.sqlite",
      sqliteDriver: createOpSqliteDriver(fakeOpSqlite()),
      localObjectStorage: new ExpoObjectStorageAdapter({ fs: harness.fs, basePath: "/docs/objects" }),
      cloud: {
        remoteObjectStorage: (cloud.remote ?? cloudStorage) as MockObjectStorageAdapter,
        transport:
          cloud.transport ??
          createInProcessSyncTransport({
            databaseAdapter: cloudDb,
            clock: createHLCClock({ nodeId: "cloud" }),
            objectStorage: cloudStorage,
          }),
        health: cloudHealth(),
        readSyncUser: async () => ({ userId: "8f1c2d3e-0000-4000-8000-0000000000aa" }),
        readDeploymentSettings: async () => null,
      },
    });
    return busyPhone;
  }

  /** Let virtual time pass, a second at a time, until `done` holds or `limitMs` runs out. */
  async function passTime(done: () => boolean, limitMs: number): Promise<void> {
    for (let waited = 0; waited < limitMs && !done(); waited += 1_000) {
      await vi.advanceTimersByTimeAsync(1_000);
    }
  }

  beforeEach(() => {
    turnedAway = 0;
  });

  afterEach(async () => {
    vi.useRealTimers();
    await busyPhone?.close();
    busyPhone = null;
  });

  // STA-240: the sync stops at the first refused request, and the Sync section
  // shows the transport's raw text with the path and the status code.
  it.fails("finishes a sync with no error once the deployment answers again (PHOTOS-MOB-077)", async () => {
    const seeded = await seedCloud(3);
    // The Drive channel's sync route, over HTTP as the phone sends it, in front
    // of an in-process responder.
    const responder = createInProcessSyncTransport({
      databaseAdapter: cloudDb,
      clock: createHLCClock({ nodeId: "cloud" }),
      objectStorage: cloudStorage,
    });
    let busyUntil = 0;
    const channel = "https://d1.cloudfront.net/apps/starkeep-drive";
    const busyFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (String(input) !== `${channel}/sync/exchange`) return new Response("not found", { status: 404 });
      if (Date.now() < busyUntil) {
        turnedAway += 1;
        return new Response(JSON.stringify({ message: "Service Unavailable" }), {
          status: 503,
          statusText: "Service Unavailable",
        });
      }
      const answer = await responder.exchange(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(answer));
    }) as typeof fetch;
    const phone = await phoneOver({ transport: createHttpSyncTransport({ baseUrl: channel, fetch: busyFetch }) });

    vi.useFakeTimers();
    busyUntil = Date.now() + BUSY_MS;
    let outcome: unknown = "still syncing";
    void phone.sync({ trigger: "button" }).then(
      (result) => (outcome = result),
      (err: unknown) => (outcome = String(err)),
    );
    await passTime(() => outcome !== "still syncing", 5 * 60_000);

    expect(turnedAway).toBeGreaterThan(0);
    expect(outcome).toMatchObject({ complete: true });
    for (const r of seeded) expect(await phone.databaseAdapter.get(r.id)).not.toBeNull();
  });

  // STA-239: the uploader takes the refused presign for a lost network, and
  // the line reads "Waiting for the network to upload 3 files (12 MB)".
  it.fails(
    "says the phone is uploading its 3 files while the deployment turns uploads away, and clears once they reach the cloud (PHOTOS-MOB-074)",
    async () => {
      let busyUntil = 0;
      let presigns = 0;
      // The file routes as the phone's HTTP adapter meets them: one presign
      // request per batch, then a PUT per file. The presign answers 503 while
      // the deployment is busy, with the adapter's own error text.
      const remote = new Proxy(cloudStorage, {
        get(target, prop, receiver) {
          if (prop === "presignUploads") {
            return async (items: { key: string }[]) => {
              presigns += 1;
              if (Date.now() < busyUntil) {
                turnedAway += 1;
                throw new Error(`presign batch of ${items.length} failed: 503 Service Unavailable`);
              }
              return Promise.all(
                items.map(async (item) =>
                  (await target.has(item.key))
                    ? { key: item.key, status: "present" }
                    : { key: item.key, status: "signed", url: `https://s3.example/${item.key}` },
                ),
              );
            };
          }
          if (prop === "uploadPresigned") {
            return async (key: string, _signed: unknown, source: { getStream(key: string): Promise<ReadableStream<Uint8Array> | null> }) => {
              const stream = await source.getStream(key);
              if (!stream) throw new Error(`${key} could not be read from this node`);
              const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
              await target.put(key, bytes);
            };
          }
          if (prop === "sendsInParts") return () => false;
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
      const phone = await phoneOver({ remote });
      const keys: string[] = [];

      // Three photos taken on the phone, 4 MB each.
      for (let i = 0; i < 3; i += 1) {
        const bytes = new Uint8Array(4 * MB).fill(i + 1);
        const hash = hashOf(bytes);
        const own = record({
          contentHash: hash,
          sizeBytes: bytes.length,
          objectStorageKey: `common-data/image/${hash.slice(0, 2)}/${hash}`,
          createdAt: { wallTime: Date.UTC(2026, 0, 2), counter: i + 1, nodeId: "phone-b" },
          updatedAt: { wallTime: Date.UTC(2026, 0, 2), counter: i + 1, nodeId: "phone-b" },
        });
        await phone.databaseAdapter.put(own);
        await phone.objectStorage.put(own.objectStorageKey!, bytes);
        keys.push(own.objectStorageKey!);
      }
      await phone.exchange();

      vi.useFakeTimers();
      busyUntil = Date.now() + BUSY_MS;
      await phone.uploads!.start();
      await passTime(() => turnedAway > 0, 10_000);
      // The refused batch settles before Settings reads the line.
      await vi.advanceTimersByTimeAsync(0);
      const whileBusy = describeUploads(phone.uploads!.stats());

      await passTime(() => describeUploads(phone.uploads!.stats()) === null, 5 * 60_000);
      const afterwards = describeUploads(phone.uploads!.stats());
      phone.uploads!.stop();

      expect(presigns).toBeGreaterThan(1);
      expect({ whileBusy, afterwards }).toEqual({ whileBusy: "Uploading 3 files (12 MB)", afterwards: null });
      // The keys the phone held under its user once bound.
      const { records } = await phone.databaseAdapter.query({});
      for (const r of records) expect(await cloudStorage.has(r.objectStorageKey!)).toBe(true);
      expect(records).toHaveLength(keys.length);
    },
  );
});
