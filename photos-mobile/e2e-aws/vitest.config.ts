import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { coreDir } from "../../scripts/link-core-harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** The device suite against a real cloud: one ordered run on one emulator and one test cloud. */
export default defineConfig({
  // The harness loads sources of the starkeep-core checkout it was linked
  // from, and Vite loads nothing outside this workspace unless allowed.
  server: { fs: { allow: [resolve(here, "../.."), coreDir()] } },
  test: {
    dir: here,
    include: ["*.test.ts"],
    fileParallelism: false,
    bail: 1,
    testTimeout: 15 * 60 * 1000,
    hookTimeout: 5 * 60 * 1000,
    // One line per step, with each skip's reason.
    reporters: ["verbose"],
  },
});
