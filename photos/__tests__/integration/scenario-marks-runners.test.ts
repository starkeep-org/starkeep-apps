/**
 * scripts/scenario-marks.mjs against the real test runners: the real tool runs the `unit`
 * and `e2e` tiers through the real pnpm on a temporary workspace whose one package, named
 * photos-web, links this checkout's Vitest, Jest and Playwright. These tests guard what the
 * tool assumes of the runners.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SCRIPT = join(CHECKOUT, "scripts", "scenario-marks.mjs");
const STORE = join(CHECKOUT, "node_modules", ".pnpm");
const VITEST = realpathSync(join(CHECKOUT, "photos", "node_modules", "vitest"));
const PLAYWRIGHT = realpathSync(join(CHECKOUT, "photos", "node_modules", "@playwright", "test"));
const JEST = realpathSync(join(CHECKOUT, "photos-mobile", "node_modules", "jest"));
const inStore = (prefix: string, name: string) => {
  const dir = readdirSync(STORE).find((d) => d.startsWith(prefix));
  if (!dir) throw new Error(`The checkout holds no ${prefix}.`);
  return join(STORE, dir, "node_modules", name);
};
const JEST_GLOBALS = inStore("@jest+globals@", "@jest/globals");
const JSDOM = inStore("jsdom@29", "jsdom");

// The unit tier's command for the one package.
const VITEST_PART = "pnpm --filter photos-web exec vitest run";

let root: string;
let app: string;

const git = (...args: string[]) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

// The tool's environment, without the variables of the Vitest run that runs this file.
function env(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) =>
        !k.startsWith("VITEST") && !k.startsWith("JEST") && k !== "NODE_OPTIONS" && k !== "TEST",
    ),
  );
}

// The package's test scripts: Vitest's by default.
function scripts(test: string, e2e = "playwright test -c e2e/playwright.config.mjs"): void {
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "photos-web", private: true, scripts: { test, "test:e2e": e2e } }),
  );
}

function writeTest(path: string, text: string): void {
  mkdirSync(dirname(join(app, path)), { recursive: true });
  writeFileSync(join(app, path), text);
}

function writeScenarios(body: string): void {
  writeFileSync(join(root, "scenarios", "area.md"), `# Area\n\n${body}`);
}

function scenario(id: string, tests: string[], extra: string[] = []): string {
  return [
    "```gherkin",
    `Scenario: [AREA-${id}] A member sees the outcome`,
    "  # Intent: confirmed",
    ...tests.map((t) => `  # Test: photos/${t}`),
    "  # Result: not run yet",
    ...extra.map((e) => `  ${e}`),
    "  Given a member",
    "  When the member acts",
    "  Then the member sees the outcome",
    "```",
    "",
  ].join("\n");
}

function commitAll(): void {
  git("add", ".");
  git("commit", "-q", "-m", "fixture");
}

function tool(...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], {
    cwd: root,
    env: env(),
    encoding: "utf8",
  });
}

const area = () => readFileSync(join(root, "scenarios", "area.md"), "utf8");
const lastRow = () =>
  readFileSync(join(root, "scenarios", "run-log.md"), "utf8")
    .trim()
    .split("\n")
    .pop() ?? "";
const lastLine = (out: string) => out.trim().split("\n").pop() ?? "";
const report = (name: string) =>
  JSON.parse(readFileSync(join(root, ".scenario-reports", name), "utf8"));

// A shim in node_modules/.bin that runs `cli` with the running Node.
function bin(name: string, cli: string): void {
  const path = join(app, "node_modules", ".bin", name);
  writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`);
  chmodSync(path, 0o755);
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "scenario-marks-runners-")));
  app = join(root, "photos");
  mkdirSync(join(root, "scenarios"));
  writeFileSync(
    join(root, "scenarios", "run-log.md"),
    "# Run log\n\n| Date | Commit | Tier | Command | Conclusive | Result |\n| --- | --- | --- | --- | --- | --- |\n",
  );
  writeFileSync(join(root, "pnpm-workspace.yaml"), 'packages:\n  - "photos"\n');
  mkdirSync(join(app, "node_modules", ".bin"), { recursive: true });
  mkdirSync(join(app, "node_modules", "@jest"), { recursive: true });
  mkdirSync(join(app, "node_modules", "@playwright"), { recursive: true });
  symlinkSync(VITEST, join(app, "node_modules", "vitest"));
  symlinkSync(JEST, join(app, "node_modules", "jest"));
  symlinkSync(JEST_GLOBALS, join(app, "node_modules", "@jest", "globals"));
  symlinkSync(PLAYWRIGHT, join(app, "node_modules", "@playwright", "test"));
  bin("vitest", join(VITEST, "vitest.mjs"));
  bin("jest", join(JEST, "bin", "jest.js"));
  bin("playwright", join(PLAYWRIGHT, "cli.js"));
  scripts("vitest run");
  writeFileSync(
    join(app, "vitest.config.mjs"),
    'export default { test: { include: ["tests/**/*.test.ts"], pool: "forks" } };\n',
  );
  writeFileSync(
    join(app, "jest.config.cjs"),
    'module.exports = { testEnvironment: "node", transform: {}, testMatch: ["<rootDir>/jest/**/*.test.js"] };\n',
  );
  writeFileSync(join(root, ".gitignore"), ".scenario-reports/\nnode_modules/\ntest-results/\n");
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("real runners", () => {
  it("a real Vitest run reports a failing it.fails test as passed with no message", () => {
    writeTest(
      "tests/a.test.ts",
      'import { expect, it } from "vitest";\n// D1\nit.fails("known", () => {\n  expect(1).toBe(2);\n});\n',
    );
    writeScenarios(scenario("001", ['tests/a.test.ts › "known"'], ["# Defect: D1. It breaks."]));
    commitAll();
    const result = tool("unit");
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const [file] = report("unit-0.json").testResults;
    expect(file.assertionResults[0].status).toBe("passed");
    expect(file.assertionResults[0].failureMessages).toEqual([]);
    expect(area()).toContain(": fails as expected, D1");
    expect(lastRow()).toMatch(/ \| yes \| 1\/0\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run passed.");
  });

  it("a real Jest run reports a failing it.failing test as passed with no message", () => {
    scripts("jest");
    writeTest("jest/a.test.js", '// D1\nit.failing("known", () => {\n  expect(1).toBe(2);\n});\n');
    writeScenarios(scenario("001", ['jest/a.test.js › "known"'], ["# Defect: D1. It breaks."]));
    commitAll();
    const result = tool("unit");
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const [file] = report("unit-0.json").testResults;
    expect(file.assertionResults[0].status).toBe("passed");
    expect(file.assertionResults[0].failureMessages).toEqual([]);
    expect(area()).toContain(": fails as expected, D1");
    expect(lastRow()).toMatch(/ \| yes \| 1\/0\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run passed.");
  });

  it("a real Vitest run whose worker a signal stopped reads as inconclusive (APPS-TOOLS-362)", () => {
    writeTest(
      "tests/a.test.ts",
      'import { expect, it } from "vitest";\nit("works", () => {\n  expect(1).toBe(1);\n});\n',
    );
    // The worker that runs this file dies by a signal, as a worker that the system stops.
    writeTest(
      "tests/b.test.ts",
      'import { it } from "vitest";\nit("dies", async () => {\n  process.kill(process.pid, "SIGTERM");\n  await new Promise((r) => setTimeout(r, 5000));\n});\n',
    );
    writeScenarios(scenario("001", ['tests/a.test.ts › "works"']));
    commitAll();
    const result = tool("unit");
    expect(result.status, result.stdout + result.stderr).toBe(3);
    expect(area()).toContain("# Result: not run yet");
    const cause = `a signal (SIGTERM) stopped a test worker of ${VITEST_PART}`;
    expect(lastRow()).toContain(`| no: ${cause} |`);
    expect(lastLine(result.stdout)).toBe(`The run was inconclusive: ${cause}.`);
  });

  it("a real Jest run whose worker a signal stopped reads as inconclusive (APPS-TOOLS-362)", () => {
    scripts("jest");
    writeTest("jest/a.test.js", 'it("works", () => {\n  expect(1).toBe(1);\n});\n');
    writeTest(
      "jest/b.test.js",
      'it("dies", async () => {\n  process.kill(process.pid, "SIGTERM");\n  await new Promise((r) => setTimeout(r, 5000));\n});\n',
    );
    writeScenarios(scenario("001", ['jest/a.test.js › "works"']));
    commitAll();
    const result = tool("unit", "--workers", "2");
    expect(result.status, result.stdout + result.stderr).toBe(3);
    expect(area()).toContain("# Result: not run yet");
    const cause = "a signal (SIGTERM) stopped the Jest worker of photos/jest/b.test.js";
    expect(lastRow()).toContain(`| no: ${cause} |`);
    expect(lastLine(result.stdout)).toBe(`The run was inconclusive: ${cause}.`);
  });

  it("names a real Vitest file that imports a missing module (APPS-TOOLS-365)", () => {
    writeTest(
      "tests/a.test.ts",
      'import { it } from "vitest";\nimport "./missing-module.js";\nit("never runs", () => {});\n',
    );
    writeTest("tests/b.test.ts", 'import { it } from "vitest";\nit("works", () => {});\n');
    writeScenarios(
      scenario("001", ['tests/a.test.ts › "never runs"']) +
        "\n" +
        scenario("002", ['tests/b.test.ts › "works"']),
    );
    commitAll();
    const result = tool("unit");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    const named = result.stdout.split("\n").filter((l) => l.startsWith("photos/tests/a.test.ts"));
    expect(named).toHaveLength(1);
    expect(named[0]).toMatch(/^photos\/tests\/a\.test\.ts failed to load: .*missing-module/);
    expect(result.stdout).not.toContain("no result for");
    expect(area()).toMatch(/AREA-001[^`]*# Result: not run yet/);
    expect(lastRow()).toMatch(/ \| yes \| 1\/0\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run failed: 1 file failed to load.");
  });

  it("a real Vitest run with a failing test writes its marks, logs a conclusive row and exits 1 (APPS-TOOLS-360)", () => {
    writeTest(
      "tests/a.test.ts",
      'import { expect, it } from "vitest";\nit("works", () => {});\nit("breaks", () => {\n  expect(1).toBe(2);\n});\n',
    );
    writeScenarios(scenario("001", ['tests/a.test.ts › "breaks"']));
    commitAll();
    const result = tool("unit");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(area()).toMatch(/# Result: failing since .*: test 1 fails: .*expected 1 to be 2/);
    expect(lastRow()).toMatch(/ \| yes \| 1\/1\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run failed: 1 test failed.");
  });

  it("a real Vitest run that --bail stops after a failing test is red, not inconclusive (APPS-TOOLS-360)", () => {
    writeTest(
      "tests/a.test.ts",
      'import { expect, it } from "vitest";\nit("breaks", () => {\n  expect(1).toBe(2);\n});\nit("works", () => {});\n',
    );
    writeScenarios(scenario("001", ['tests/a.test.ts › "breaks"']));
    commitAll();
    const result = tool("unit", "--", "--bail", "1");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(area()).toMatch(/# Result: failing since /);
    expect(lastRow()).toMatch(/ \| yes \| \d+\/1\/\d+ \|$/);
    expect(lastLine(result.stdout)).toBe("The run failed: 1 test failed.");
  });

  it("a real Jest run with a failing test writes its marks, logs a conclusive row and exits 1 (APPS-TOOLS-360)", () => {
    scripts("jest");
    writeTest(
      "jest/a.test.js",
      'describe("group", () => {\n  it("works", () => {});\n  it("breaks", () => {\n    expect(1).toBe(2);\n  });\n});\n',
    );
    writeScenarios(scenario("001", ['jest/a.test.js › "group › breaks"']));
    commitAll();
    const result = tool("unit");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(area()).toMatch(/# Result: failing since .*: test 1 fails: /);
    expect(result.stdout).not.toContain("failed after its tests ran");
    expect(lastRow()).toMatch(/ \| yes \| 1\/1\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run failed: 1 test failed.");
  });

  it("names a real Jest file whose afterAll fails beside a failing test as failed after its tests ran", () => {
    scripts("jest");
    writeTest(
      "jest/a.test.js",
      'describe("group", () => {\n  afterAll(() => {\n    throw new Error("afterAll broke");\n  });\n  it("works", () => {});\n  it("breaks", () => {\n    expect(1).toBe(2);\n  });\n});\n',
    );
    writeScenarios(scenario("001", ['jest/a.test.js › "group › breaks"']));
    commitAll();
    const result = tool("unit");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain("jest/a.test.js failed after its tests ran: afterAll broke");
    expect(lastLine(result.stdout)).toBe(
      "The run failed: 1 test failed; 1 file failed after the tests ran.",
    );
  });

  it("names a real Jest file that requires a missing module (APPS-TOOLS-365)", () => {
    scripts("jest");
    writeTest("jest/a.test.js", 'require("./missing-module.js");\nit("never runs", () => {});\n');
    writeTest("jest/b.test.js", 'it("works", () => {});\n');
    writeScenarios(
      scenario("001", ['jest/a.test.js › "never runs"']) +
        "\n" +
        scenario("002", ['jest/b.test.js › "works"']),
    );
    commitAll();
    const result = tool("unit");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    const named = result.stdout.split("\n").filter((l) => l.startsWith("photos/jest/a.test.js"));
    expect(named).toHaveLength(1);
    expect(named[0]).toMatch(/^photos\/jest\/a\.test\.js failed to load: .*missing-module/);
    expect(result.stdout).not.toContain("no result for");
    expect(area()).toMatch(/AREA-001[^`]*# Result: not run yet/);
    expect(lastRow()).toMatch(/ \| yes \| 1\/0\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run failed: 1 file failed to load.");
  });

  it("turns it.fails off in a real Vitest run and confirms each recorded failure (APPS-TOOLS-366)", () => {
    // The project's own setup file still runs under the run without markers.
    writeFileSync(join(app, "setup.ts"), "(globalThis as any).projectSetup = 1;\n");
    writeFileSync(
      join(app, "vitest.config.mjs"),
      'export default { test: { include: ["tests/**/*.test.ts"], pool: "forks", setupFiles: ["./setup.ts"] } };\n',
    );
    writeTest(
      "tests/a.test.ts",
      [
        'import { describe, expect, it } from "vitest";',
        'describe("group", () => {',
        "  // D1",
        '  it.fails("known one", () => {',
        "    expect((globalThis as any).projectSetup).toBe(1);",
        "    expect(1).toBe(2);",
        "  });",
        "  // D2",
        '  it.fails("known two", () => {',
        '    expect("a").toBe("b");',
        "  });",
        '  it("plain", () => {});',
        "});",
        "",
      ].join("\n"),
    );
    writeScenarios(
      scenario(
        "001",
        ['tests/a.test.ts › "group > known one"', 'tests/a.test.ts › "group > known two"'],
        [
          "# Defect: D1. It breaks.",
          '# Fails with: a.test.ts › "group > known one": expected 1 to be 2 // Object.is equality',
          "# Fails with: photos/tests/a.test.ts › \"group > known two\": expected 'a' to be 'b'",
        ],
      ),
    );
    commitAll();
    const before = area();
    const result = tool("unit", "--markers-off");
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain(
      "[AREA-001] photos/tests/a.test.ts › group > known one: same\n[AREA-001] photos/tests/a.test.ts › group > known two: same",
    );
    expect(lastRow()).toContain("| no: markers off, no mark changed | 1/2/0 |");
    expect(area()).toBe(before);
    expect(git("status", "--porcelain")).toBe("M scenarios/run-log.md");
    expect(lastLine(result.stdout)).toBe(
      "The run passed: every known failure fails for its recorded reason.",
    );
  });

  it("turns it.failing off in a real Jest run and confirms each recorded failure (APPS-TOOLS-366)", () => {
    scripts("jest");
    writeTest(
      "jest/a.test.js",
      [
        'describe("group", () => {',
        "  // D1",
        '  it.failing("known one", () => {',
        "    expect(1).toBe(2);",
        "  });",
        '  it("plain", () => {});',
        "});",
        "",
      ].join("\n"),
    );
    // A test that imports `it` from @jest/globals gets the same function.
    writeTest(
      "jest/b.test.js",
      [
        'const { expect, it } = require("@jest/globals");',
        "// D2",
        'it.failing("known two", () => {',
        '  expect("a").toBe("b");',
        "});",
        "",
      ].join("\n"),
    );
    writeScenarios(
      scenario(
        "001",
        ['jest/a.test.js › "group › known one"', 'jest/b.test.js › "known two"'],
        [
          "# Defect: D1. It breaks.",
          '# Fails with: a.test.js › "group › known one": Expected: 2 … Received: 1',
          '# Fails with: b.test.js › "known two": Expected: "b" … Received: "a"',
        ],
      ),
    );
    commitAll();
    const before = area();
    const result = tool("unit", "--markers-off");
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain("[AREA-001] photos/jest/a.test.js › group › known one: same");
    expect(result.stdout).toContain("[AREA-001] photos/jest/b.test.js › known two: same");
    expect(lastRow()).toContain("| no: markers off, no mark changed | 1/2/0 |");
    expect(area()).toBe(before);
    expect(git("status", "--porcelain")).toBe("M scenarios/run-log.md");
  });

  it("a real Jest run keeps the config's own setupFilesAfterEnv under markers off", () => {
    scripts("jest");
    writeFileSync(join(app, "after-env.js"), "globalThis.ownSetup = 1;\n");
    writeFileSync(
      join(app, "jest.config.cjs"),
      'module.exports = { testEnvironment: "node", transform: {}, testMatch: ["<rootDir>/jest/**/*.test.js"], setupFilesAfterEnv: ["<rootDir>/after-env.js"] };\n',
    );
    writeTest(
      "jest/a.test.js",
      [
        'it("sees the own setup", () => {',
        "  expect(globalThis.ownSetup).toBe(1);",
        "});",
        "// D1",
        'it.failing("known", () => {',
        "  expect(1).toBe(2);",
        "});",
        "",
      ].join("\n"),
    );
    writeScenarios(
      scenario(
        "001",
        ['jest/a.test.js › "known"'],
        ["# Defect: D1. It breaks.", '# Fails with: a.test.js › "known": Expected: 2'],
      ),
    );
    commitAll();
    const result = tool("unit", "--markers-off");
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const [file] = report("unit-markers-off-0.json").testResults;
    expect(
      file.assertionResults.map((a: { title: string; status: string }) => [a.title, a.status]),
    ).toEqual([
      ["sees the own setup", "passed"],
      ["known", "failed"],
    ]);
  });

  it("turns it.fails off in a jsdom test, whose setup file Vite serves only when its folder is allowed", () => {
    symlinkSync(JSDOM, join(app, "node_modules", "jsdom"));
    writeTest(
      "tests/a.test.ts",
      '// @vitest-environment jsdom\nimport { expect, it } from "vitest";\n// D1\nit.fails("known", () => {\n  expect(document.title).toBe("x");\n});\n',
    );
    writeScenarios(
      scenario(
        "001",
        ['tests/a.test.ts › "known"'],
        ["# Defect: D1. It breaks.", "# Fails with: a.test.ts › \"known\": expected '' to be 'x'"],
      ),
    );
    commitAll();
    const result = tool("unit", "--markers-off");
    expect(result.stdout).not.toContain("failed to load");
    expect(result.stdout).toContain("[AREA-001] photos/tests/a.test.ts › known: same");
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });

  it("never confirms a real Vitest timeout or a beforeAll that fails only when the whole file runs (APPS-TOOLS-367)", () => {
    writeTest(
      "tests/a.test.ts",
      [
        'import { beforeAll, describe, expect, it } from "vitest";',
        'describe("slow", () => {',
        "  // D1",
        '  it.fails("known slow", async () => {',
        "    await new Promise((r) => setTimeout(r, 2000));",
        "    expect(1).toBe(2);",
        "  }, 200);",
        "});",
        'describe("first", () => {',
        '  it("leaves a mark", () => {',
        "    (globalThis as any).dirty = true;",
        "  });",
        "});",
        'describe("hooked", () => {',
        "  beforeAll(() => {",
        '    if ((globalThis as any).dirty) throw new Error("left dirty by an earlier test");',
        "  });",
        "  // D2",
        '  it.fails("known under hook", () => {',
        "    expect(1).toBe(2);",
        "  });",
        "});",
        "",
      ].join("\n"),
    );
    writeScenarios(
      scenario(
        "001",
        ['tests/a.test.ts › "slow > known slow"'],
        [
          "# Defect: D1. It hangs.",
          '# Fails with: a.test.ts › "slow > known slow": Test timed out in 200ms.',
        ],
      ) +
        "\n" +
        scenario(
          "002",
          ['tests/a.test.ts › "hooked > known under hook"'],
          [
            "# Defect: D2. It breaks.",
            '# Fails with: a.test.ts › "hooked > known under hook": expected 1 to be 2',
          ],
        ),
    );
    commitAll();
    const result = tool("unit", "--markers-off");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain(
      "[AREA-002] photos/tests/a.test.ts › hooked > known under hook: failing in setup\n  left dirty by an earlier test",
    );
    expect(result.stdout).toContain(
      "[AREA-001] photos/tests/a.test.ts › slow > known slow: timed out\n  Error: Test timed out in 200ms.",
    );
    expect(result.stdout).not.toContain(": same");
    expect(lastRow()).toContain("| no: markers off, no mark changed |");
  });

  it("never confirms a real Jest timeout or hook failure (APPS-TOOLS-367)", () => {
    scripts("jest");
    writeTest(
      "jest/a.test.js",
      [
        'describe("slow", () => {',
        "  // D1",
        '  it.failing("known slow", async () => {',
        "    await new Promise((r) => setTimeout(r, 2000));",
        "    expect(1).toBe(2);",
        "  }, 200);",
        "});",
        'describe("hooked", () => {',
        "  beforeEach(() => {",
        '    throw new Error("the hook broke");',
        "  });",
        "  // D2",
        '  it.failing("known under hook", () => {',
        "    expect(1).toBe(2);",
        "  });",
        "});",
        "",
      ].join("\n"),
    );
    writeScenarios(
      scenario(
        "001",
        ['jest/a.test.js › "slow › known slow"'],
        [
          "# Defect: D1. It hangs.",
          '# Fails with: a.test.js › "slow › known slow": Exceeded timeout of 200 ms for a test',
        ],
      ) +
        "\n" +
        scenario(
          "002",
          ['jest/a.test.js › "hooked › known under hook"'],
          [
            "# Defect: D2. It breaks.",
            '# Fails with: a.test.js › "hooked › known under hook": the hook broke',
          ],
        ),
    );
    commitAll();
    const result = tool("unit", "--markers-off");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain(
      "[AREA-001] photos/jest/a.test.js › slow › known slow: timed out",
    );
    expect(result.stdout).toContain(
      "[AREA-002] photos/jest/a.test.js › hooked › known under hook: failing in setup\n  Error: the hook broke",
    );
    expect(result.stdout).not.toContain(": same");
  });

  it("a real Playwright run keeps a test.fail() test's error and timeout", () => {
    writeTest(
      "e2e/playwright.config.mjs",
      'export default { testDir: ".", workers: 1, reporter: process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ? [["json"]] : "list" };\n',
    );
    writeTest(
      "e2e/a.spec.mjs",
      [
        'import { expect, test } from "@playwright/test";',
        "// D1",
        'test("known", async () => {',
        "  test.fail();",
        "  expect(1).toBe(2);",
        "});",
        "// D2",
        'test("known slow", async () => {',
        "  test.fail();",
        "  test.setTimeout(200);",
        "  await new Promise((r) => setTimeout(r, 2000));",
        "});",
        "",
      ].join("\n"),
    );
    writeScenarios(
      scenario(
        "001",
        ['e2e/a.spec.mjs › "known"'],
        ["# Defect: D1. It breaks.", '# Fails with: a.spec.mjs › "known": Expected: 2'],
      ) +
        "\n" +
        scenario(
          "002",
          ['e2e/a.spec.mjs › "known slow"'],
          ["# Defect: D2. It hangs.", '# Fails with: a.spec.mjs › "known slow": Expected: 2'],
        ),
    );
    commitAll();
    const result = tool("e2e", "--markers-off");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toContain("[AREA-001] photos/e2e/a.spec.mjs › known: same");
    expect(result.stdout).toContain("[AREA-002] photos/e2e/a.spec.mjs › known slow: timed out");
    const [spec] = report("e2e-markers-off-0.json").suites[0].specs;
    const message: string = spec.tests[0].results[0].errors[0].message;
    expect(message.replace(/\u001b\[[0-9;]*m/g, "")).toContain("Expected: 2");
  });

  // A Playwright config that writes the JSON report the tool names, and one spec file.
  function playwrightSpec(lines: string[]): void {
    writeTest(
      "e2e/playwright.config.mjs",
      'export default { testDir: ".", workers: 1, reporter: process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ? [["json"]] : "list" };\n',
    );
    writeTest(
      "e2e/a.spec.mjs",
      ['import { expect, test } from "@playwright/test";', ...lines, ""].join("\n"),
    );
  }

  it("a real Playwright run that passes logs a conclusive row and exits 0 (APPS-TOOLS-361)", () => {
    playwrightSpec(['test("works", async () => {', "  expect(1).toBe(1);", "});"]);
    writeScenarios(scenario("001", ['e2e/a.spec.mjs › "works"']));
    commitAll();
    const result = tool("e2e");
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(area()).toContain("# Result: passing since ");
    expect(lastRow()).toMatch(/ \| yes \| 1\/0\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run passed.");
  });

  it("a real Playwright run with a failing test writes its marks, logs a conclusive row and exits 1 (APPS-TOOLS-360)", () => {
    playwrightSpec([
      'test("works", async () => {});',
      'test("breaks", async () => {',
      "  expect(1).toBe(2);",
      "});",
    ]);
    writeScenarios(scenario("001", ['e2e/a.spec.mjs › "breaks"']));
    commitAll();
    const result = tool("e2e");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(area()).toMatch(/# Result: failing since .*: test 1 fails: /);
    expect(lastRow()).toMatch(/ \| yes \| 1\/1\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run failed: 1 test failed.");
  });

  it("names a real Playwright spec that imports a missing module (APPS-TOOLS-365)", () => {
    playwrightSpec(['import "./missing-module.mjs";', 'test("never runs", async () => {});']);
    writeScenarios(scenario("001", ['e2e/a.spec.mjs › "never runs"']));
    commitAll();
    const result = tool("e2e");
    expect(result.status, result.stdout + result.stderr).toBe(1);
    expect(result.stdout).toMatch(/^photos\/e2e\/a\.spec\.mjs failed to load: .*missing-module/m);
    expect(area()).toContain("# Result: not run yet");
    expect(lastRow()).toMatch(/ \| yes \| 0\/0\/0 \|$/);
    expect(lastLine(result.stdout)).toBe("The run failed: 1 file failed to load.");
  });

  it("a real Playwright run whose worker a signal stopped reads as inconclusive (APPS-TOOLS-362)", () => {
    playwrightSpec([
      'test("works", async () => {});',
      'test("dies", async () => {',
      '  process.kill(process.pid, "SIGKILL");',
      "  await new Promise((r) => setTimeout(r, 5000));",
      "});",
    ]);
    writeScenarios(scenario("001", ['e2e/a.spec.mjs › "works"']));
    commitAll();
    const result = tool("e2e");
    expect(result.status, result.stdout + result.stderr).toBe(3);
    expect(area()).toContain("# Result: not run yet");
    const cause = "a signal (SIGKILL) stopped the Playwright worker of photos/e2e/a.spec.mjs › dies";
    expect(lastRow()).toContain(`| no: ${cause} |`);
    expect(lastLine(result.stdout)).toBe(`The run was inconclusive: ${cause}.`);
  });

  it("a real Ctrl-C stops a real Vitest run, and the tool logs it", async () => {
    const pidFile = join(root, "worker.pid");
    writeTest(
      "tests/a.test.ts",
      `import { writeFileSync } from "node:fs";\nimport { it } from "vitest";\nit("waits", async () => {\n  writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\n  await new Promise((r) => setTimeout(r, 60000));\n}, 120000);\n`,
    );
    writeScenarios(scenario("001", ['tests/a.test.ts › "waits"']));
    commitAll();
    // A terminal's Ctrl-C reaches every process of its foreground group, so the tool runs in
    // a group of its own, and the test signals the group.
    const child = spawn(process.execPath, [SCRIPT, "--root", root, "unit"], {
      cwd: root,
      env: env(),
      detached: true,
    });
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", () => {});
    const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
    while (!existsSync(pidFile) || !readFileSync(pidFile, "utf8"))
      await new Promise((r) => setTimeout(r, 50));
    const worker = Number(readFileSync(pidFile, "utf8"));
    process.kill(-child.pid!, "SIGINT");
    expect(await exited).toBe(130);
    expect(() => process.kill(worker, 0)).toThrow();
    expect(area()).toContain("# Result: not run yet");
    expect(lastRow()).toContain("| no: stopped by SIGINT |");
    expect(lastLine(stdout)).toBe(
      "Stopped by SIGINT: the run was inconclusive, and no mark changed.",
    );
  });
});
