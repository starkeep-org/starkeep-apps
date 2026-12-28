import { defineConfig, devices } from "@playwright/test";

/**
 * The browser tests of viewing another member's photos. They run against a
 * stand-in for the cloud (`stand-in-cloud.ts`), so they need no platform, no
 * starkeep-core checkout and no `global-setup.ts`.
 */
export default defineConfig({
  testDir: ".",
  testMatch: "library-views.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
});
