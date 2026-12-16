/**
 * The album tests' fake data plane answers as the real local data server
 * does (STA-399, R2 to R4).
 *
 * Each case of `__tests__/data-plane-cases.ts` runs once against the real
 * local data server, signed as Photos, and once against a fresh
 * `__tests__/fake-data-plane.ts`. The real outcome must hold what the
 * requirement states, and the fake's outcome must equal the real one. When a
 * case differs, the fake changes to match the real server.
 *
 * The records a case seeds carry bytes unique to the run, so the stack's
 * other specs never meet a deduplicated upload, and the spec deletes them
 * afterwards.
 */
import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { installAppDirect, type LdsApp } from "@starkeep/e2e";
import { CASES, type DataPlane } from "../__tests__/data-plane-cases";
import { FakeDataPlane } from "../__tests__/fake-data-plane";

test.describe.configure({ mode: "serial" });

const PHOTOS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RUN = randomBytes(6).toString("hex");

let photosApp: LdsApp;
/** The records the cases registered on the real server, for the clean-up. */
const seeded = new Set<string>();

/** The real data server, as Photos' signed calls reach it. */
const realPlane: DataPlane = {
  async fetch(path, init) {
    const res = await photosApp.fetch(path, init);
    if (path === "/data/records" && init?.method === "POST" && res.ok) {
      const { record } = (await res.clone().json()) as { record?: { id: string } };
      if (record) seeded.add(record.id);
    }
    return res;
  },
};

test.beforeAll(async () => {
  const manifest = JSON.parse(await readFile(join(PHOTOS_DIR, "starkeep.manifest.json"), "utf-8")) as Record<
    string,
    unknown
  >;
  photosApp = await installAppDirect(process.env.E2E_LDS_URL!, manifest);
});

test.afterAll(async () => {
  for (const id of seeded) await photosApp.fetch(`/data/records/${id}`, { method: "DELETE" });
});

for (const [n, c] of CASES.entries()) {
  test(c.name, async () => {
    const tag = `conformance-${RUN}-${n}`;
    const real = await c.run(realPlane, tag);
    expect(real, "the real local data server's outcome").toMatchObject(c.intended(tag));

    const fake = new FakeDataPlane();
    expect(await c.run(fake, tag), "the fake's outcome").toEqual(real);
    expect(fake.unmodelled).toEqual([]);
  });
}
