/**
 * scripts/scenario-marks.mjs, which writes the scenarios' result marks from
 * Vitest, Jest and Playwright JSON reports and JUnit XML by the rules in
 * scenarios/README.md. The tool is a copy of starkeep-core's, extended for this
 * repository's tiers, so the shared cases follow core's own tests.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = join(CHECKOUT, "scripts", "scenario-marks.mjs");

let root: string;

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function writeScenarios(body: string): void {
  writeFileSync(join(root, "scenarios", "area.md"), `# Area\n\n${body}`);
}

function scenario(id: string, tests: string[], result = "not run yet"): string {
  const lines = tests.map((t) => `  # Test: ${t}`).join("\n");
  return [
    "```gherkin",
    `Scenario: [AREA-${id}] A member sees the outcome`,
    "  # Intent: confirmed",
    lines,
    `  # Result: ${result}`,
    "  Given a member",
    "  When the member acts",
    "  Then the member sees the outcome",
    "```",
    "",
  ].join("\n");
}

type Result = {
  file: string;
  titles: string[];
  status: "passed" | "failed" | "skipped";
  message?: string;
  location?: { line: number; column: number };
};

function vitestReport(name: string, results: Result[]): string {
  const byFile = new Map<string, Result[]>();
  for (const r of results) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
  const report = {
    testResults: [...byFile].map(([file, rs]) => ({
      name: join(root, file),
      assertionResults: rs.map((r) => ({
        ancestorTitles: r.titles.slice(0, -1),
        title: r.titles[r.titles.length - 1],
        status: r.status,
        failureMessages: r.message ? [r.message] : [],
        ...(r.location ? { location: r.location } : {}),
      })),
    })),
  };
  const path = join(root, `${name}.json`);
  writeFileSync(path, JSON.stringify(report));
  return path;
}

function marks(tier: string, reports: string[], commit: string, ...extra: string[]) {
  const result = spawnSync(
    process.execPath,
    [
      SCRIPT,
      tier,
      "--root",
      root,
      "--commit",
      commit,
      ...(reports.length ? ["--reports", ...reports] : []),
      // A row from saved reports names the command that wrote them.
      ...(extra.includes("--command") ? [] : ["--command", "vitest run"]),
      ...extra,
    ],
    { encoding: "utf8" },
  );
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

const area = () => readFileSync(join(root, "scenarios", "area.md"), "utf8");
const runLog = () => readFileSync(join(root, "scenarios", "run-log.md"), "utf8");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "scenario-marks-"));
  mkdirSync(join(root, "scenarios"));
  writeFileSync(
    join(root, "scenarios", "run-log.md"),
    "# Run log\n\n| Date | Commit | Tier | Command | Conclusive | Result |\n| --- | --- | --- | --- | --- | --- |\n",
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("scenario-marks", () => {
  it("marks a scenario passing with the run's date, tier and commit, and logs the run", () => {
    writeScenarios(scenario("001", ['pkg/a.test.ts › "group > works"']));
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["group", "works"], status: "passed" },
    ]);
    marks("unit", [report], "abc1234");
    expect(area()).toContain(`# Result: passing since ${today()} (unit, abc1234)`);
    expect(runLog()).toContain(`| ${today()} | abc1234 | unit |`);
    expect(runLog()).toContain("| yes | 1/0/0 |");
  });

  it("leaves the mark alone when a later run shows the same state", () => {
    writeScenarios(
      scenario("001", ['pkg/a.test.ts › "works"'], "passing since 2026-01-02 (unit, 1111111)"),
    );
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["works"], status: "passed" },
    ]);
    marks("unit", [report], "2222222");
    expect(area()).toContain("# Result: passing since 2026-01-02 (unit, 1111111)");
  });

  it("marks a scenario failing, naming the failing test by its position and the first line of the failure", () => {
    writeScenarios(
      scenario(
        "001",
        ['pkg/a.test.ts › "first"', 'pkg/a.test.ts › "second"'],
        "passing since 2026-01-02 (unit, 1111111)",
      ),
    );
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["first"], status: "passed" },
      {
        file: "pkg/a.test.ts",
        titles: ["second"],
        status: "failed",
        message: "AssertionError: expected 1 to be 2\n    at stack",
      },
    ]);
    marks("unit", [report], "abc1234");
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, abc1234): test 2 fails: AssertionError: expected 1 to be 2`,
    );
  });

  it("keeps a scenario not run yet until every tier it cites has run, then marks it from all of them", () => {
    writeScenarios(
      scenario("001", [
        'pkg/a.test.ts › "unit part"',
        'e2e-aws/src/journey.test.ts › "journey > cloud part"',
      ]),
    );
    marks(
      "unit",
      [vitestReport("unit", [{ file: "pkg/a.test.ts", titles: ["unit part"], status: "passed" }])],
      "abc1234",
    );
    expect(area()).toContain("# Result: not run yet");
    marks(
      "aws",
      [
        vitestReport("aws", [
          {
            file: "e2e-aws/src/journey.test.ts",
            titles: ["journey", "cloud part"],
            status: "passed",
          },
        ]),
      ],
      "def5678",
    );
    expect(area()).toContain(`# Result: passing since ${today()} (aws, def5678)`);
  });

  it("keeps a failure from another tier when this tier's tests pass", () => {
    writeScenarios(
      scenario("001", [
        'pkg/a.test.ts › "unit part"',
        'e2e-aws/src/journey.test.ts › "journey > cloud part"',
      ]),
    );
    marks(
      "aws",
      [
        vitestReport("aws", [
          {
            file: "e2e-aws/src/journey.test.ts",
            titles: ["journey", "cloud part"],
            status: "failed",
            message: "timeout",
          },
        ]),
      ],
      "abc1234",
    );
    marks(
      "unit",
      [vitestReport("unit", [{ file: "pkg/a.test.ts", titles: ["unit part"], status: "passed" }])],
      "def5678",
    );
    expect(area()).toContain(
      `# Result: failing since ${today()} (aws, abc1234): test 2 fails: timeout`,
    );
  });

  it("stores only cited tests, and leaves a stored state alone while the test's state holds", () => {
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"']));
    const states = () =>
      JSON.parse(readFileSync(join(root, "scenarios", "test-states.json"), "utf8"));
    marks(
      "unit",
      [
        vitestReport("unit", [
          { file: "pkg/a.test.ts", titles: ["works"], status: "passed" },
          { file: "pkg/a.test.ts", titles: ["uncited"], status: "passed" },
        ]),
      ],
      "abc1234",
    );
    expect(Object.keys(states())).toEqual(["pkg/a.test.ts › works"]);
    marks(
      "unit",
      [vitestReport("unit", [{ file: "pkg/a.test.ts", titles: ["works"], status: "passed" }])],
      "def5678",
    );
    expect(states()["pkg/a.test.ts › works"].commit).toBe("abc1234");
  });

  it("adds a missing result line under each scenario's tests, in the right place", () => {
    const strip = (text: string) => text.replace(/\n {2}# Result: not run yet/, "");
    writeScenarios(
      strip(scenario("001", ['pkg/a.test.ts › "one"'])) +
        "\n" +
        strip(scenario("002", ['pkg/a.test.ts › "two"'])),
    );
    marks(
      "unit",
      [
        vitestReport("unit", [
          { file: "pkg/a.test.ts", titles: ["one"], status: "passed" },
          { file: "pkg/a.test.ts", titles: ["two"], status: "failed", message: "broken" },
        ]),
      ],
      "abc1234",
    );
    const text = area();
    expect(text).toContain(
      `# Test: pkg/a.test.ts › "one"\n  # Result: passing since ${today()} (unit, abc1234)`,
    );
    expect(text).toContain(
      `# Test: pkg/a.test.ts › "two"\n  # Result: failing since ${today()} (unit, abc1234): test 1 fails: broken`,
    );
  });

  it("changes nothing for a skipped test", () => {
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"']));
    marks(
      "unit",
      [vitestReport("unit", [{ file: "pkg/a.test.ts", titles: ["works"], status: "skipped" }])],
      "abc1234",
    );
    expect(area()).toContain("# Result: not run yet");
  });

  it("lists a test line whose file ran but whose test did not", () => {
    writeScenarios(scenario("001", ['pkg/a.test.ts › "renamed long ago"']));
    const out = marks(
      "unit",
      [vitestReport("unit", [{ file: "pkg/a.test.ts", titles: ["works"], status: "passed" }])],
      "abc1234",
    );
    expect(out).toContain("[AREA-001] no result for pkg/a.test.ts › renamed long ago");
  });

  it("logs an inconclusive run and changes no mark", () => {
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"']));
    marks("unit", [], "abc1234", "--inconclusive", "the database timed out under load");
    expect(area()).toContain("# Result: not run yet");
    expect(runLog()).toContain("| no: the database timed out under load |");
  });

  it("reads a Playwright report, naming tests by their describe titles", () => {
    writeScenarios(scenario("001", ['e2e/tests/flow.spec.ts › "sign-in › signs in"']));
    const report = {
      config: { rootDir: join(root, "e2e", "tests") },
      suites: [
        {
          title: "flow.spec.ts",
          file: "flow.spec.ts",
          specs: [],
          suites: [
            {
              title: "sign-in",
              file: "flow.spec.ts",
              specs: [
                {
                  title: "signs in",
                  file: "flow.spec.ts",
                  tests: [{ status: "expected", results: [] }],
                },
              ],
            },
          ],
        },
      ],
    };
    const path = join(root, "e2e.json");
    writeFileSync(path, JSON.stringify(report));
    marks("e2e", [path], "abc1234");
    expect(area()).toContain(`# Result: passing since ${today()} (e2e, abc1234)`);
  });
});

// ---------- runs, run records and logged commands ----------

const git = (...args: string[]) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

function initRepo(): void {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(root, ".gitignore"), ".scenario-reports/\nbin/\n*.json.canned\ncalls.jsonl\n");
  git("add", ".");
  git("commit", "-q", "-m", "base");
}

// The packages the tiers run, with this repository's test scripts.
const SCRIPTS: Record<string, { name: string; scripts: Record<string, string> }> = {
  photos: {
    name: "photos-web",
    scripts: {
      test: "vitest run --project unit",
      "test:integration": "vitest run --project integration",
      "test:e2e":
        "node ../scripts/link-core-harness.mjs && playwright test -c e2e/playwright.config.ts",
      "test:aws": "node ../scripts/link-core-harness.mjs && vitest run -c e2e-aws/vitest.config.ts",
    },
  },
  "photos-mobile": {
    name: "@starkeep/photos-mobile",
    scripts: {
      test: "vitest run && jest",
      "test:android": "cd android && ./gradlew :starkeep-share:testDebugUnitTest",
    },
  },
  "packages/photos-albums": { name: "@starkeep/photos-albums", scripts: { test: "vitest run" } },
};

function workspace(dirs = Object.keys(SCRIPTS)): void {
  writeFileSync(
    join(root, "pnpm-workspace.yaml"),
    'packages:\n  - "photos"\n  - "photos-mobile"\n  - "packages/*"\n',
  );
  for (const dir of dirs) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, "package.json"), JSON.stringify(SCRIPTS[dir]));
  }
}

// A stand-in for pnpm: records each call, and writes a canned report where the tool asks
// for one, as Vitest (--outputFile.json), Jest (--outputFile) or Playwright
// (PLAYWRIGHT_JSON_OUTPUT_FILE) would. A setup part, such as `node`, exits
// FAKE_SETUP_STATUS.
const FAKE_PNPM = `#!/usr/bin/env node
const { appendFileSync, copyFileSync, mkdirSync } = require("node:fs");
const { dirname } = require("node:path");
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_PNPM_LOG, JSON.stringify({
  args,
  playwrightOutput: process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ?? null,
}) + "\\n");
const runner = args[args.indexOf("exec") + 1];
if (runner === "node") process.exit(Number(process.env.FAKE_SETUP_STATUS ?? "0"));
const out = args.find((a) => a.startsWith("--outputFile.json=") || a.startsWith("--outputFile="));
let target = null;
let source = null;
if (out) {
  target = out.slice(out.indexOf("=") + 1);
  source = runner === "jest" ? process.env.FAKE_JEST_REPORT : process.env.FAKE_VITEST_REPORT;
} else if (process.env.PLAYWRIGHT_JSON_OUTPUT_FILE) {
  target = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;
  source = process.env.FAKE_PLAYWRIGHT_REPORT;
}
if (target && source) {
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
}
const own = runner === "vitest" ? process.env.FAKE_VITEST_STATUS : runner === "jest" ? process.env.FAKE_JEST_STATUS : null;
process.exit(Number(own || process.env.FAKE_PNPM_STATUS || "0"));
`;

// A stand-in for Gradle's wrapper: records the call and its folder, and writes the canned
// JUnit XML where Gradle writes the share module's results.
const FAKE_GRADLEW = `#!/usr/bin/env node
const { appendFileSync, copyFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");
appendFileSync(process.env.FAKE_PNPM_LOG, JSON.stringify({
  args: ["./gradlew", ...process.argv.slice(2)],
  cwd: process.cwd(),
  playwrightOutput: null,
}) + "\\n");
if (process.env.FAKE_JUNIT_REPORT) {
  const dir = join(process.cwd(), "..", "modules", "starkeep-share", "android", "build", "test-results", "testDebugUnitTest");
  mkdirSync(dir, { recursive: true });
  copyFileSync(process.env.FAKE_JUNIT_REPORT, join(dir, "TEST-app.starkeep.share.SharePathsTest.xml"));
}
process.exit(Number(process.env.FAKE_GRADLE_STATUS ?? "0"));
`;

function fakeEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "bin", "pnpm"), FAKE_PNPM);
  chmodSync(join(root, "bin", "pnpm"), 0o755);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${join(root, "bin")}:${process.env.PATH}`,
    FAKE_PNPM_LOG: join(root, "calls.jsonl"),
    ...extra,
  };
  for (const key of Object.keys(env))
    if (
      key.startsWith("STARKEEP_AWS_") ||
      key === "VITEST_MAX_WORKERS" ||
      key === "STARKEEP_ENV_DIR"
    )
      delete env[key];
  return { ...env, ...extra };
}

function canned(name: string, results: Result[]): string {
  const path = vitestReport(name, results);
  const target = `${path}.canned`;
  copyFileSync(path, target);
  rmSync(path);
  return target;
}

function tool(args: string[], env: NodeJS.ProcessEnv = fakeEnv()) {
  return spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], {
    cwd: root,
    env,
    encoding: "utf8",
  });
}

type Call = { args: string[]; playwrightOutput: string | null; cwd?: string };
const calls = (): Call[] =>
  existsSync(join(root, "calls.jsonl"))
    ? readFileSync(join(root, "calls.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l))
    : [];
const lastRow = () => runLog().trim().split("\n").pop() ?? "";

const UNIT =
  "pnpm --filter photos-web exec vitest run --project unit; pnpm --filter @starkeep/photos-mobile exec vitest run; pnpm --filter @starkeep/photos-mobile exec jest; pnpm --filter @starkeep/photos-albums exec vitest run";

describe("scenario-marks logs the command that ran", () => {
  beforeEach(() => {
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"']));
    workspace();
    initRepo();
  });

  const passing = () =>
    canned("unit", [{ file: "pkg/a.test.ts", titles: ["works"], status: "passed" }]);

  it("runs each Vitest and Jest part of every package's test script with a report, and logs each part", () => {
    const jest = canned("jest", []);
    const result = tool(
      ["unit"],
      fakeEnv({ FAKE_VITEST_REPORT: passing(), FAKE_JEST_REPORT: jest }),
    );
    expect(result.status, result.stderr).toBe(0);
    const runs = calls();
    expect(runs.map((c) => c.args.slice(0, 5))).toEqual([
      ["--filter", "photos-web", "exec", "vitest", "run"],
      ["--filter", "@starkeep/photos-mobile", "exec", "vitest", "run"],
      ["--filter", "@starkeep/photos-mobile", "exec", "jest", "--json"],
      ["--filter", "@starkeep/photos-albums", "exec", "vitest", "run"],
    ]);
    expect(runs[0].args).toEqual(
      expect.arrayContaining([
        "--reporter=json",
        expect.stringMatching(/^--reporter=.*\/vitest-marker-reporter\.mjs$/),
        `--outputFile.json=${join(root, ".scenario-reports", "unit-0.json")}`,
      ]),
    );
    expect(runs[2].args).toEqual(
      expect.arrayContaining([
        "--testLocationInResults",
        `--outputFile=${join(root, ".scenario-reports", "unit-2.json")}`,
      ]),
    );
    const head = git("rev-parse", "--short", "HEAD");
    expect(lastRow()).toBe(`| ${today()} | ${head} | unit | \`${UNIT}\` | yes | 1/0/0 |`);
    expect(area()).toContain(`# Result: passing since ${today()} (unit, ${head})`);
  });

  it("runs and logs a package filter, a worker limit and runner arguments", () => {
    const result = tool(
      [
        "unit",
        "--filter",
        "@starkeep/photos-mobile",
        "--workers",
        "2",
        "--",
        "-t",
        "works well",
        "a.test.ts",
      ],
      fakeEnv({ FAKE_VITEST_REPORT: passing(), FAKE_JEST_REPORT: passing() }),
    );
    expect(result.status, result.stderr).toBe(0);
    const [vitestRun, jestRun] = calls();
    expect(calls()).toHaveLength(2);
    for (const run of [vitestRun, jestRun])
      expect(run.args).toEqual(
        expect.arrayContaining(["--maxWorkers=2", "-t", "works well", "a.test.ts"]),
      );
    expect(lastRow()).toContain(
      "| `pnpm --filter @starkeep/photos-mobile exec vitest run --maxWorkers=2 -t 'works well' a.test.ts; pnpm --filter @starkeep/photos-mobile exec jest --maxWorkers=2 -t 'works well' a.test.ts` |",
    );
  });

  it("takes Vitest's worker limit from VITEST_MAX_WORKERS", () => {
    const result = tool(
      ["unit", "--filter", "@starkeep/photos-mobile"],
      fakeEnv({
        FAKE_VITEST_REPORT: passing(),
        FAKE_JEST_REPORT: passing(),
        VITEST_MAX_WORKERS: "3",
      }),
    );
    expect(result.status, result.stderr).toBe(0);
    expect(calls()[0].args).toContain("--maxWorkers=3");
    expect(calls()[1].args.some((a) => a.startsWith("--maxWorkers"))).toBe(false);
  });

  it("runs a setup part as it stands, before the tests, and stops with no row when it fails", () => {
    const report = canned("aws", [{ file: "pkg/a.test.ts", titles: ["works"], status: "passed" }]);
    const result = tool(["aws"], fakeEnv({ FAKE_VITEST_REPORT: report }));
    expect(result.status, result.stderr).toBe(0);
    expect(calls().map((c) => c.args.slice(3, 5))).toEqual([
      ["node", "../scripts/link-core-harness.mjs"],
      ["vitest", "run"],
    ]);
    const before = runLog();
    const broken = tool(["aws"], fakeEnv({ FAKE_VITEST_REPORT: report, FAKE_SETUP_STATUS: "3" }));
    expect(broken.status).not.toBe(0);
    expect(broken.stderr).toContain(
      'The setup step "pnpm --filter photos-web exec node ../scripts/link-core-harness.mjs" exited 3.',
    );
    expect(calls()).toHaveLength(3);
    expect(runLog()).toBe(before);
  });

  it("names the stack prefix, the region from .env.local and the teardown mode on a cloud row", () => {
    writeFileSync(join(root, ".env.local"), "# local\nSTARKEEP_AWS_E2E_REGION=us-west-2\n");
    const report = canned("aws", [{ file: "pkg/a.test.ts", titles: ["works"], status: "passed" }]);
    const result = tool(
      ["aws"],
      fakeEnv({
        FAKE_VITEST_REPORT: report,
        STARKEEP_AWS_TESTS: "1",
        STARKEEP_AWS_TEARDOWN: "none",
      }),
    );
    expect(result.status, result.stderr).toBe(0);
    expect(lastRow()).toContain(
      "| `STARKEEP_AWS_TESTS=1 STARKEEP_AWS_STACK_PREFIX=sktest STARKEEP_AWS_E2E_REGION=us-west-2 STARKEEP_AWS_TEARDOWN=none pnpm --filter photos-web exec node ../scripts/link-core-harness.mjs; pnpm --filter photos-web exec vitest run -c e2e-aws/vitest.config.ts` |",
    );
  });

  it("refuses saved reports without the command that wrote them", () => {
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["works"], status: "passed" },
    ]);
    const result = tool(["unit", "--reports", report, "--commit", "abc1234"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("--command");
    expect(area()).toContain("# Result: not run yet");
  });

  it("logs saved reports under the command the caller names", () => {
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["works"], status: "passed" },
    ]);
    const result = tool([
      "unit",
      "--reports",
      report,
      "--commit",
      "abc1234",
      "--command",
      "npx vitest run --project unit a.test.ts",
    ]);
    expect(result.status, result.stderr).toBe(0);
    expect(lastRow()).toBe(
      `| ${today()} | abc1234 | unit | \`npx vitest run --project unit a.test.ts\` | yes | 1/0/0 |`,
    );
  });

  it("refuses a HEAD newer than the saved reports unless the caller names the commit", () => {
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["works"], status: "passed" },
    ]);
    const hourAgo = new Date(Date.now() - 3_600_000);
    utimesSync(report, hourAgo, hourAgo);
    const result = tool(["unit", "--reports", report, "--command", "vitest run"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("--commit");
  });

  it("logs an inconclusive verdict on the tool's own run under the run's start commit and command", () => {
    const first = tool(
      ["unit", "--filter", "photos-web"],
      fakeEnv({ FAKE_VITEST_REPORT: passing() }),
    );
    expect(first.status, first.stderr).toBe(0);
    const ran = git("rev-parse", "--short", "HEAD");
    // The agent discards the tool's changes, and a commit lands before the verdict.
    git("checkout", "--", "scenarios");
    writeFileSync(join(root, "later.txt"), "later\n");
    git("add", "later.txt");
    git("commit", "-q", "-m", "later");
    const verdict = tool(["unit", "--inconclusive", "a test timed out under load"]);
    expect(verdict.status, verdict.stderr).toBe(0);
    expect(lastRow()).toBe(
      `| ${today()} | ${ran} | unit | \`pnpm --filter photos-web exec vitest run --project unit\` | no: a test timed out under load | 1/0/0 |`,
    );
    expect(area()).toContain("# Result: not run yet");
    // The record serves one verdict only.
    const again = tool(["unit", "--inconclusive", "again"]);
    expect(again.status).not.toBe(0);
    expect(again.stderr).toContain("--command");
  });

  it("marks from the tool's own saved reports under the run's start commit and command", () => {
    const first = tool(
      ["unit", "--filter", "photos-web"],
      fakeEnv({ FAKE_VITEST_REPORT: passing() }),
    );
    expect(first.status, first.stderr).toBe(0);
    const ran = git("rev-parse", "--short", "HEAD");
    git("checkout", "--", "scenarios");
    writeFileSync(join(root, "later.txt"), "later\n");
    git("add", "later.txt");
    git("commit", "-q", "-m", "later");
    const report = join(root, ".scenario-reports", "unit-0.json");
    const again = tool(["unit", "--reports", report]);
    expect(again.status, again.stderr).toBe(0);
    expect(lastRow()).toContain(
      `| ${ran} | unit | \`pnpm --filter photos-web exec vitest run --project unit\` | yes | 1/0/0 |`,
    );
    expect(area()).toContain(`# Result: passing since ${today()} (unit, ${ran})`);
  });

  it("does not take the record's run for a report that a later run overwrote", () => {
    const first = tool(
      ["unit", "--filter", "photos-web"],
      fakeEnv({ FAKE_VITEST_REPORT: passing() }),
    );
    expect(first.status, first.stderr).toBe(0);
    git("checkout", "--", "scenarios");
    // A hand run writes the same report path after the tool's run ended.
    const report = join(root, ".scenario-reports", "unit-0.json");
    copyFileSync(passing(), report);
    const later = new Date(Date.now() + 60_000);
    utimesSync(report, later, later);
    const again = tool(["unit", "--reports", report, "--commit", "abc1234"]);
    expect(again.status).not.toBe(0);
    expect(again.stderr).toContain("--command");
  });

  it("logs an inconclusive hand run under the caller's command and commit, and keeps the record", () => {
    const first = tool(
      ["unit", "--filter", "photos-web"],
      fakeEnv({ FAKE_VITEST_REPORT: passing() }),
    );
    expect(first.status, first.stderr).toBe(0);
    const ran = git("rev-parse", "--short", "HEAD");
    git("checkout", "--", "scenarios");
    const noCommit = tool(["unit", "--inconclusive", "hung", "--command", "vitest run a.test.ts"]);
    expect(noCommit.status).not.toBe(0);
    expect(noCommit.stderr).toContain("--commit");
    const hand = tool([
      "unit",
      "--inconclusive",
      "hung",
      "--command",
      "vitest run a.test.ts",
      "--commit",
      "def5678",
    ]);
    expect(hand.status, hand.stderr).toBe(0);
    expect(lastRow()).toBe(
      `| ${today()} | def5678 | unit | \`vitest run a.test.ts\` | no: hung | 0/0/0 |`,
    );
    const tools = tool(["unit", "--inconclusive", "timed out"]);
    expect(tools.status, tools.stderr).toBe(0);
    expect(lastRow()).toContain(
      `| ${ran} | unit | \`pnpm --filter photos-web exec vitest run --project unit\` |`,
    );
  });

  it("warns while the merge driver for scenario marks is not installed", () => {
    const env = fakeEnv({ FAKE_VITEST_REPORT: passing() });
    const before = tool(["unit", "--filter", "photos-web"], env);
    expect(before.stderr).toContain("pnpm scenario-marks install-merge-driver");
    const install = tool(["install-merge-driver"]);
    expect(install.status, install.stderr).toBe(0);
    expect(git("config", "--get", "merge.scenario-marks.driver")).toBe(
      "node scripts/scenario-marks.mjs merge-driver %O %A %B %P %S %X %Y",
    );
    const after = tool(["unit", "--filter", "photos-web"], env);
    expect(after.stderr).not.toContain("install-merge-driver");
  });

  it("takes an exported region over .env.local, .env.local over .env, and teardown all by default", () => {
    writeFileSync(join(root, ".env.local"), "STARKEEP_AWS_E2E_REGION=us-west-2\n");
    writeFileSync(
      join(root, ".env"),
      "STARKEEP_AWS_E2E_REGION=eu-west-1\nSTARKEEP_AWS_STACK_PREFIX=skbase\n",
    );
    const report = canned("aws", [{ file: "pkg/a.test.ts", titles: ["works"], status: "passed" }]);
    const fromFiles = tool(["aws"], fakeEnv({ FAKE_VITEST_REPORT: report }));
    expect(fromFiles.status, fromFiles.stderr).toBe(0);
    expect(lastRow()).toContain(
      "| `STARKEEP_AWS_STACK_PREFIX=skbase STARKEEP_AWS_E2E_REGION=us-west-2 STARKEEP_AWS_TEARDOWN=all pnpm --filter photos-web exec",
    );
    const exported = tool(
      ["aws"],
      fakeEnv({ FAKE_VITEST_REPORT: report, STARKEEP_AWS_E2E_REGION: "ap-south-1" }),
    );
    expect(exported.status, exported.stderr).toBe(0);
    expect(lastRow()).toContain("STARKEEP_AWS_E2E_REGION=ap-south-1 ");
  });

  it("reads a cloud row's region where the harness reads it", () => {
    writeFileSync(
      join(root, ".env.local"),
      "STARKEEP_AWS_E2E_REGION=us-west-2 # the test region\n",
    );
    const env = { FAKE_VITEST_REPORT: passing(), STARKEEP_AWS_TESTS: "1" };
    // The harness loads the workspace root's files; dotenv drops an inline comment.
    const aws = tool(["aws"], fakeEnv(env));
    expect(aws.status, aws.stderr).toBe(0);
    expect(lastRow()).toContain("STARKEEP_AWS_E2E_REGION=us-west-2 STARKEEP_AWS_TEARDOWN=all pnpm");
    // STARKEEP_ENV_DIR points every harness at another folder.
    mkdirSync(join(root, "envs"));
    writeFileSync(join(root, "envs", ".env"), "STARKEEP_AWS_E2E_REGION=ap-south-1\n");
    const moved = tool(["aws"], fakeEnv({ ...env, STARKEEP_ENV_DIR: join(root, "envs") }));
    expect(moved.status, moved.stderr).toBe(0);
    expect(lastRow()).toContain("STARKEEP_AWS_E2E_REGION=ap-south-1 ");
  });

  it("escapes a pipe in the logged command, so the table row holds", () => {
    const result = tool(
      ["unit", "--filter", "photos-web", "--", "-t", "a|b"],
      fakeEnv({ FAKE_VITEST_REPORT: passing() }),
    );
    expect(result.status, result.stderr).toBe(0);
    expect(lastRow()).toContain("-t 'a\\|b'` | yes |");
  });

  it("refuses run options on saved reports, and a filter that names no package the tier runs", () => {
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["works"], status: "passed" },
    ]);
    const saved = tool(["unit", "--reports", report, "--filter", "photos-web"]);
    expect(saved.status).not.toBe(0);
    expect(saved.stderr).toContain("apply only to a run");
    const other = tool(["e2e", "--filter", "@starkeep/photos-mobile"]);
    expect(other.status).not.toBe(0);
    expect(other.stderr).toContain(
      "No package named @starkeep/photos-mobile has a test:e2e script that the e2e tier runs.",
    );
    expect(calls()).toEqual([]);
  });

  it("refuses --commit and --command on a run, which logs the commit and the command it ran", () => {
    for (const extra of [
      ["--commit", "abc1234"],
      ["--command", "vitest run"],
    ]) {
      const result = tool(["unit", ...extra], fakeEnv({ FAKE_VITEST_REPORT: passing() }));
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("apply only to saved reports");
    }
    expect(calls()).toEqual([]);
  });

  it("names the command of saved reports that are only partly the tool's own", () => {
    const first = tool(
      ["unit", "--filter", "photos-web"],
      fakeEnv({ FAKE_VITEST_REPORT: passing() }),
    );
    expect(first.status, first.stderr).toBe(0);
    git("checkout", "--", "scenarios");
    const own = join(root, ".scenario-reports", "unit-0.json");
    const other = vitestReport("other", [
      { file: "pkg/a.test.ts", titles: ["works"], status: "passed" },
    ]);
    const mixed = tool(["unit", "--reports", own, other, "--commit", "abc1234"]);
    expect(mixed.status).not.toBe(0);
    expect(mixed.stderr).toContain("--command");
  });

  it("refuses a runner argument that a part's runner does not take, naming the part", () => {
    const vitestOnly = tool(["unit", "--", "--project", "unit"]);
    expect(vitestOnly.status).toBe(2);
    expect(vitestOnly.stderr).toContain("passes jest only -t");
    expect(vitestOnly.stderr).toContain(
      'cannot pass --project to "jest" of @starkeep/photos-mobile',
    );
    expect(calls()).toEqual([]);
  });

  it("logs a run as inconclusive, and changes no mark, when a part wrote no report", () => {
    // Jest stops at its config with exit 1, the code it also uses for failing tests.
    const result = tool(
      ["unit", "--filter", "@starkeep/photos-mobile"],
      fakeEnv({ FAKE_VITEST_REPORT: passing(), FAKE_JEST_STATUS: "1" }),
    );
    expect(result.status, result.stderr).toBe(0);
    expect(lastRow()).toContain(
      "| no: pnpm --filter @starkeep/photos-mobile exec jest wrote no report | 1/0/0 |",
    );
    // Not even the part that reported gets a mark or a state.
    expect(area()).toContain("# Result: not run yet");
    expect(existsSync(join(root, "scenarios", "test-states.json"))).toBe(false);
  });

  it("logs a run as inconclusive, and changes no mark, when an earlier part broke and a later part passed", () => {
    const result = tool(
      ["unit", "--filter", "@starkeep/photos-mobile"],
      fakeEnv({
        FAKE_VITEST_REPORT: canned("broken", []),
        FAKE_VITEST_STATUS: "2",
        FAKE_JEST_REPORT: passing(),
      }),
    );
    expect(result.status, result.stderr).toBe(0);
    expect(lastRow()).toContain("| no: the command exited 2 |");
    // Not even the part that reported gets a mark or a state.
    expect(area()).toContain("# Result: not run yet");
    expect(existsSync(join(root, "scenarios", "test-states.json"))).toBe(false);
  });
});

describe("scenario-marks reads what ran", () => {
  it("raises no warning for a report file with zero results", () => {
    writeScenarios(scenario("001", ['e2e-aws/src/region.unit.test.ts › "picks a region"']));
    const path = join(root, "aws.json");
    writeFileSync(
      path,
      JSON.stringify({
        testResults: [
          { name: join(root, "e2e-aws/src/region.unit.test.ts"), assertionResults: [] },
        ],
      }),
    );
    const out = marks("aws", [path], "abc1234");
    expect(out).not.toContain("no result for");
    expect(out).toContain("0 test lines without a result");
  });

  it("clears a failing mark once its failing test passes, while another cited test never ran", () => {
    writeScenarios(
      scenario("001", [
        'pkg/a.test.ts › "unit part"',
        'e2e-aws/src/journey.test.ts › "cloud part"',
      ]),
    );
    marks(
      "unit",
      [
        vitestReport("unit", [
          { file: "pkg/a.test.ts", titles: ["unit part"], status: "failed", message: "broken" },
        ]),
      ],
      "abc1234",
    );
    expect(area()).toContain(`# Result: failing since ${today()} (unit, abc1234): test 1 fails`);
    marks(
      "unit",
      [vitestReport("unit", [{ file: "pkg/a.test.ts", titles: ["unit part"], status: "passed" }])],
      "def5678",
    );
    expect(area()).toContain("# Result: not run yet");
  });
});

// ---------- Playwright tiers keep the config's reporters ----------

// Playwright's and Vitest's own CLIs, which Photos runs, and Jest's, which Photos on the
// phone runs.
const PLAYWRIGHT = realpathSync(join(CHECKOUT, "photos", "node_modules", "@playwright", "test"));
const VITEST = realpathSync(join(CHECKOUT, "photos", "node_modules", "vitest", "vitest.mjs"));
const JEST = realpathSync(
  join(CHECKOUT, "photos-mobile", "node_modules", "jest", "bin", "jest.js"),
);

// A stand-in for pnpm that runs the real CLI of each part's runner in FAKE_RUN_DIR, with
// the arguments the tool passes after `exec <runner>`. A setup part passes. The child drops
// the outer run's Vitest and Jest variables.
const LIVE_PNPM = `#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_PNPM_LOG, JSON.stringify({
  args,
  playwrightOutput: process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ?? null,
}) + "\\n");
const exec = args.indexOf("exec");
const runner = args[exec + 1];
const cli = { vitest: process.env.FAKE_VITEST_CLI, jest: process.env.FAKE_JEST_CLI, playwright: process.env.FAKE_PLAYWRIGHT_CLI }[runner];
if (!cli) process.exit(0);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VITEST") && !k.startsWith("JEST")));
const run = spawnSync(process.execPath, [cli, ...args.slice(exec + 2)], {
  cwd: process.env.FAKE_RUN_DIR,
  env,
  stdio: "inherit",
});
process.exit(run.status ?? 2);
`;

function liveEnv(dir: string): NodeJS.ProcessEnv {
  const env = fakeEnv({
    FAKE_VITEST_CLI: VITEST,
    FAKE_JEST_CLI: JEST,
    FAKE_PLAYWRIGHT_CLI: join(PLAYWRIGHT, "cli.js"),
    FAKE_RUN_DIR: dir,
  });
  writeFileSync(join(root, "bin", "pnpm"), LIVE_PNPM);
  return env;
}

describe("scenario-marks Playwright tiers", () => {
  beforeEach(() => {
    // Playwright reports paths under the resolved temporary folder, such as /private/var
    // on macOS, so the tool must read the same root.
    root = realpathSync(root);
    workspace(["photos"]);
    initRepo();
  });

  it("passes e2e no reporter, which would replace the config's reporters, and names the JSON report's file", () => {
    const empty = join(root, "empty.json.canned");
    writeFileSync(empty, JSON.stringify({ config: { rootDir: root }, suites: [] }));
    const result = tool(["e2e"], fakeEnv({ FAKE_PLAYWRIGHT_REPORT: empty }));
    expect(result.status, result.stderr).toBe(0);
    const [setup, call] = calls();
    expect(setup.args.slice(3)).toEqual(["node", "../scripts/link-core-harness.mjs"]);
    expect(call.args.filter((a) => a.startsWith("--reporter"))).toEqual([]);
    expect(call.playwrightOutput).toBe(join(root, ".scenario-reports", "e2e-1.json"));
  });

  it("fails a run that wrote no report and points at the json reporter convention", () => {
    const result = tool(["e2e"], fakeEnv());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      'A Playwright run writes one only when its config adds the json reporter while PLAYWRIGHT_JSON_OUTPUT_FILE is set, as scenarios/README.md, section "Tooling", says.',
    );
  });

  it("runs the config's own reporters and marks from the JSON report", () => {
    writeScenarios(scenario("001", ['photos/e2e/a.spec.mjs › "passes"']));
    const dir = join(root, "photos");
    mkdirSync(join(dir, "e2e"), { recursive: true });
    // The convention every Playwright config follows: its own reporters, and the JSON
    // reporter while the tool names a report file.
    writeFileSync(
      join(dir, "e2e", "playwright.config.ts"),
      `export default {
  testDir: ".",
  testMatch: "**/*.spec.mjs",
  reporter: [["list"], ["./finish-reporter.mjs"], ...(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ? [["json"]] : [])],
};
`,
    );
    writeFileSync(
      join(dir, "e2e", "finish-reporter.mjs"),
      `import { writeFileSync } from "node:fs";
export default class {
  onEnd(result) { writeFileSync(${JSON.stringify(join(root, "finished"))}, result.status); }
  printsToStdio() { return false; }
}
`,
    );
    writeFileSync(
      join(dir, "e2e", "a.spec.mjs"),
      `import { expect, test } from ${JSON.stringify(join(PLAYWRIGHT, "index.mjs"))};
test("passes", () => { expect(1).toBe(1); });
`,
    );
    const result = tool(["e2e"], liveEnv(dir));
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(join(root, "finished"), "utf8")).toBe("passed");
    const head = git("rev-parse", "--short", "HEAD");
    expect(area()).toContain(`# Result: passing since ${today()} (e2e, ${head})`);
  });
});

// Loads a real Playwright config in a child process and returns its reporters. The child
// stubs Playwright out, so the test needs no browser.
function configReporters(config: string, env: Record<string, string>): unknown {
  const stub = join(root, "stub-playwright.mjs");
  writeFileSync(
    stub,
    `export async function resolve(specifier, context, next) {
  if (specifier !== "@playwright/test") return next(specifier, context);
  const source = "export const defineConfig = (c) => c; export const devices = new Proxy({}, { get: () => ({}) });";
  return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
}
`,
  );
  const load = `import { register } from "node:module";
register(${JSON.stringify(pathToFileURL(stub).href)});
const config = (await import(${JSON.stringify(pathToFileURL(join(CHECKOUT, config)).href)})).default;
console.log(JSON.stringify(config.reporter));
`;
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  if (!("PLAYWRIGHT_JSON_OUTPUT_FILE" in env)) delete childEnv.PLAYWRIGHT_JSON_OUTPUT_FILE;
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "--eval", load],
    { cwd: join(CHECKOUT, "photos"), env: childEnv, encoding: "utf8" },
  );
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout);
}

describe("the Playwright configs that the marks tool's tiers run", () => {
  // A new Playwright tier adds its config here.
  it("photos/e2e/playwright.config.ts adds the json reporter to its own reporters only while PLAYWRIGHT_JSON_OUTPUT_FILE is set", () => {
    const config = "photos/e2e/playwright.config.ts";
    const report = join(root, "report.json");
    expect(configReporters(config, { PLAYWRIGHT_JSON_OUTPUT_FILE: report })).toEqual([
      ["list"],
      ["json"],
    ]);
    // CI runs the config without the variable and keeps its own reporters.
    expect(configReporters(config, {})).toEqual([["list"]]);
  });
});

// ---------- the android tier and JUnit XML ----------

// A JUnit XML report as Gradle writes one per test class.
function junitReport(
  classname: string,
  cases: { name: string; classname?: string; failure?: string; skipped?: boolean }[],
  out = "",
): string {
  const escape = (text: string) =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const body = cases
    .map((c) => {
      const open = `  <testcase name="${escape(c.name)}" classname="${escape(c.classname ?? classname)}" time="0.01"`;
      if (c.failure)
        return `${open}>\n    <failure message="${escape(c.failure)}" type="java.lang.AssertionError">${escape(c.failure)}\n\tat Foo.bar(Foo.kt:1)</failure>\n  </testcase>`;
      if (c.skipped) return `${open}>\n    <skipped/>\n  </testcase>`;
      return `${open}/>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="${classname}" tests="${cases.length}" skipped="0" failures="0" errors="0" timestamp="2026-12-11T00:00:00" hostname="h" time="0.1">
  <properties/>
${body}
  <system-out><![CDATA[${out}]]></system-out>
  <system-err><![CDATA[]]></system-err>
</testsuite>
`;
}

const KOTLIN_TEST =
  "photos-mobile/modules/starkeep-share/android/src/test/java/app/starkeep/share/SharePathsTest.kt";

function kotlinSource(): void {
  mkdirSync(dirname(join(root, KOTLIN_TEST)), { recursive: true });
  writeFileSync(
    join(root, KOTLIN_TEST),
    "package app.starkeep.share\n\nimport org.junit.Test\n\nclass SharePathsTest {\n  @Test\n  fun readsTheStripPath() {}\n\n  class Nested {\n    @Test\n    fun `keeps a token`() {}\n  }\n}\n",
  );
}

// The line the Kotlin helper prints, read from its source, so the helper and the tool agree.
const HELPER_LINE = readFileSync(
  join(
    CHECKOUT,
    "photos-mobile",
    "android-test-support",
    "src",
    "app",
    "starkeep",
    "testsupport",
    "ExpectFailure.kt",
  ),
  "utf8",
).match(/const val EXPECTED_FAILURE_LINE = "([^"]+)"/)?.[1];

describe("scenario-marks JUnit reports", () => {
  it("names a JVM test by its method after any nested class, in the source file of its class", () => {
    kotlinSource();
    writeScenarios(
      [
        scenario("001", [`${KOTLIN_TEST} › "readsTheStripPath"`]),
        scenario("002", [`${KOTLIN_TEST} › "Nested › keeps a token"`]),
        scenario("003", [`${KOTLIN_TEST} › "is skipped"`]),
      ].join("\n"),
    );
    const report = join(root, "TEST-app.starkeep.share.SharePathsTest.xml");
    writeFileSync(
      report,
      junitReport("app.starkeep.share.SharePathsTest", [
        { name: "readsTheStripPath" },
        {
          name: "keeps a token",
          classname: "app.starkeep.share.SharePathsTest$Nested",
          failure: "java.lang.AssertionError: expected:<1> but was:<2>",
        },
        { name: "is skipped", skipped: true },
      ]),
    );
    const out = marks("android", [report], "abc1234", "--command", "./gradlew test");
    expect(area()).toContain(`# Result: passing since ${today()} (android, abc1234)`);
    expect(area()).toContain(
      `# Result: failing since ${today()} (android, abc1234): test 1 fails: java.lang.AssertionError: expected:<1> but was:<2>`,
    );
    expect(out).toContain("run 1/1/1 passed/failed/skipped");
    expect(out).not.toContain("no result for");
  });

  it("marks a test that the expectFailure helper ran as an expected failure, by the line the helper printed", () => {
    expect(HELPER_LINE).toBeDefined();
    kotlinSource();
    writeScenarios(
      [
        scenarioWithDefect("001", [`${KOTLIN_TEST} › "readsTheStripPath"`], "not run yet", "STA-7"),
        scenario("002", [`${KOTLIN_TEST} › "Nested › keeps a token"`]),
      ].join("\n"),
    );
    const report = join(root, "TEST-app.starkeep.share.SharePathsTest.xml");
    writeFileSync(
      report,
      junitReport(
        "app.starkeep.share.SharePathsTest",
        [
          { name: "readsTheStripPath" },
          { name: "keeps a token", classname: "app.starkeep.share.SharePathsTest$Nested" },
        ],
        `other output\n${HELPER_LINE} app.starkeep.share.SharePathsTest#readsTheStripPath\n`,
      ),
    );
    marks("android", [report], "abc1234", "--command", "./gradlew test");
    expect(area()).toContain(
      `# Result: failing since ${today()} (android, abc1234): fails as expected, STA-7`,
    );
    expect(area()).toContain(`# Result: passing since ${today()} (android, abc1234)`);
  });

  it("fails a marked test whose block passed, with the helper's message", () => {
    kotlinSource();
    writeScenarios(
      scenarioWithDefect("001", [`${KOTLIN_TEST} › "readsTheStripPath"`], "not run yet", "STA-7"),
    );
    const report = join(root, "TEST-app.starkeep.share.SharePathsTest.xml");
    writeFileSync(
      report,
      junitReport("app.starkeep.share.SharePathsTest", [
        {
          name: "readsTheStripPath",
          failure: "java.lang.AssertionError: Expected to fail, but passed.",
        },
      ]),
    );
    marks("android", [report], "abc1234", "--command", "./gradlew test");
    expect(area()).toContain(
      `# Result: failing since ${today()} (android, abc1234): test 1 fails: java.lang.AssertionError: Expected to fail, but passed.`,
    );
  });
});

describe("scenario-marks android tier", () => {
  beforeEach(() => {
    workspace(["photos-mobile"]);
    mkdirSync(join(root, "photos-mobile", "android"), { recursive: true });
    writeFileSync(join(root, "photos-mobile", "android", "gradlew"), FAKE_GRADLEW);
    chmodSync(join(root, "photos-mobile", "android", "gradlew"), 0o755);
    kotlinSource();
    initRepo();
  });

  const results = () =>
    join(
      root,
      "photos-mobile",
      "modules",
      "starkeep-share",
      "android",
      "build",
      "test-results",
      "testDebugUnitTest",
    );

  it("runs Gradle in the folder the script's cd names, with --continue, and marks from its JUnit XML", () => {
    writeScenarios(scenario("001", [`${KOTLIN_TEST} › "readsTheStripPath"`]));
    const report = join(root, "junit.json.canned");
    writeFileSync(
      report,
      junitReport("app.starkeep.share.SharePathsTest", [{ name: "readsTheStripPath" }]),
    );
    const result = tool(["android"], fakeEnv({ FAKE_JUNIT_REPORT: report }));
    expect(result.status, result.stderr).toBe(0);
    const [run] = calls();
    expect(run.args).toEqual(["./gradlew", ":starkeep-share:testDebugUnitTest", "--continue"]);
    expect(realpathSync(run.cwd ?? "")).toBe(realpathSync(join(root, "photos-mobile", "android")));
    const head = git("rev-parse", "--short", "HEAD");
    expect(area()).toContain(`# Result: passing since ${today()} (android, ${head})`);
    expect(lastRow()).toContain(
      "| android | `cd photos-mobile/android && ./gradlew :starkeep-share:testDebugUnitTest --continue` | yes | 1/0/0 |",
    );
  });

  it("clears the last run's JUnit XML first, so a run that wrote none logs no result from it", () => {
    writeScenarios(scenario("001", [`${KOTLIN_TEST} › "readsTheStripPath"`]));
    mkdirSync(results(), { recursive: true });
    writeFileSync(
      join(results(), "TEST-old.xml"),
      junitReport("app.starkeep.share.SharePathsTest", [{ name: "readsTheStripPath" }]),
    );
    const result = tool(["android"], fakeEnv({ FAKE_GRADLE_STATUS: "1" }));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("The run wrote no report.");
    expect(existsSync(join(results(), "TEST-old.xml"))).toBe(false);
    expect(area()).toContain("# Result: not run yet");
  });

  it("passes -t to Gradle as a --tests filter, and refuses test files", () => {
    writeScenarios(scenario("001", [`${KOTLIN_TEST} › "readsTheStripPath"`]));
    const report = join(root, "junit.json.canned");
    writeFileSync(
      report,
      junitReport("app.starkeep.share.SharePathsTest", [{ name: "readsTheStripPath" }]),
    );
    const result = tool(
      ["android", "--", "-t", "SharePaths"],
      fakeEnv({ FAKE_JUNIT_REPORT: report }),
    );
    expect(result.status, result.stderr).toBe(0);
    expect(calls()[0].args).toEqual([
      "./gradlew",
      ":starkeep-share:testDebugUnitTest",
      "--continue",
      "--tests",
      "*SharePaths*",
    ]);
    const files = tool(["android", "--", "SharePathsTest.kt"]);
    expect(files.status).toBe(2);
    expect(files.stderr).toContain("passes gradle only -t");
  });

  it("names the prebuild step when the folder the script runs in does not exist", () => {
    rmSync(join(root, "photos-mobile", "android"), { recursive: true });
    const result = tool(["android"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("runs in photos-mobile/android, which does not exist");
    expect(result.stderr).toContain("pnpm --dir photos-mobile prebuild");
  });
});

// ---------- the merge driver (STA-323) ----------

describe("scenario-marks merge driver", () => {
  const entry = (status: string, date: string, commit: string) => ({
    status,
    tier: "unit",
    commit,
    date,
  });

  function driver(path: string, base: string, ours: string, theirs: string, labels: string[] = []) {
    const files = ["base", "ours", "theirs"].map((n) => join(root, `${n}.tmp`));
    [base, ours, theirs].forEach((text, i) => writeFileSync(files[i], text));
    const result = spawnSync(
      process.execPath,
      [SCRIPT, "merge-driver", ...files, path, ...labels],
      {
        cwd: root,
        encoding: "utf8",
      },
    );
    return { status: result.status, stderr: result.stderr, merged: readFileSync(files[1], "utf8") };
  }

  const json = (o: object) => `${JSON.stringify(o, null, 2)}\n`;

  it("merges test states per test, keeping each side's own changes", () => {
    const base = { a: entry("passing", "2026-12-01", "1111111") };
    const ours = { ...base, b: entry("passing", "2026-12-02", "2222222") };
    const theirs = {
      a: entry("failing", "2026-12-03", "3333333"),
      c: entry("passing", "2026-12-03", "3333333"),
    };
    const result = driver("scenarios/test-states.json", json(base), json(ours), json(theirs));
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.merged)).toEqual({
      a: entry("failing", "2026-12-03", "3333333"),
      b: entry("passing", "2026-12-02", "2222222"),
      c: entry("passing", "2026-12-03", "3333333"),
    });
    expect(Object.keys(JSON.parse(result.merged))).toEqual(["a", "b", "c"]);
  });

  it("keeps the first run of a shared state, and the failing state whenever the states differ", () => {
    const base = {};
    const ours = {
      same: entry("passing", "2026-12-05", "5555555"),
      newer: entry("passing", "2026-12-07", "7777777"),
      tie: entry("passing", "2026-12-04", "4444444"),
    };
    const theirs = {
      same: entry("passing", "2026-12-03", "3333333"),
      newer: entry("failing", "2026-12-06", "6666666"),
      tie: entry("failing", "2026-12-04", "4040404"),
    };
    const result = driver("scenarios/test-states.json", json(base), json(ours), json(theirs));
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.merged)).toEqual({
      same: entry("passing", "2026-12-03", "3333333"),
      // A later passing run on the other side does not hide a failure.
      newer: entry("failing", "2026-12-06", "6666666"),
      tie: entry("failing", "2026-12-04", "4040404"),
    });
  });

  it("resolves a conflict that holds only result lines, by the same rule", () => {
    const base = scenario("001", ['pkg/a.test.ts › "works"']);
    const ours = scenario(
      "001",
      ['pkg/a.test.ts › "works"'],
      "passing since 2026-12-03 (unit, 3333333)",
    );
    const theirs = scenario(
      "001",
      ['pkg/a.test.ts › "works"'],
      "failing since 2026-12-05 (aws, 5555555): test 1 fails: timeout",
    );
    const result = driver("scenarios/area.md", base, ours, theirs);
    expect(result.status, result.stderr).toBe(0);
    expect(result.merged).toBe(theirs);
  });

  it("leaves the file as it stands, and exits non-zero, when git cannot merge it as text", () => {
    // git merge-file refuses a file with a NUL byte, and exits 255 with no output.
    const base = "a\n\0base\n";
    const ours = "a\n\0ours\n";
    const result = driver("scenarios/area.md", base, ours, "a\n\0theirs\n");
    expect(result.status).not.toBe(0);
    expect(result.merged).toBe(ours);
  });

  it("leaves any other conflict for a person, and exits non-zero", () => {
    const base = scenario("001", ['pkg/a.test.ts › "works"']).replace("acts", "acts once");
    const ours = base.replace("acts once", "acts twice");
    const theirs = base.replace("acts once", "acts thrice");
    const result = driver("scenarios/area.md", base, ours, theirs);
    expect(result.status).toBe(1);
    expect(result.merged).toContain("<<<<<<<");
    expect(result.merged).toContain("acts twice");
    expect(result.merged).toContain("acts thrice");
  });

  it("lets a rebase through conflicting marks, states and run-log rows with no hand merge", () => {
    copyFileSync(join(CHECKOUT, ".gitattributes"), join(root, ".gitattributes"));
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"']));
    writeFileSync(join(root, "scenarios", "test-states.json"), "{}\n");
    initRepo();
    git(
      "config",
      "merge.scenario-marks.driver",
      `node ${SCRIPT} merge-driver %O %A %B %P %S %X %Y`,
    );
    git("checkout", "-q", "-b", "feature");
    marks(
      "unit",
      [vitestReport("unit", [{ file: "pkg/a.test.ts", titles: ["works"], status: "passed" }])],
      "aaaaaaa",
    );
    rmSync(join(root, "unit.json"));
    git("commit", "-q", "-am", "feature run");
    git("checkout", "-q", "main");
    marks(
      "aws",
      [
        vitestReport("aws", [
          { file: "pkg/a.test.ts", titles: ["works"], status: "failed", message: "boom" },
        ]),
      ],
      "bbbbbbb",
    );
    rmSync(join(root, "aws.json"));
    git("commit", "-q", "-am", "main run");
    git("checkout", "-q", "feature");
    const rebase = spawnSync("git", ["rebase", "main"], { cwd: root, encoding: "utf8" });
    expect(rebase.status, rebase.stderr + rebase.stdout).toBe(0);
    // Different states: the failing state wins in both files.
    expect(area()).toContain(
      `# Result: failing since ${today()} (aws, bbbbbbb): test 1 fails: boom`,
    );
    const states = JSON.parse(readFileSync(join(root, "scenarios", "test-states.json"), "utf8"));
    expect(states["pkg/a.test.ts › works"].commit).toBe("bbbbbbb");
    expect(runLog()).toContain("| aaaaaaa | unit |");
    expect(runLog()).toContain("| bbbbbbb | aws |");
  });

  it("resolves a result-only conflict and keeps a step conflict in the same file", () => {
    const two = (r1: string, step: string) =>
      scenario("001", ['pkg/a.test.ts › "works"'], r1) +
      "\n" +
      scenario("002", ['pkg/a.test.ts › "other"']).replace("the member acts", step);
    const base = two("not run yet", "the member acts");
    const ours = two("passing since 2026-12-03 (unit, 3333333)", "the member acts twice");
    const theirs = two(
      "failing since 2026-12-05 (aws, 5555555): test 1 fails: timeout",
      "the member acts thrice",
    );
    const result = driver("scenarios/area.md", base, ours, theirs);
    expect(result.status).toBe(1);
    expect(result.merged).toContain(
      '  # Test: pkg/a.test.ts › "works"\n  # Result: failing since 2026-12-05 (aws, 5555555): test 1 fails: timeout\n',
    );
    expect(result.merged).not.toContain("passing since 2026-12-03");
    expect(result.merged).toMatch(
      /<<<<<<< .*\n {2}When the member acts twice\n=======\n {2}When the member acts thrice\n>>>>>>> /,
    );
  });

  it("keeps a conflict whose hunk mixes a result line with a step change", () => {
    const base = scenario("001", ['pkg/a.test.ts › "works"']);
    const ours = scenario(
      "001",
      ['pkg/a.test.ts › "works"'],
      "passing since 2026-12-03 (unit, 3333333)",
    ).replace("Given a member", "Given a member with a phone");
    const theirs = scenario(
      "001",
      ['pkg/a.test.ts › "works"'],
      "failing since 2026-12-05 (aws, 5555555): test 1 fails: timeout",
    ).replace("Given a member", "Given a member with a laptop");
    const result = driver("scenarios/area.md", base, ours, theirs);
    expect(result.status).toBe(1);
    for (const line of [
      "passing since 2026-12-03",
      "failing since 2026-12-05",
      "with a phone",
      "with a laptop",
      "<<<<<<<",
      ">>>>>>>",
    ])
      expect(result.merged).toContain(line);
  });

  it("keeps a conflict whose sides differ in length, losing neither side's lines", () => {
    const base = scenario("001", ['pkg/a.test.ts › "works"']);
    const ours = scenario(
      "001",
      ['pkg/a.test.ts › "works"'],
      "passing since 2026-12-03 (unit, 3333333)",
    );
    const theirs = scenario(
      "001",
      ['pkg/a.test.ts › "works"'],
      "failing since 2026-12-05 (aws, 5555555): test 1 fails: timeout",
    ).replace("  Given a member\n", "  # Defect: STA-1\n  Given a member\n");
    const result = driver("scenarios/area.md", base, ours, theirs);
    expect(result.status).toBe(1);
    expect(result.merged).toContain("# Defect: STA-1");
    expect(result.merged).toContain("passing since 2026-12-03");
  });

  it("keeps a conflict between result lines at different indents", () => {
    const base = scenario("001", ['pkg/a.test.ts › "works"']);
    const ours = base.replace(
      "  # Result: not run yet",
      "  # Result: passing since 2026-12-03 (unit, 3333333)",
    );
    const theirs = base.replace(
      "  # Result: not run yet",
      "    # Result: passing since 2026-12-01 (unit, 1111111)",
    );
    const result = driver("scenarios/area.md", base, ours, theirs);
    expect(result.status).toBe(1);
    expect(result.merged).toContain("<<<<<<<");
  });

  it("prefers a dated result over not run yet, from either side", () => {
    const base = scenario(
      "001",
      ['pkg/a.test.ts › "works"'],
      "failing since 2026-12-01 (unit, 1111111): test 1 fails",
    );
    const dated = scenario(
      "001",
      ['pkg/a.test.ts › "works"'],
      "passing since 2026-12-03 (unit, 3333333)",
    );
    const undated = scenario("001", ['pkg/a.test.ts › "works"']);
    expect(driver("scenarios/area.md", base, undated, dated).merged).toBe(dated);
    expect(driver("scenarios/area.md", base, dated, undated).merged).toBe(dated);
  });

  it("keeps a test state that one side changed and the other side deleted", () => {
    const base = { a: entry("passing", "2026-12-01", "1111111") };
    const changed = { a: entry("failing", "2026-12-03", "3333333") };
    expect(
      JSON.parse(driver("scenarios/test-states.json", json(base), "{}\n", json(changed)).merged),
    ).toEqual(changed);
    expect(
      JSON.parse(driver("scenarios/test-states.json", json(base), json(changed), "{}\n").merged),
    ).toEqual(changed);
  });

  it("stops a rebase on a mixed conflict, after resolving the result-only conflict", () => {
    copyFileSync(join(CHECKOUT, ".gitattributes"), join(root, ".gitattributes"));
    const two = (r1: string, step: string) =>
      scenario("001", ['pkg/a.test.ts › "works"'], r1) +
      "\n" +
      scenario("002", ['pkg/a.test.ts › "other"']).replace("the member acts", step);
    writeScenarios(two("not run yet", "the member acts"));
    initRepo();
    git(
      "config",
      "merge.scenario-marks.driver",
      `node ${SCRIPT} merge-driver %O %A %B %P %S %X %Y`,
    );
    git("checkout", "-q", "-b", "feature");
    writeScenarios(two("passing since 2026-12-03 (unit, 3333333)", "the member acts twice"));
    git("commit", "-q", "-am", "feature");
    git("checkout", "-q", "main");
    writeScenarios(
      two("failing since 2026-12-05 (aws, 5555555): test 1 fails", "the member acts thrice"),
    );
    git("commit", "-q", "-am", "main");
    git("checkout", "-q", "feature");
    const rebase = spawnSync("git", ["rebase", "main"], { cwd: root, encoding: "utf8" });
    expect(rebase.status).not.toBe(0);
    expect(git("diff", "--name-only", "--diff-filter=U")).toBe("scenarios/area.md");
    const text = area();
    expect(text).toContain("# Result: failing since 2026-12-05 (aws, 5555555): test 1 fails\n");
    expect(text).toContain("When the member acts twice");
    expect(text).toContain("When the member acts thrice");
    expect(text.match(/<<<<<<</g)).toHaveLength(1);
    // The markers name the sides as git's own markers do in a rebase.
    expect(text).toMatch(/^<<<<<<< HEAD$/m);
    expect(text).toMatch(/^>>>>>>> [0-9a-f]+ \(feature\)$/m);
    spawnSync("git", ["rebase", "--abort"], { cwd: root });
  });

  it("labels the sides ours and theirs when git passes no labels", () => {
    const base = scenario("001", ['pkg/a.test.ts › "works"']).replace("acts", "acts once");
    const result = driver(
      "scenarios/area.md",
      base,
      base.replace("acts once", "acts twice"),
      base.replace("acts once", "acts thrice"),
      ["%S", "%X", "%Y"],
    );
    expect(result.status).toBe(1);
    expect(result.merged).toMatch(/^<<<<<<< ours$/m);
    expect(result.merged).toMatch(/^>>>>>>> theirs$/m);
  });

  it("merges a scenario's mark to agree with its merged test states", () => {
    // The scenario cites T1 (unit) and T2 (aws). The feature branch saw T1 fail on 12-03;
    // main saw T2 fail on 12-02 and pass on 12-04.
    copyFileSync(join(CHECKOUT, ".gitattributes"), join(root, ".gitattributes"));
    const tests = ['pkg/a.test.ts › "t1"', 'e2e-aws/src/journey.test.ts › "t2"'];
    const t1 = "pkg/a.test.ts › t1";
    const t2 = "e2e-aws/src/journey.test.ts › t2";
    const statesFile = join(root, "scenarios", "test-states.json");
    const writeStates = (o: object) => writeFileSync(statesFile, json(o));
    writeScenarios(scenario("001", tests, "passing since 2026-12-01 (unit, 1111111)"));
    writeStates({
      [t1]: entry("passing", "2026-12-01", "1111111"),
      [t2]: { ...entry("passing", "2026-12-01", "1111111"), tier: "aws" },
    });
    initRepo();
    git(
      "config",
      "merge.scenario-marks.driver",
      `node ${SCRIPT} merge-driver %O %A %B %P %S %X %Y`,
    );
    git("checkout", "-q", "-b", "feature");
    writeScenarios(
      scenario("001", tests, "failing since 2026-12-03 (unit, 3333333): test 1 fails: boom"),
    );
    writeStates({
      [t1]: { ...entry("failing", "2026-12-03", "3333333"), message: "boom" },
      [t2]: { ...entry("passing", "2026-12-01", "1111111"), tier: "aws" },
    });
    git("commit", "-q", "-am", "feature run");
    git("checkout", "-q", "main");
    writeScenarios(
      scenario("001", tests, "failing since 2026-12-02 (aws, 2222222): test 2 fails: timeout"),
    );
    writeStates({
      [t1]: entry("passing", "2026-12-01", "1111111"),
      [t2]: { ...entry("failing", "2026-12-02", "2222222"), tier: "aws", message: "timeout" },
    });
    git("commit", "-q", "-am", "main run 1");
    writeScenarios(scenario("001", tests, "passing since 2026-12-04 (aws, 4444444)"));
    writeStates({
      [t1]: entry("passing", "2026-12-01", "1111111"),
      [t2]: { ...entry("passing", "2026-12-04", "4444444"), tier: "aws" },
    });
    git("commit", "-q", "-am", "main run 2");
    git("checkout", "-q", "feature");
    const rebase = spawnSync("git", ["rebase", "main"], { cwd: root, encoding: "utf8" });
    expect(rebase.status, rebase.stderr + rebase.stdout).toBe(0);
    const states = JSON.parse(readFileSync(statesFile, "utf8"));
    expect(states[t1].status).toBe("failing");
    expect(states[t2].status).toBe("passing");
    expect(area()).toContain(
      "# Result: failing since 2026-12-03 (unit, 3333333): test 1 fails: boom",
    );
  });

  it("resolves a result-only conflict when git's conflict style shows the base", () => {
    initRepo();
    git("config", "merge.conflictStyle", "zdiff3");
    const tests = ['pkg/a.test.ts › "works"'];
    const base = scenario("001", tests, "failing since 2026-12-01 (unit, 1111111): test 1 fails");
    const ours = scenario("001", tests, "passing since 2026-12-03 (unit, 3333333)");
    const theirs = scenario(
      "001",
      tests,
      "failing since 2026-12-05 (aws, 5555555): test 1 fails: timeout",
    );
    const result = driver("scenarios/area.md", base, ours, theirs);
    expect(result.status, result.stderr).toBe(0);
    expect(result.merged).toBe(theirs);
  });

  it("runs the registered driver from a subfolder of a worktree whose path holds a space", () => {
    // The registered command names the script by a path relative to the worktree's root.
    mkdirSync(join(root, "scripts"));
    copyFileSync(SCRIPT, join(root, "scripts", "scenario-marks.mjs"));
    copyFileSync(join(CHECKOUT, ".gitattributes"), join(root, ".gitattributes"));
    const tests = ['pkg/a.test.ts › "works"'];
    writeScenarios(scenario("001", tests));
    initRepo();
    const install = tool(["install-merge-driver"]);
    expect(install.status, install.stderr).toBe(0);
    const worktree = join(root, "work tree");
    git("worktree", "add", "-q", "-b", "feature", worktree);
    const inWorktree = (...args: string[]) =>
      spawnSync("git", args, { cwd: worktree, encoding: "utf8" });
    writeFileSync(
      join(worktree, "scenarios", "area.md"),
      `# Area\n\n${scenario("001", tests, "failing since 2026-12-05 (aws, 5555555): test 1 fails")}`,
    );
    expect(inWorktree("commit", "-q", "-am", "feature's run").status).toBe(0);
    writeScenarios(scenario("001", tests, "passing since 2026-12-03 (unit, 3333333)"));
    git("commit", "-q", "-am", "main run");
    const rebase = spawnSync("git", ["rebase", "main"], {
      cwd: join(worktree, "scenarios"),
      encoding: "utf8",
    });
    expect(rebase.status, rebase.stderr + rebase.stdout).toBe(0);
    // The failing mark comes from the replayed commit, so the driver wrote the merge.
    expect(readFileSync(join(worktree, "scenarios", "area.md"), "utf8")).toContain(
      "# Result: failing since 2026-12-05 (aws, 5555555): test 1 fails\n",
    );
  });

  it("falls back to git's text merge, with both sides in conflict markers, when the driver is not registered", () => {
    copyFileSync(join(CHECKOUT, ".gitattributes"), join(root, ".gitattributes"));
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"']));
    initRepo();
    git("checkout", "-q", "-b", "feature");
    writeScenarios(
      scenario("001", ['pkg/a.test.ts › "works"'], "passing since 2026-12-03 (unit, 3333333)"),
    );
    git("commit", "-q", "-am", "feature");
    git("checkout", "-q", "main");
    writeScenarios(
      scenario("001", ['pkg/a.test.ts › "works"'], "failing since 2026-12-05 (aws, 5555555): x"),
    );
    git("commit", "-q", "-am", "main");
    git("checkout", "-q", "feature");
    const rebase = spawnSync("git", ["rebase", "main"], { cwd: root, encoding: "utf8" });
    expect(rebase.status).not.toBe(0);
    const text = area();
    expect(text).toContain("<<<<<<<");
    expect(text).toContain("passing since 2026-12-03");
    expect(text).toContain("failing since 2026-12-05");
    spawnSync("git", ["rebase", "--abort"], { cwd: root });
  });
});

describe("scenario-marks after a rebase", () => {
  /** Run git in the test's root, as a fixed author, and return its trimmed output. */
  function git(...args: string[]): string {
    const result = spawnSync("git", args, {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
      },
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
  }

  const STATES = () => join(root, "scenarios", "test-states.json");
  const readStates = () =>
    JSON.parse(readFileSync(STATES(), "utf8")) as Record<string, Record<string, string>>;

  type State = { status: string; tier: string; commit: string; date: string };
  const state = (tier: string, commit: string): State => ({
    status: "passing",
    tier,
    commit,
    date: "2026-01-02",
  });

  /**
   * A repository with a commit `dropped` that `main` does not hold, as a rebase or a rebase
   * merge leaves behind. `branch()` commits main's side and checks out a branch off it.
   */
  function history() {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "start");
    const base = git("rev-parse", "--short", "HEAD");
    git("checkout", "-q", "-b", "old");
    git("commit", "-q", "--allow-empty", "-m", "before the rebase");
    const dropped = git("rev-parse", "--short", "HEAD");
    git("checkout", "-q", "main");
    return {
      base,
      dropped,
      /** Commit main's area file and stored states, branch off it, and return the head. */
      branch(main: { body: string; states?: Record<string, State> }): string {
        writeScenarios(main.body);
        writeFileSync(STATES(), JSON.stringify(main.states ?? {}));
        git("add", "-A");
        git("commit", "-q", "-m", "main's marks");
        git("checkout", "-q", "-b", "feature");
        git("commit", "-q", "--allow-empty", "-m", "the branch after its rebase");
        return git("rev-parse", "--short", "HEAD");
      },
    };
  }

  const passed = (...names: string[]) =>
    vitestReport(
      "unit",
      names.map((n) => ({ file: "pkg/a.test.ts", titles: [n], status: "passed" as const })),
    );

  it("rewrites the branch's own mark and state whose commit its rebase dropped", () => {
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/a.test.ts › "works"']) });
    // The branch's run before its rebase wrote these.
    writeScenarios(
      scenario(
        "001",
        ['pkg/a.test.ts › "works"'],
        `passing since 2026-01-02 (unit, ${repo.dropped})`,
      ),
    );
    writeFileSync(
      STATES(),
      JSON.stringify({ "pkg/a.test.ts › works": state("unit", repo.dropped) }),
    );
    marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: passing since ${today()} (unit, ${head})`);
    expect(readStates()["pkg/a.test.ts › works"]).toMatchObject({ commit: head, date: today() });
  });

  it("leaves a mark and a state inherited from main alone, though they name a rebase-merged commit", () => {
    // A rebase merge gave main a copy of `dropped`; main's marks still name the original.
    const repo = history();
    const mark = `passing since 2026-01-02 (unit, ${repo.dropped})`;
    const head = repo.branch({
      body: scenario("001", ['pkg/a.test.ts › "works"'], mark),
      states: { "pkg/a.test.ts › works": state("unit", repo.dropped) },
    });
    const out = marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: ${mark}`);
    expect(readStates()["pkg/a.test.ts › works"]).toMatchObject({ commit: repo.dropped });
    expect(out).toContain("0 marks changed");
  });

  it.each([
    ["origin/main", "refs/remotes/origin/main", "refs/heads/main"],
    ["the local main", "refs/heads/main", "refs/remotes/origin/main"],
  ])(
    "leaves an inherited mark alone when %s lags the main the branch sits on",
    (_name, lagging, current) => {
      // One main ref was last updated before main gained the mark, so its merge base
      // predates the mark, and only the other ref's merge base shows the mark as inherited.
      const repo = history();
      const mark = `passing since 2026-01-02 (unit, ${repo.dropped})`;
      const head = repo.branch({
        body: scenario("001", ['pkg/a.test.ts › "works"'], mark),
        states: { "pkg/a.test.ts › works": state("unit", repo.dropped) },
      });
      git("update-ref", current, `${head}~1`);
      git("update-ref", lagging, repo.base);
      const out = marks("unit", [passed("works")], head);
      expect(area()).toContain(`# Result: ${mark}`);
      expect(readStates()["pkg/a.test.ts › works"]).toMatchObject({ commit: repo.dropped });
      expect(out).toContain("0 marks changed");
    },
  );

  it("rewrites the branch's own mark when a remote's main shares no history with the branch", () => {
    // A remote of another project, or of a fork that restarted its history.
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/a.test.ts › "works"']) });
    git(
      "update-ref",
      "refs/remotes/other/main",
      git("commit-tree", "-m", "another project", `${repo.base}^{tree}`),
    );
    writeScenarios(
      scenario(
        "001",
        ['pkg/a.test.ts › "works"'],
        `passing since 2026-01-02 (unit, ${repo.dropped})`,
      ),
    );
    marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: passing since ${today()} (unit, ${head})`);
  });

  it("rewrites no mark when the main refs' merge bases diverge", () => {
    // The branch merged two lines, and the local main and origin/main each name one of
    // them, so neither merge base descends from the other.
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/a.test.ts › "works"']) });
    const tree = `${head}^{tree}`;
    const left = git("commit-tree", "-p", head, "-m", "left", tree);
    const right = git("commit-tree", "-p", head, "-m", "right", tree);
    const merge = git("commit-tree", "-p", left, "-p", right, "-m", "merge", tree);
    const tip = git("commit-tree", "-p", merge, "-m", "the branch", tree);
    git("update-ref", "refs/heads/main", left);
    git("update-ref", "refs/remotes/origin/main", right);
    const mark = `passing since 2026-01-02 (unit, ${repo.dropped})`;
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"'], mark));
    const out = marks("unit", [passed("works")], tip);
    expect(area()).toContain(`# Result: ${mark}`);
    expect(out).toContain("0 marks changed");
  });

  it("rewrites the branch's own mark when a main ref names no commit", () => {
    // A remote's main that points at a tree, as a hand-made or damaged ref might.
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/a.test.ts › "works"']) });
    git("update-ref", "refs/remotes/odd/main", git("rev-parse", `${head}^{tree}`));
    writeScenarios(
      scenario(
        "001",
        ['pkg/a.test.ts › "works"'],
        `passing since 2026-01-02 (unit, ${repo.dropped})`,
      ),
    );
    marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: passing since ${today()} (unit, ${head})`);
  });

  it("rewrites no mark when a main ref has two merge bases with the branch", () => {
    // A criss-cross: main and the branch each merged the same two lines, in opposite order.
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/a.test.ts › "works"']) });
    const tree = `${head}^{tree}`;
    const x = git("commit-tree", "-p", head, "-m", "x", tree);
    const y = git("commit-tree", "-p", head, "-m", "y", tree);
    git("update-ref", "refs/heads/main", git("commit-tree", "-p", x, "-p", y, "-m", "xy", tree));
    const yx = git("commit-tree", "-p", y, "-p", x, "-m", "yx", tree);
    const tip = git("commit-tree", "-p", yx, "-m", "the branch", tree);
    const mark = `passing since 2026-01-02 (unit, ${repo.dropped})`;
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"'], mark));
    const out = marks("unit", [passed("works")], tip);
    expect(area()).toContain(`# Result: ${mark}`);
    expect(out).toContain("0 marks changed");
  });

  it("rewrites no mark when no main ref exists", () => {
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/a.test.ts › "works"']) });
    git("branch", "-q", "-D", "main");
    const mark = `passing since 2026-01-02 (unit, ${repo.dropped})`;
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"'], mark));
    const out = marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: ${mark}`);
    expect(out).toContain("0 marks changed");
  });

  it("rewrites no mark in a shallow clone that stops short of the merge base", () => {
    // A depth-1 clone holds each branch's tip only, so the branch and main share no commit.
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/a.test.ts › "works"']) });
    const origin = root;
    git("clone", "-q", "--depth", "1", "--no-single-branch", `file://${origin}`, "clone");
    root = join(origin, "clone");
    try {
      const mark = `passing since 2026-01-02 (unit, ${repo.dropped})`;
      writeScenarios(scenario("001", ['pkg/a.test.ts › "works"'], mark));
      const out = marks("unit", [passed("works")], head);
      expect(area()).toContain(`# Result: ${mark}`);
      expect(out).toContain("0 marks changed");
    } finally {
      root = origin;
    }
  });

  it("never rewrites a tier-3 mark in a unit run, whatever its commit", () => {
    const tests = ['pkg/a.test.ts › "works"', 'pkg/journey.test.ts › "deploys"'];
    const repo = history();
    const head = repo.branch({ body: scenario("001", tests) });
    const mark = `passing since 2026-01-02 (aws, ${repo.dropped})`;
    writeScenarios(scenario("001", tests, mark));
    writeFileSync(
      STATES(),
      JSON.stringify({
        "pkg/a.test.ts › works": state("aws", repo.dropped),
        "pkg/journey.test.ts › deploys": state("aws", repo.dropped),
      }),
    );
    marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: ${mark}`);
    expect(readStates()["pkg/journey.test.ts › deploys"]).toMatchObject({ commit: repo.dropped });
  });

  it("keeps the branch's own mark and state whose commit is an ancestor of the run's commit", () => {
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/a.test.ts › "works"']) });
    const mark = `passing since 2026-01-02 (unit, ${repo.base})`;
    writeScenarios(scenario("001", ['pkg/a.test.ts › "works"'], mark));
    writeFileSync(STATES(), JSON.stringify({ "pkg/a.test.ts › works": state("unit", repo.base) }));
    marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: ${mark}`);
    expect(readStates()["pkg/a.test.ts › works"]).toMatchObject({
      commit: repo.base,
      date: "2026-01-02",
    });
  });

  it("reports no change when the branch's own failing mark, rebuilt from an inherited state, repeats itself", () => {
    // Main's scenario cited only "fails"; the branch put "works" first, so its earlier run
    // turned main's mark into "test 2 fails", from main's stored state, which it keeps.
    const tests = ['pkg/a.test.ts › "works"', 'pkg/a.test.ts › "fails"'];
    const repo = history();
    const failing = (n: number) =>
      `failing since 2026-01-02 (unit, ${repo.dropped}): test ${n} fails: boom`;
    const head = repo.branch({
      body: scenario("001", ['pkg/a.test.ts › "fails"'], failing(1)),
      states: {
        "pkg/a.test.ts › fails": {
          ...state("unit", repo.dropped),
          status: "failing",
          message: "boom",
        } as State,
      },
    });
    writeScenarios(scenario("001", tests, failing(2)));
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["works"], status: "passed" },
      { file: "pkg/a.test.ts", titles: ["fails"], status: "failed", message: "boom" },
    ]);
    const out = marks("unit", [report], head);
    expect(area()).toContain(`# Result: ${failing(2)}`);
    expect(out).toContain("0 marks changed");
  });

  it("reports no change for a failing mark that only another tier's run can correct", () => {
    // Test 2's failure comes from an aws run on a commit the rebase dropped; this unit run
    // covers only test 1, so the rebuilt mark names the same failure, word for word.
    const tests = ['pkg/a.test.ts › "works"', 'pkg/journey.test.ts › "deploys"'];
    const repo = history();
    const head = repo.branch({ body: scenario("001", tests) });
    const failing = `failing since 2026-01-02 (aws, ${repo.dropped}): test 2 fails: boom`;
    writeScenarios(scenario("001", tests, failing));
    writeFileSync(
      STATES(),
      JSON.stringify({
        "pkg/journey.test.ts › deploys": {
          ...state("aws", repo.dropped),
          status: "failing",
          message: "boom",
        },
      }),
    );
    const out = marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: ${failing}`);
    expect(out).toContain("0 marks changed");
  });

  it("keeps a mark that this run does not cover, whatever its commit", () => {
    const repo = history();
    const head = repo.branch({ body: scenario("001", ['pkg/b.test.ts › "other"']) });
    const mark = `passing since 2026-01-02 (unit, ${repo.dropped})`;
    writeScenarios(scenario("001", ['pkg/b.test.ts › "other"'], mark));
    // The stored state alone would make the scenario passing; only a run of its test counts.
    writeFileSync(
      STATES(),
      JSON.stringify({ "pkg/b.test.ts › other": state("unit", repo.dropped) }),
    );
    marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: ${mark}`);
  });

  // The replace rule needs every cited test reported, so each such test holds a passing or
  // failing state, and the scenario's state cannot be `not run yet`. The two tests below
  // cover the scenarios that the `not run yet` rule governs: the replace rule leaves them
  // to it, whatever the mark's commit.
  it("keeps the branch's own passing mark whose commit its rebase dropped while a cited test has no state", () => {
    const tests = ['pkg/a.test.ts › "works"', 'pkg/b.test.ts › "other"'];
    const repo = history();
    const head = repo.branch({ body: scenario("001", tests) });
    const mark = `passing since 2026-01-02 (unit, ${repo.dropped})`;
    writeScenarios(scenario("001", tests, mark));
    writeFileSync(
      STATES(),
      JSON.stringify({ "pkg/a.test.ts › works": state("unit", repo.dropped) }),
    );
    const out = marks("unit", [passed("works")], head);
    expect(area()).toContain(`# Result: ${mark}`);
    expect(out).toContain("0 marks changed");
    const states = readStates();
    expect(states["pkg/a.test.ts › works"]).toMatchObject({ status: "passing", commit: head });
    expect(states["pkg/b.test.ts › other"]).toBeUndefined();
  });

  it("clears the branch's own failing mark whose commit its rebase dropped once its failing test passes, while a cited test has no state", () => {
    const tests = ['pkg/a.test.ts › "works"', 'pkg/b.test.ts › "other"'];
    const repo = history();
    const head = repo.branch({ body: scenario("001", tests) });
    writeScenarios(
      scenario(
        "001",
        tests,
        `failing since 2026-01-02 (unit, ${repo.dropped}): test 1 fails: boom`,
      ),
    );
    writeFileSync(
      STATES(),
      JSON.stringify({
        "pkg/a.test.ts › works": { ...state("unit", repo.dropped), status: "failing" },
      }),
    );
    const out = marks("unit", [passed("works")], head);
    expect(area()).toContain("# Result: not run yet");
    expect(out).toContain("1 marks changed");
    const states = readStates();
    expect(states["pkg/a.test.ts › works"]).toMatchObject({ status: "passing", commit: head });
    expect(states["pkg/b.test.ts › other"]).toBeUndefined();
  });
});

// ---------- expected failures ----------

// A scenario whose tests cite a defect, with its lines in the standard's order.
function scenarioWithDefect(id: string, tests: string[], result: string, defect?: string): string {
  return scenario(id, tests, result).replace(
    `  # Result: ${result}\n`,
    `  # Result: ${result}\n${defect ? `  # Defect: ${defect}. The member sees nothing.\n` : ""}`,
  );
}

describe("scenario-marks expected failures", () => {
  const STATES = () => join(root, "scenarios", "test-states.json");
  const readStates = () => JSON.parse(readFileSync(STATES(), "utf8"));
  const source = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };

  it("marks a Vitest it.fails test that fails as expected, naming the scenario's defect, wherever the test is defined", () => {
    root = realpathSync(root);
    writeFileSync(join(root, "pnpm-workspace.yaml"), 'packages:\n  - "pkg"\n');
    source("pkg/package.json", JSON.stringify({ name: "pkg", scripts: { test: "vitest run" } }));
    initRepo();
    writeScenarios(
      [
        scenarioWithDefect(
          "001",
          ['pkg/a.test.ts › "known > shows the outcome"'],
          "not run yet",
          "STA-7",
        ),
        scenario("002", ['pkg/a.test.ts › "fixed > shows the outcome"']),
        scenarioWithDefect(
          "003",
          ['pkg/a.test.ts › "repaired > shows the outcome"'],
          "not run yet",
          "STA-8",
        ),
        scenarioWithDefect(
          "004",
          ['pkg/a.test.ts › "journey > leaves probe uninstalled"'],
          "not run yet",
          "STA-9",
        ),
      ].join("\n"),
    );
    // Two tests share a title, and only one of them carries the marker.
    source("pkg/vitest.config.mjs", "export default {};\n");
    // As e2e-aws/src/journey.ts of starkeep-core does: another file than the test file
    // defines the test, and picks the marker by a condition.
    source(
      "pkg/journey.ts",
      `import { expect, it } from "vitest";

export function defineJourney(app: string, skip: boolean) {
  (skip ? it.skip : it.fails)(\`leaves ${"$"}{app} uninstalled\`, () => {
    expect(1).toBe(2);
  });
}
`,
    );
    source(
      "pkg/a.test.ts",
      `import { describe, expect, it } from "vitest";
import { defineJourney } from "./journey.js";

describe("journey", () => defineJourney("probe", false));
describe("known", () => {
  // STA-7
  it.fails("shows the outcome", () => {
    expect(1).toBe(2);
  });
});
describe("fixed", () => {
  it("shows the outcome", () => {
    expect(1).toBe(1);
  });
});
describe("repaired", () => {
  // STA-8
  it.fails("shows the outcome", () => {
    expect(1).toBe(1);
  });
});
`,
    );
    const result = tool(["unit"], liveEnv(join(root, "pkg")));
    expect(result.status, result.stderr).toBe(0);
    const head = git("rev-parse", "--short", "HEAD");
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, ${head}): fails as expected, STA-7`,
    );
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, ${head}): fails as expected, STA-9`,
    );
    expect(area()).toContain(`# Result: passing since ${today()} (unit, ${head})`);
    // An expected failure that passes fails the run, so the fixed defect shows.
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, ${head}): test 1 fails: Error: Expect test to fail`,
    );
    expect(readStates()["pkg/a.test.ts › known > shows the outcome"]).toMatchObject({
      status: "failing",
      expected: true,
    });
    expect(readStates()["pkg/a.test.ts › fixed > shows the outcome"].expected).toBeUndefined();
  });

  it("marks a Playwright test.fail() test that fails as expected, and fails one that passes", () => {
    root = realpathSync(root);
    writeFileSync(join(root, "pnpm-workspace.yaml"), 'packages:\n  - "e2e"\n');
    source(
      "e2e/package.json",
      JSON.stringify({
        name: "photos-web",
        scripts: { "test:e2e": "playwright test -c playwright.config.mjs" },
      }),
    );
    initRepo();
    writeScenarios(
      [
        scenarioWithDefect(
          "001",
          ['e2e/tests/a.spec.mjs › "flow › shows the outcome"'],
          "not run yet",
          "STA-7",
        ),
        scenarioWithDefect(
          "002",
          ['e2e/tests/a.spec.mjs › "flow › keeps the outcome"'],
          "not run yet",
          "STA-8",
        ),
      ].join("\n"),
    );
    const dir = join(root, "e2e");
    source(
      "e2e/playwright.config.mjs",
      `export default {
  testDir: "./tests",
  reporter: [["list"], ...(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ? [["json"]] : [])],
};
`,
    );
    source(
      "e2e/tests/a.spec.mjs",
      `import { expect, test } from ${JSON.stringify(join(PLAYWRIGHT, "index.mjs"))};
test.describe("flow", () => {
  test("shows the outcome", () => {
    test.fail(); // STA-7
    expect(1).toBe(2);
  });
  test("keeps the outcome", () => {
    test.fail(); // STA-8
    expect(1).toBe(1);
  });
});
`,
    );
    const result = tool(["e2e"], liveEnv(dir));
    expect(result.status, result.stderr).toBe(0);
    const head = git("rev-parse", "--short", "HEAD");
    expect(area()).toContain(
      `# Result: failing since ${today()} (e2e, ${head}): fails as expected, STA-7`,
    );
    expect(area()).toContain(
      `# Result: failing since ${today()} (e2e, ${head}): test 1 fails: Expected to fail, but passed.`,
    );
  });

  it("turns an expected failure that now passes into a plain failing mark from the run that showed it", () => {
    writeScenarios(
      scenarioWithDefect(
        "001",
        ['pkg/a.test.ts › "shows the outcome"'],
        "failing since 2026-01-02 (unit, 1111111): fails as expected, STA-7",
        "STA-7",
      ),
    );
    writeFileSync(
      STATES(),
      JSON.stringify({
        "pkg/a.test.ts › shows the outcome": {
          status: "failing",
          expected: true,
          tier: "unit",
          commit: "1111111",
          date: "2026-01-02",
        },
      }),
    );
    source("pkg/a.test.ts", 'it.fails("shows the outcome", () => {});\n');
    const report = vitestReport("unit", [
      {
        file: "pkg/a.test.ts",
        titles: ["shows the outcome"],
        status: "failed",
        message: "Error: Expect test to fail\n    at runTest",
      },
    ]);
    marks("unit", [report], "abc1234");
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, abc1234): test 1 fails: Error: Expect test to fail`,
    );
    expect(readStates()["pkg/a.test.ts › shows the outcome"].expected).toBeUndefined();
  });

  it("keeps an expected failure's date while the test still fails as expected", () => {
    writeScenarios(
      scenarioWithDefect(
        "001",
        ['pkg/a.test.ts › "shows the outcome"'],
        "failing since 2026-01-02 (unit, 1111111): fails as expected, STA-7",
        "STA-7",
      ),
    );
    writeFileSync(
      STATES(),
      JSON.stringify({
        "pkg/a.test.ts › shows the outcome": {
          status: "failing",
          expected: true,
          tier: "unit",
          commit: "1111111",
          date: "2026-01-02",
        },
      }),
    );
    source("pkg/a.test.ts", 'it.fails("shows the outcome", () => {});\n');
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["shows the outcome"], status: "passed" },
    ]);
    const out = marks("unit", [report], "abc1234");
    expect(out).toContain("0 marks changed");
    expect(area()).toContain(
      "# Result: failing since 2026-01-02 (unit, 1111111): fails as expected, STA-7",
    );
  });

  it("finds the marker by the test's title in a saved Vitest report without locations", () => {
    writeScenarios(
      [
        scenarioWithDefect(
          "001",
          ['pkg/a.test.ts › "group > shows the outcome"'],
          "not run yet",
          "STA-7",
        ),
        scenario("002", ['pkg/a.test.ts › "group > keeps the outcome"']),
      ].join("\n"),
    );
    source(
      "pkg/a.test.ts",
      `describe("group", () => {
  it.fails(
    'shows the outcome',
    () => {},
  );
  it("keeps the outcome", () => {});
});
`,
    );
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["group", "shows the outcome"], status: "passed" },
      { file: "pkg/a.test.ts", titles: ["group", "keeps the outcome"], status: "passed" },
    ]);
    marks("unit", [report], "abc1234");
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, abc1234): fails as expected, STA-7`,
    );
    expect(area()).toContain(`# Result: passing since ${today()} (unit, abc1234)`);
  });

  it("refuses a saved report whose test moved in the file since the run, rather than marking the expected failure passing", () => {
    writeScenarios(
      scenarioWithDefect("001", ['pkg/a.test.ts › "shows the outcome"'], "not run yet", "STA-7"),
    );
    // The run saw `it.fails` on line 1; a comment now stands there.
    source("pkg/a.test.ts", '// STA-7\nit.fails("shows the outcome", () => {});\n');
    const report = vitestReport("unit", [
      {
        file: "pkg/a.test.ts",
        titles: ["shows the outcome"],
        status: "passed",
        location: { line: 1, column: 4 },
      },
    ]);
    const before = area();
    const result = tool([
      "unit",
      "--commit",
      "abc1234",
      "--command",
      "vitest run",
      "--reports",
      report,
    ]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("pkg/a.test.ts changed since the run");
    expect(area()).toBe(before);
  });

  // A Playwright report of one test of e2e/a.spec.ts, with its status in one project.
  const playwrightReport = (name: string, expectedStatus: string, status: string) => {
    const path = join(root, `${name}.json`);
    const file = "e2e/a.spec.ts";
    const specs = [{ title: "shows the outcome", file, tests: [{ expectedStatus, status }] }];
    writeFileSync(
      path,
      JSON.stringify({ config: { rootDir: root }, suites: [{ title: file, file, specs }] }),
    );
    return path;
  };

  it.each(["first", "last"])(
    "keeps an expected failure that another report of the same test passes, with the expected failure %s",
    (place) => {
      writeScenarios(
        scenarioWithDefect("001", ['e2e/a.spec.ts › "shows the outcome"'], "not run yet", "STA-7"),
      );
      const reports = [
        playwrightReport("marked", "failed", "expected"),
        playwrightReport("plain", "passed", "expected"),
      ];
      marks("e2e", place === "first" ? reports : reports.reverse(), "abc1234");
      expect(area()).toContain(
        `# Result: failing since ${today()} (e2e, abc1234): fails as expected, STA-7`,
      );
    },
  );

  it("marks a Playwright expected failure that passed on one attempt as failing, not passing", () => {
    writeScenarios(
      scenarioWithDefect("001", ['e2e/a.spec.ts › "shows the outcome"'], "not run yet", "STA-7"),
    );
    marks("e2e", [playwrightReport("e2e", "failed", "flaky")], "abc1234");
    expect(area()).toContain(
      `# Result: failing since ${today()} (e2e, abc1234): fails as expected, STA-7`,
    );
  });

  it("names a failure that no marker expects over an expected failure", () => {
    writeScenarios(
      scenarioWithDefect(
        "001",
        ['pkg/a.test.ts › "shows the outcome"', 'pkg/a.test.ts › "keeps the outcome"'],
        "not run yet",
        "STA-7",
      ),
    );
    source(
      "pkg/a.test.ts",
      'it.fails("shows the outcome", () => {});\nit("keeps the outcome", () => {});\n',
    );
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["shows the outcome"], status: "passed" },
      { file: "pkg/a.test.ts", titles: ["keeps the outcome"], status: "failed", message: "boom" },
    ]);
    marks("unit", [report], "abc1234");
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, abc1234): test 2 fails: boom`,
    );
  });

  it("says when an expected failure's scenario names no defect, and names the defect once a line does", () => {
    writeScenarios(scenario("001", ['pkg/a.test.ts › "shows the outcome"']));
    source("pkg/a.test.ts", 'it.fails("shows the outcome", () => {});\n');
    const report = vitestReport("unit", [
      { file: "pkg/a.test.ts", titles: ["shows the outcome"], status: "passed" },
    ]);
    marks("unit", [report], "abc1234");
    const first = `failing since ${today()} (unit, abc1234)`;
    expect(area()).toContain(
      `# Result: ${first}: test 1 fails as expected, and the scenario names no defect`,
    );
    writeScenarios(
      scenarioWithDefect(
        "001",
        ['pkg/a.test.ts › "shows the outcome"'],
        `${first}: test 1 fails as expected, and the scenario names no defect`,
        "STA-7",
      ),
    );
    marks("unit", [report], "def5678");
    expect(area()).toContain(`# Result: ${first}: fails as expected, STA-7`);
  });
  it("marks a Jest it.failing test that fails as expected, reads the marker at the test's location, and fails one that passes", () => {
    root = realpathSync(root);
    writeFileSync(join(root, "pnpm-workspace.yaml"), 'packages:\n  - "photos-mobile"\n');
    source(
      "photos-mobile/package.json",
      JSON.stringify({ name: "@starkeep/photos-mobile", scripts: { test: "jest" } }),
    );
    initRepo();
    writeScenarios(
      [
        scenarioWithDefect(
          "001",
          ['photos-mobile/__ui_tests__/a.test.js › "known › shows the outcome"'],
          "not run yet",
          "STA-7",
        ),
        scenario("002", ['photos-mobile/__ui_tests__/a.test.js › "fixed › shows the outcome"']),
        scenarioWithDefect(
          "003",
          ['photos-mobile/__ui_tests__/a.test.js › "repaired › shows the outcome"'],
          "not run yet",
          "STA-8",
        ),
      ].join("\n"),
    );
    source(
      "photos-mobile/jest.config.js",
      'module.exports = { testEnvironment: "node", transform: {} };\n',
    );
    // Two tests share a title, and only the location tells which one carries the marker.
    source(
      "photos-mobile/__ui_tests__/a.test.js",
      `describe("known", () => {
  // STA-7
  it.failing("shows the outcome", () => {
    expect(1).toBe(2);
  });
});
describe("fixed", () => {
  it("shows the outcome", () => {
    expect(1).toBe(1);
  });
});
describe("repaired", () => {
  // STA-8
  test.failing("shows the outcome", () => {
    expect(1).toBe(1);
  });
});
`,
    );
    const result = tool(["unit"], liveEnv(join(root, "photos-mobile")));
    expect(result.status, result.stderr).toBe(0);
    expect(calls()[0].args).toContain("--testLocationInResults");
    const head = git("rev-parse", "--short", "HEAD");
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, ${head}): fails as expected, STA-7`,
    );
    expect(area()).toContain(`# Result: passing since ${today()} (unit, ${head})`);
    // An expected failure that passes fails the run, so the fixed defect shows.
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, ${head}): test 1 fails: Error: Failing test passed even though it was supposed to fail.`,
    );
    expect(
      readStates()["photos-mobile/__ui_tests__/a.test.js › known › shows the outcome"],
    ).toMatchObject({ status: "failing", expected: true });
  });

  it("finds Jest's marker by the test's title in a saved report without locations", () => {
    writeScenarios(
      [
        scenarioWithDefect(
          "001",
          ['pkg/a.test.tsx › "group › shows the outcome"'],
          "not run yet",
          "STA-7",
        ),
        scenario("002", ['pkg/a.test.tsx › "group › keeps the outcome"']),
      ].join("\n"),
    );
    source(
      "pkg/a.test.tsx",
      'describe("group", () => {\n  it.failing("shows the outcome", () => {});\n  it("keeps the outcome", () => {});\n});\n',
    );
    const report = join(root, "jest.json");
    writeFileSync(
      report,
      JSON.stringify({
        wasInterrupted: false,
        testResults: [
          {
            name: join(root, "pkg/a.test.tsx"),
            assertionResults: ["shows the outcome", "keeps the outcome"].map((title) => ({
              ancestorTitles: ["group"],
              title,
              status: "passed",
              failureMessages: [],
            })),
          },
        ],
      }),
    );
    marks("unit", [report], "abc1234");
    expect(area()).toContain(
      `# Result: failing since ${today()} (unit, abc1234): fails as expected, STA-7`,
    );
    expect(area()).toContain(`# Result: passing since ${today()} (unit, abc1234)`);
  });
});
