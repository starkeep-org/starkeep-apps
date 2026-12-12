import { describe, expect, it } from "vitest";
import { MULTIPART_PART_BYTES } from "@starkeep/storage-adapter";
import { HttpObjectStorageAdapter } from "@starkeep/sync-engine";
import { createFileMultipartSessions, type SessionFile } from "../src/storage/multipart-sessions";

function memoryFile(initial: string | null = null): SessionFile & { contents: string | null } {
  const file = {
    contents: initial,
    read: () => file.contents,
    write: (c: string) => void (file.contents = c),
  };
  return file;
}

const session = { uploadId: "UP-1", partSha256Hex: ["a".repeat(64)], etags: { "1": '"e1"' } };

describe("createFileMultipartSessions", () => {
  it("remembers a session across store instances, as across app restarts", async () => {
    const file = memoryFile();
    await createFileMultipartSessions(file).set("k", session);
    expect(await createFileMultipartSessions(file).get("k")).toEqual(session);
  });

  it("keeps other keys' sessions when one is set or deleted", async () => {
    const store = createFileMultipartSessions(memoryFile());
    await store.set("a", session);
    await store.set("b", { ...session, uploadId: "UP-2" });
    await store.delete("a");
    expect(await store.get("a")).toBeNull();
    expect((await store.get("b"))?.uploadId).toBe("UP-2");
  });

  // A torn write or a hand-edited file must cost a fresh upload, never a crash
  // or a resumption against parts that do not exist.
  it("reads a damaged file, or a malformed entry, as no session", async () => {
    expect(await createFileMultipartSessions(memoryFile("{not json")).get("k")).toBeNull();
    const malformed = memoryFile(JSON.stringify({ k: { uploadId: 3 }, ok: session }));
    const store = createFileMultipartSessions(malformed);
    expect(await store.get("k")).toBeNull();
    expect(await store.get("ok")).toEqual(session);
  });

  it("reads a missing file as empty", async () => {
    expect(await createFileMultipartSessions(memoryFile(null)).get("k")).toBeNull();
  });
});

describe("an upload that was partly sent before the update to the common data layout", () => {
  const HASH = "ab".repeat(32);
  const OLD_KEY = `shared/u1/video/ab/${HASH}`;
  const NEW_KEY = `common-data/u1/video/ab/${HASH}`;
  const PARTS = 5;

  it("forgets the parts sent under the old name", async () => {
    const file = memoryFile(JSON.stringify({ [OLD_KEY]: session, [NEW_KEY]: session }));
    const store = createFileMultipartSessions(file);
    expect(await store.get(OLD_KEY)).toBeNull();
    expect(await store.get(NEW_KEY)).toEqual(session);
    await store.set("common-data/u1/video/cd/other", session);
    expect(Object.keys(JSON.parse(file.contents!))).toEqual([NEW_KEY, "common-data/u1/video/cd/other"]);
  });

  it("sends the whole video under its new name (PHOTOS-MOBSYNC-062)", async () => {
    const file = memoryFile(JSON.stringify({ [OLD_KEY]: session }));
    const sent: string[] = [];
    let completed: { key: string; uploadId: string; parts: unknown[] } | null = null;
    const cloud = async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (String(url).endsWith("/complete")) {
        completed = body;
        return Response.json({ key: body.key });
      }
      const uploadId = body.uploadId ?? "UP-2";
      return Response.json({
        key: body.key,
        uploadId,
        parts: body.parts.map(({ partNumber }: { partNumber: number }) => ({
          partNumber,
          url: `https://s3.example/${uploadId}/${partNumber}`,
        })),
      });
    };
    const storage = new HttpObjectStorageAdapter({
      baseUrl: "https://d1.cloudfront.net/apps/starkeep-drive/files",
      fetch: cloud as typeof fetch,
      uploadFile: async () => {
        throw new Error("a large video goes up in parts");
      },
      hashFileParts: async () => ({
        sha256Hex: HASH,
        partSha256Hex: Array.from({ length: PARTS }, (_, i) => String(i).repeat(64)),
        sizeBytes: PARTS * MULTIPART_PART_BYTES,
      }),
      uploadFileRange: async (_uri, _range, url) => {
        sent.push(new URL(url).pathname);
        return { status: 200, body: "", etag: `"${sent.length}"` };
      },
      multipartSessions: createFileMultipartSessions(file),
    });
    await storage.putFromFileUri!(NEW_KEY, "content://media/external/video/media/42", {
      contentType: "video/mp4",
      sizeBytes: PARTS * MULTIPART_PART_BYTES,
      expectedSha256Hex: HASH,
    });
    expect(sent).toEqual([1, 2, 3, 4, 5].map((n) => `/UP-2/${n}`));
    expect(completed).toMatchObject({ key: NEW_KEY, uploadId: "UP-2" });
    expect(completed!.parts).toHaveLength(PARTS);
    expect(file.contents).toBe("{}");
  });
});
