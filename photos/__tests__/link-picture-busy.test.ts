/**
 * The picture of a public link while the cloud is busy.
 *
 * AWS turns a request away when the account runs all the functions that it may,
 * and the gateway then answers 503. The page tries again after that answer and
 * after no other, so both servers that make the picture have to pass it on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signedFetch = vi.hoisted(() => vi.fn<(creds: unknown, path: string) => Promise<Response>>());
vi.mock("@starkeep/app-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@starkeep/app-client")>()),
  loadAppCredentials: async () => ({ appId: "photos", hmacSecret: "s", dataServerUrl: "http://data.test" }),
  signedFetch,
}));

import { handler } from "../infra/src/resize-handler";
import { POST } from "../src/routes/link-picture";

const ID = "r1";
const inTheCloud = async () =>
  (
    await handler({
      rawPath: "/apps/photos/api/link-picture",
      requestContext: { http: { method: "POST" }, authorizer: { jwt: { claims: { sub: "u1" } } } },
      headers: { authorization: "Bearer t" },
      body: JSON.stringify({ photoId: ID }),
    })
  ).statusCode;
const onAComputer = async () =>
  (await POST(new Request("http://app.test/api/link-picture", { method: "POST", body: JSON.stringify({ photoId: ID }) }))).status;

const record = { id: ID, type: "image/jpeg", mime_type: "image/jpeg", content_hash: "h" };
const copy = { fidelity: 1280, role: "smaller", record_id: "s", type: "image/avif", size_bytes: 1, placement: "cloud", url: "https://files.test/1280" };
const withCopy = { ...record, stand_ins: { category: "image", fidelity: 4000, status: "archivable", top: 1280, sizes: [copy] } };

/** The data server answers `status` to the requests that `path` starts, and has the photo otherwise. */
function answering(status: number, path: string): void {
  signedFetch.mockImplementation(async (_creds, to) =>
    to.startsWith(path)
      ? Response.json({ message: "no" }, { status })
      : Response.json(to.startsWith("/data/records?") ? { records: [record] } : { url: "https://files.test/original" }),
  );
}

beforeEach(() => {
  signedFetch.mockReset();
  for (const method of ["log", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

describe.each([
  ["the cloud function", inTheCloud, 500],
  ["Photos' server on a computer", onAComputer, 502],
])("%s", (_name, makePicture, failed) => {
  it("says that the cloud is busy when it asks for the photo and is turned away", async () => {
    for (const status of [503, 429]) {
      answering(status, "/data/records?");
      expect(await makePicture(), String(status)).toBe(503);
    }
  });

  it("keeps any other failure apart, which another try does not mend", async () => {
    answering(500, "/data/records?");
    expect(await makePicture()).toBe(failed);
  });
});

describe("Photos' server on a computer, which reads the original", () => {
  const address = `/data/records/${ID}/file-url`;

  it("says that the cloud is busy when it asks for the file's address and is turned away", async () => {
    for (const status of [503, 429]) {
      answering(status, address);
      expect(await onAComputer(), String(status)).toBe(503);
    }
  });

  it("has no picture of a photo whose file is still on another device", async () => {
    answering(409, address);
    expect(await onAComputer()).toBe(200);
  });
});

describe("the cloud function, which reads a stored copy", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says that the cloud is busy when it is turned away from the copy, and never asks for the original", async () => {
    signedFetch.mockImplementation(async () => Response.json({ records: [withCopy] }));
    for (const status of [503, 429]) {
      const read = vi.fn(async (_url: string) => new Response(null, { status }));
      vi.stubGlobal("fetch", read);
      expect(await inTheCloud(), String(status)).toBe(503);
      expect(read.mock.calls.map(([url]) => url)).toEqual([copy.url]);
    }
    expect(signedFetch.mock.calls.map(([, path]) => path).filter((path) => !path.startsWith("/data/records?"))).toEqual([]);
  });

  it("has no picture of a photo without a stored copy, and asks for nothing more", async () => {
    signedFetch.mockImplementation(async () => Response.json({ records: [record] }));
    expect(await inTheCloud()).toBe(200);
    expect(signedFetch).toHaveBeenCalledTimes(1);
  });
});
