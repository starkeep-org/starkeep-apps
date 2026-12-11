import { defineConfig, devices } from "@playwright/test";

/**
 * App-functionality e2e for photos (platform test plan case 7b). One platform
 * stack is booted in global-setup and shared by every spec; flows mutate the
 * installed app's state, so everything runs serially in one worker.
 */
export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  globalSetup: "./global-setup.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  // `pnpm scenario-marks` names its report file in PLAYWRIGHT_JSON_OUTPUT_FILE
  // and passes no --reporter, which would replace these reporters.
  reporter: [["list"], ...(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ? [["json"] as const] : [])],
  use: {
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
  },
});
