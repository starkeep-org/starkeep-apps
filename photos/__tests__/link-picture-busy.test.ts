/**
 * The picture of a public link while the cloud is busy.
 *
 * AWS turns a request away when the account runs all the functions that it may,
 * and the gateway then answers 503. The page tries again after that answer and
 * after no other, so both servers that make the picture have to pass it on.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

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
  it.each([
    ["the photo", "/data/records?"],
    ["the address of its file", `/data/records/${ID}/file-url`],
  ])("says that the cloud is busy when it asks for %s and is turned away", async (_what, path) => {
    for (const status of [503, 429]) {
      answering(status, path);
      expect(await makePicture(), String(status)).toBe(503);
    }
  });

  it("keeps any other failure apart, which another try does not mend", async () => {
    answering(500, "/data/records?");
    expect(await makePicture()).toBe(failed);
  });

  it("has no picture of a photo whose file is still on another device", async () => {
    answering(409, `/data/records/${ID}/file-url`);
    expect(await makePicture()).toBe(200);
  });
});
