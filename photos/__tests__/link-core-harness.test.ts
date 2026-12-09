/**
 * `scripts/link-core-harness.mjs` links starkeep-core's e2e harness into the
 * workspace before every e2e run, from the checkout `STARKEEP_CORE_DIR` names.
 *
 * A run after a change of `STARKEEP_CORE_DIR` must load the harness from the
 * newly linked checkout (STA-315). Vitest's module cache in
 * `node_modules/.vitest-cache` keeps each transformed test file together with
 * the resolved paths of its imports. A test file whose text did not change
 * hits that cache, so on 2026-12-08 a tier-3 run imported the harness of the
 * checkout linked before, and deployed another checkout's code.
 *
 * Each test builds a throwaway app with a copy of the real script, and two core
 * checkouts whose harness files are byte-identical. The suite then runs twice,
 * once per checkout, through the same runner as the real suite: Vitest for
 * tier 3, Playwright for tier 2. The harness module reports the file it was
 * loaded from.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, "../../scripts/link-core-harness.mjs");
const require = createRequire(import.meta.url);
const vitestCli = join(dirname(require.resolve("vitest/package.json")), "vitest.mjs");
const playwrightPackage = dirname(require.resolve("@playwright/test/package.json"));

let root: string;

beforeEach(() => {
  // The real path, because the harness module reports its file by its real path.
  root = realpathSync(mkdtempSync(join(tmpdir(), "link-core-harness-")));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A starkeep-core checkout as the script recognises one, with a one-module harness. */
function makeCore(name: string): string {
  const core = join(root, name);
  mkdirSync(join(core, "e2e", "node_modules", "@starkeep", "testkit"), { recursive: true });
  writeFileSync(join(core, "e2e", "package.json"), JSON.stringify({ name: "@starkeep/e2e", type: "module" }));
  mkdirSync(join(core, "e2e-aws", "src"), { recursive: true });
  writeFileSync(
    join(core, "e2e-aws", "package.json"),
    JSON.stringify({ name: "@starkeep/e2e-aws", type: "module", exports: { ".": "./src/index.ts" } }),
  );
  writeFileSync(join(core, "e2e-aws", "src", "index.ts"), "export const harnessFile: string = import.meta.filename;\n");
  return core;
}

/** An app with the real script, and a suite that records where its harness came from. */
function makeApp(): string {
  const app = join(root, "app");
  mkdirSync(join(app, "scripts"), { recursive: true });
  copyFileSync(script, join(app, "scripts", "link-core-harness.mjs"));
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "app", private: true, type: "module" }));

  // Tier 3: Vitest, with globals, so the test file needs no package to resolve.
  mkdirSync(join(app, "e2e-aws"));
  writeFileSync(
    join(app, "e2e-aws", "vitest.config.mjs"),
    'export default { test: { globals: true, include: ["*.test.ts"] } };\n',
  );
  writeFileSync(
    join(app, "e2e-aws", "where.test.ts"),
    [
      'import { appendFileSync } from "node:fs";',
      'import { harnessFile } from "@starkeep/e2e-aws";',
      'test("harness", () => appendFileSync(process.env.WHERE_OUT!, `${harnessFile}\\n`));',
      "",
    ].join("\n"),
  );

  // Tier 2: Playwright, resolved from this workspace's own install.
  mkdirSync(join(app, "node_modules", "@playwright"), { recursive: true });
  symlinkSync(playwrightPackage, join(app, "node_modules", "@playwright", "test"), "dir");
  mkdirSync(join(app, "e2e"));
  writeFileSync(join(app, "e2e", "playwright.config.mjs"), 'export default { testDir: "." };\n');
  writeFileSync(
    join(app, "e2e", "where.spec.ts"),
    [
      'import { appendFileSync } from "node:fs";',
      'import { test } from "@playwright/test";',
      'import { harnessFile } from "@starkeep/e2e-aws";',
      'test("harness", () => appendFileSync(process.env.WHERE_OUT!, `${harnessFile}\\n`));',
      "",
    ].join("\n"),
  );
  return app;
}

/** The environment of a fresh shell: none of this runner's own Vitest variables. */
function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("VITEST") && key !== "NODE_OPTIONS" && key !== "TEST") env[key] = value;
  }
  return { ...env, ...extra };
}

function run(app: string, command: string[], env: Record<string, string>): string {
  const result = spawnSync(process.execPath, command, { cwd: app, env: childEnv(env), encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${command.join(" ")} exited ${result.status}:\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
}

/** Link `core`, as `pnpm test:aws` and `pnpm test:e2e` do first, then run the suite. */
function runSuite(app: string, core: string, suite: string[]): string {
  const out = join(root, "where.txt");
  rmSync(out, { force: true });
  run(app, ["scripts/link-core-harness.mjs"], { STARKEEP_CORE_DIR: core });
  run(app, suite, { WHERE_OUT: out });
  return readFileSync(out, "utf8").trim();
}

const tier3 = [vitestCli, "run", "--root", "e2e-aws", "--config", "vitest.config.mjs"];
const tier2 = [join(playwrightPackage, "cli.js"), "test", "--config", "e2e/playwright.config.mjs"];

describe("an e2e run after STARKEEP_CORE_DIR changes", () => {
  it("loads the tier-3 harness from the newly linked checkout", { timeout: 60_000 }, () => {
    const app = makeApp();
    const first = makeCore("core-a");
    const second = makeCore("core-b");

    expect(runSuite(app, first, tier3)).toBe(join(first, "e2e-aws", "src", "index.ts"));
    expect(runSuite(app, second, tier3)).toBe(join(second, "e2e-aws", "src", "index.ts"));
    expect(runSuite(app, first, tier3)).toBe(join(first, "e2e-aws", "src", "index.ts"));
  });

  it("loads the tier-2 harness from the newly linked checkout", { timeout: 60_000 }, () => {
    const app = makeApp();
    const first = makeCore("core-a");
    const second = makeCore("core-b");

    expect(runSuite(app, first, tier2)).toBe(join(first, "e2e-aws", "src", "index.ts"));
    expect(runSuite(app, second, tier2)).toBe(join(second, "e2e-aws", "src", "index.ts"));
  });
});
