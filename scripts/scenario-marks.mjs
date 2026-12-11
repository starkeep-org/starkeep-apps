#!/usr/bin/env node
// Copied from starkeep-core commit 81e84aa6, scripts/scenario-marks.mjs, and extended for this repository's tiers, Jest and JUnit. Keep the shared parts in step with core.
// Writes the scenarios' result marks from test reports, by section "Result marks" of
// scenarios/README.md, and logs every run in scenarios/run-log.md.
//
//   scenario-marks <tier> [--filter <package>]... [--workers <n>] [-- <runner args>]
//       run the tier, then write marks
//   scenario-marks <tier> --reports <path>... [--command "<command>"] [--commit <sha>]
//       write marks from saved reports
//   scenario-marks <tier> --inconclusive "<reason>" [--reports <path>...] [--command "<command>"] [--commit <sha>]
//       log a run and change no mark
//   scenario-marks merge-driver <base> <ours> <theirs> <path> [<labels: base ours theirs>]
//       git's merge driver for test-states.json and the scenarios' result lines
//   scenario-marks install-merge-driver
//       register the merge driver in this clone's git config
//
// Options:
//   --filter <package>   run only this package's tests; repeatable
//   --workers <n>        the worker limit of Vitest, Jest and Playwright; Vitest's
//                        defaults to VITEST_MAX_WORKERS
//   -- <runner args>     passed to the test runners, such as -t "<pattern>" or test files
//   --command "<cmd>"    the command that wrote --reports, or that an --inconclusive row ran
//   --commit <sha>       the commit that wrote --reports, or that an --inconclusive row ran
//   --dry-run            print the changes and write nothing
//   --root <dir>         the repository root; defaults to this checkout
//
// Each run writes a record, .scenario-reports/<tier>.run.json, with the commit and the
// command at the run's start. --reports of that run's own reports, and --inconclusive with
// neither reports nor --command, take the commit and the command from the record, so the
// row names the run that happened even after HEAD moved. Other saved reports need
// --command, and an inconclusive hand run with no reports needs --command and --commit.
//
// The tool keeps the latest state of every cited test in scenarios/test-states.json, so a
// scenario whose tests span tiers gets one mark from all of them. It lists every
// "# Test:" line whose file ran but whose test did not, which catches a renamed test or a
// mistyped name.
//
// A test that runs as an expected failure, such as Vitest's `it.fails` or Playwright's
// `test.fail()`, and fails gets the mark "fails as expected, <defect>", with the defect from
// the scenario's first "# Defect:" line. Vitest reports such a test as passed with no flag,
// so the tool adds vitest-marker-reporter.mjs to its runs, which writes the marker into the
// report. For a Jest report, and for a report of a hand run, the tool reads the marker from
// the test file's source, at the reported location or else by the test's title. An expected
// failure that passes fails the run, and gets a plain failing mark, so a fixed defect shows.
//
// Each tier runs one package script in every package that has it, or in the packages the
// tier names, one "&&" part at a time: Vitest, Jest and Playwright parts with a JSON report,
// and Gradle parts, after a "cd", with JUnit XML. Jest's `it.failing` is read as Vitest's
// `it.fails` is. JUnit has no marker, so a JVM test wraps its failing assertions in the
// `expectFailure { ... }` helper of photos-mobile/android-test-support/, which prints a
// line that the tool reads from the report.

import { execSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
  appendFileSync,
  realpathSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// --root points the tool at another checkout, such as a test's temporary folder.
const rootFlag = process.argv.indexOf("--root");
const ROOT =
  rootFlag > 0
    ? resolve(process.argv[rootFlag + 1])
    : resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCENARIOS = join(ROOT, "scenarios");
const STATES = join(SCENARIOS, "test-states.json");
const RUN_LOG = join(SCENARIOS, "run-log.md");
const REPORT_DIR = ".scenario-reports";
// %S, %X and %Y are git's conflict-marker labels for the base, the current side and the
// other side.
const DRIVER = "node scripts/scenario-marks.mjs merge-driver %O %A %B %P %S %X %Y";

// Each tier runs one package script, in every workspace package that has the script or in
// the packages the tier names, by section "Test tiers" of scenarios/README.md. `cloud` tiers
// name their stack in the logged command.
const TIERS = {
  // `pnpm test` also runs `pnpm check:links`, a check that reports no test.
  unit: { script: "test" },
  integration: { script: "test:integration" },
  e2e: { script: "test:e2e", packages: ["photos-web"] },
  aws: { script: "test:aws", packages: ["photos-web"], cloud: true },
  // The Android modules' JVM tests, in the folder that `expo prebuild` writes.
  android: { script: "test:android", packages: ["@starkeep/photos-mobile"] },
};

// ---------- commands ----------

function shellQuote(word) {
  return /^[A-Za-z0-9_\-./=:@%+,]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}
const shellJoin = (words) => words.map(shellQuote).join(" ");

function readDotenv(path) {
  const values = {};
  if (!existsSync(path)) return values;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    const quoted = m[2].match(/^(['"])(.*?)\1/);
    // As dotenv reads it: a quoted value ends at its closing quote, and an unquoted value
    // at a comment.
    values[m[1]] = quoted ? quoted[2] : m[2].replace(/\s*#.*$/, "");
  }
  return values;
}

// The stack a cloud tier runs against, as the harness resolves it: an exported variable
// wins over .env.local, which wins over .env. The harness reads the files in
// STARKEEP_ENV_DIR, or else in the workspace root above the test's folder.
function cloudPrefix(spec) {
  const dir = process.env.STARKEEP_ENV_DIR
    ? resolve(process.env.STARKEEP_ENV_DIR)
    : join(ROOT, spec.envDir ?? "");
  const local = readDotenv(join(dir, ".env.local"));
  const base = readDotenv(join(dir, ".env"));
  const get = (key) => process.env[key] ?? local[key] ?? base[key];
  const parts = [];
  if (get("STARKEEP_AWS_TESTS")) parts.push(`STARKEEP_AWS_TESTS=${get("STARKEEP_AWS_TESTS")}`);
  parts.push(`STARKEEP_AWS_STACK_PREFIX=${get("STARKEEP_AWS_STACK_PREFIX") ?? "sktest"}`);
  if (get("STARKEEP_AWS_E2E_REGION"))
    parts.push(`STARKEEP_AWS_E2E_REGION=${get("STARKEEP_AWS_E2E_REGION")}`);
  parts.push(`STARKEEP_AWS_TEARDOWN=${get("STARKEEP_AWS_TEARDOWN") ?? "all"}`);
  return parts.map(shellQuote).join(" ");
}

// Gradle takes no worker limit from the tool.
function workerArgs(runner, args) {
  const workers = args.workers ?? (runner === "vitest" ? process.env.VITEST_MAX_WORKERS : null);
  if (!workers || runner === "gradle") return [];
  return runner === "playwright" ? [`--workers=${workers}`] : [`--maxWorkers=${workers}`];
}

// Playwright's --reporter option replaces the config's reporters, such as the example
// app's cloud finish reporter, which deletes the run's user and releases the prefix's run
// lock. So the tool passes none, and names the report file in PLAYWRIGHT_JSON_OUTPUT_FILE
// instead; every Playwright config adds the JSON reporter while that variable is set.
const PLAYWRIGHT_REPORTER = [];
// Vitest's JSON report names no expected-failure marker, so the second reporter adds it.
const VITEST_REPORTER = [
  "--reporter=default",
  `--reporter=${fileURLToPath(new URL("./vitest-marker-reporter.mjs", import.meta.url))}`,
  "--reporter=json",
];
// Jest's JSON report gives each test's location only with --testLocationInResults.
const JEST_REPORTER = ["--json", "--testLocationInResults"];
// Gradle stops at the first failing task unless told to go on, which would leave the other
// modules' tests unrun.
const GRADLE_OPTIONS = ["--continue"];

function workspacePackages() {
  const file = join(ROOT, "pnpm-workspace.yaml");
  if (!existsSync(file)) return [];
  const globs = [...readFileSync(file, "utf8").matchAll(/^\s*-\s*["']?([^"'\n]+?)["']?\s*$/gm)].map(
    (m) => m[1],
  );
  const dirs = globs.flatMap((g) => {
    if (!g.endsWith("/*")) return [join(ROOT, g)];
    const parent = join(ROOT, g.slice(0, -2));
    if (!existsSync(parent)) return [];
    return readdirSync(parent, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => join(parent, e.name));
  });
  return dirs
    .filter((d) => existsSync(join(d, "package.json")))
    .map((d) => ({ ...JSON.parse(readFileSync(join(d, "package.json"), "utf8")), dir: d }));
}

// The runner options a part passes on, each with whether it takes a value. A test name
// pattern (-t) and test files go to every part; -t becomes --grep for Playwright and a
// --tests filter for Gradle, which takes no test files.
const RUNNER_OPTIONS = {
  vitest: { "--project": true, "--bail": true, "--retry": true, "--testTimeout": true },
  jest: { "--testTimeout": true, "--ci": false },
  playwright: {
    "--project": true,
    "--retries": true,
    "--timeout": true,
    "--repeat-each": true,
    "--max-failures": true,
    "--grep-invert": true,
    "--headed": false,
    "-x": false,
  },
  gradle: { "--tests": true, "--offline": false, "--info": false },
};
const PATTERN_OPTIONS = ["-t", "--testNamePattern"];

// Splits runner arguments into a name pattern, files and options.
function runnerTokens(argv) {
  const takesValue = (name) =>
    PATTERN_OPTIONS.includes(name) || Object.values(RUNNER_OPTIONS).some((o) => o[name]);
  const tokens = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("-")) {
      tokens.push({ kind: "file", words: [a] });
      continue;
    }
    const eq = a.indexOf("=");
    const name = eq > 0 ? a.slice(0, eq) : a;
    const value = eq > 0 ? a.slice(eq + 1) : takesValue(name) ? argv[++i] : undefined;
    if (PATTERN_OPTIONS.includes(name)) tokens.push({ kind: "pattern", value });
    else tokens.push({ kind: "option", name, words: value === undefined ? [a] : [name, value] });
  }
  return tokens;
}

function partArgs(runner, tokens, part, pkg) {
  return tokens.flatMap((t) => {
    if (t.kind === "file" && runner !== "gradle") return t.words;
    if (t.kind === "pattern")
      return runner === "playwright"
        ? ["--grep", t.value]
        : runner === "gradle"
          ? ["--tests", `*${t.value}*`]
          : ["-t", t.value];
    if (t.kind === "option" && t.name in RUNNER_OPTIONS[runner]) return t.words;
    throw new Error(
      `The tier passes ${runner} only -t "<pattern>", ${runner === "gradle" ? "" : "test files and "}${Object.keys(RUNNER_OPTIONS[runner]).join(", ")}, so it cannot pass ${t.words[0]} to "${part}" of ${pkg}.`,
    );
  });
}

function runnerOf(words) {
  if (words[0] === "vitest") return "vitest";
  if (words[0] === "jest") return "jest";
  if (words[0] === "playwright" && words[1] === "test") return "playwright";
  if (/(?:^|\/)gradlew?$/.test(words[0])) return "gradle";
  return null;
}

// The folders where Gradle writes the JUnit XML of the named test tasks, such as
// modules/<module>/android/build/test-results/testDebugUnitTest, under `dir`.
function junitDirs(dir, tasks, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || ["node_modules", ".git", ".gradle", ".cxx"].includes(entry.name))
      continue;
    const path = join(dir, entry.name);
    if (entry.name === "build") {
      for (const t of tasks) {
        const results = join(path, "test-results", t);
        if (existsSync(results)) found.push(results);
      }
    } else junitDirs(path, tasks, found);
  }
  return found;
}

// Returns the steps to run, each { argv, cwd, env, logged, report | junit | setup }, and the
// command to log. A "cd <dir>" part moves the parts after it, which then run without pnpm. A
// part that is no test runner, such as the harness link before an e2e run, runs as a setup
// step that must pass.
function plan(tier, args) {
  const spec = TIERS[tier];
  const reportDir = join(ROOT, REPORT_DIR);
  const all = workspacePackages().filter(
    (p) => p.scripts?.[spec.script] && (!spec.packages || spec.packages.includes(p.name)),
  );
  for (const f of args.filters)
    if (!all.some((p) => p.name === f))
      throw new Error(
        `No package named ${f} has a ${spec.script} script that the ${tier} tier runs.`,
      );
  const packages = args.filters.length ? all.filter((p) => args.filters.includes(p.name)) : all;
  if (packages.length === 0) throw new Error(`No package has a ${spec.script} script.`);
  const tokens = runnerTokens(args.passthrough);
  const steps = [];
  for (const p of packages) {
    let cwd = null;
    for (const part of p.scripts[spec.script].split("&&").map((s) => s.trim())) {
      const words = part.split(/\s+/);
      if (words[0] === "cd" && words.length === 2) {
        cwd = join(cwd ?? p.dir, words[1]);
        continue;
      }
      const where = cwd ? relative(ROOT, cwd) : null;
      if (where !== null && !existsSync(cwd))
        throw new Error(
          `"${part}" of ${p.name} runs in ${where}, which does not exist.${tier === "android" ? " Run `pnpm --dir photos-mobile prebuild` first." : ""}`,
        );
      const base = cwd ? words : ["pnpm", "--filter", p.name, "exec", ...words];
      const shown = (argv) =>
        `${where !== null ? `cd ${shellQuote(where)} && ` : ""}${shellJoin(argv)}`;
      const runner = runnerOf(words);
      if (!runner) {
        steps.push({ argv: base, cwd, env: {}, setup: true, logged: shown(base) });
        continue;
      }
      const extra = [...workerArgs(runner, args), ...partArgs(runner, tokens, part, p.name)];
      const step = { argv: null, cwd, env: {}, runner, logged: null };
      if (runner === "gradle") {
        const tasks = words
          .slice(1)
          .filter((w) => !w.startsWith("-"))
          .map((w) => w.split(":").pop());
        const extraGradle = [...GRADLE_OPTIONS.filter((o) => !words.includes(o)), ...extra];
        step.argv = [...base, ...extraGradle];
        step.logged = shown(step.argv);
        step.junit = () =>
          junitDirs(p.dir, tasks).flatMap((d) =>
            readdirSync(d)
              .filter((f) => /^TEST-.*\.xml$/.test(f))
              .map((f) => join(d, f)),
          );
        step.clearJunit = () => {
          for (const d of junitDirs(p.dir, tasks)) rmSync(d, { recursive: true, force: true });
        };
      } else {
        step.report = join(reportDir, `${tier}-${steps.length}.json`);
        const reporter =
          runner === "vitest"
            ? [...VITEST_REPORTER, `--outputFile.json=${step.report}`]
            : runner === "jest"
              ? [...JEST_REPORTER, `--outputFile=${step.report}`]
              : PLAYWRIGHT_REPORTER;
        if (runner === "playwright") step.env.PLAYWRIGHT_JSON_OUTPUT_FILE = step.report;
        step.argv = [...base, ...reporter, ...extra];
        step.logged = shown([...base, ...extra]);
      }
      steps.push(step);
    }
  }
  const reportsOf = (s) =>
    s.junit ? s.junit() : s.report && existsSync(s.report) ? [s.report] : [];
  return {
    steps,
    command: `${spec.cloud ? `${cloudPrefix(spec)} ` : ""}${steps.map((s) => s.logged).join("; ")}`,
    findReports: () => steps.flatMap(reportsOf),
    reportsOf,
    clear: () => {
      for (const s of steps) s.clearJunit?.();
      if (!existsSync(reportDir)) return;
      const own = new RegExp(`^${tier.replace(/[^a-z0-9]/g, "\\$&")}-\\d+\\.json$`);
      for (const f of readdirSync(reportDir)) if (own.test(f)) rmSync(join(reportDir, f));
    },
  };
}

function runPlan(p) {
  p.clear();
  let status = 0;
  const silent = [];
  for (const step of p.steps) {
    console.log(`$ ${step.logged}`);
    const run = spawnSync(step.argv[0], step.argv.slice(1), {
      cwd: step.cwd ?? ROOT,
      env: { ...process.env, ...step.env },
      stdio: "inherit",
    });
    const code = run.status ?? 2;
    if (step.setup && code !== 0)
      throw new Error(`The setup step "${step.logged}" exited ${code}.`);
    // Exit 1 means failing tests; anything higher means the run itself broke.
    status = Math.max(status, code);
    // A part that wrote no report ran no test the tool can count.
    if (!step.setup && p.reportsOf(step).length === 0) silent.push(step.logged);
  }
  return { reports: p.findReports(), status, silent };
}

// ---------- run records ----------

const recordPath = (tier) => join(ROOT, REPORT_DIR, `${tier}.run.json`);

function readRecord(tier) {
  const path = recordPath(tier);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

function writeRecord(tier, record) {
  mkdirSync(join(ROOT, REPORT_DIR), { recursive: true });
  writeFileSync(recordPath(tier), `${JSON.stringify(record, null, 2)}\n`);
}

// ---------- reports ----------

// Whether a Vitest or Jest test that the report shows as passed runs as an expected failure
// (`it.fails` in Vitest, `it.failing` in Jest), which both report as passed with no flag.
// The tool's own Vitest runs carry the marker in `meta`. In a Jest report and in a hand
// run's report, the test file's source shows it, so a marker in another file that defines
// the test stays unseen. With a location, the call there names the marker last, as in
// `it.fails(` or `test.failing(`; without one, a `.fails(` or `.failing(` call in the file
// takes the test's title as a string literal. A location that names neither such a call nor
// a plain test of that title comes from an older version of the file, so it throws.
function expectsFailure(file, result, sources, marker = "fails") {
  const recorded = result.meta?.expectedFailure;
  if (recorded !== undefined) return recorded;
  if (!sources.has(file))
    sources.set(file, existsSync(file) ? readFileSync(file, "utf8").split("\n") : []);
  const lines = sources.get(file);
  if (!lines.some((l) => new RegExp(`\\.${marker}\\b`).test(l))) return false;
  const title = result.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const call = (name) => `${name}\\s*\\(\\s*(["'\`])${title}\\1`;
  const marked = new RegExp(`\\.${call(marker)}`).test(lines.join("\n"));
  const at = result.location;
  if (!at) return marked;
  const here = lines
    .slice(at.line - 1)
    .join("\n")
    .slice(at.column - 1);
  if (here.startsWith(marker)) return true;
  if (marked && !new RegExp(`^${call("\\w+")}`).test(here))
    throw new Error(
      `${relative(ROOT, file)} changed since the run, so "${result.title}" is no longer where the report places it. Run the tier again.`,
    );
  return false;
}

// The line that the `expectFailure { ... }` helper of photos-mobile/android-test-support/
// prints when its block fails an assertion: "<prefix> <class>#<method>".
const JUNIT_EXPECTED = "[scenario-marks] expected failure ";

const XML_ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
function xmlText(text) {
  const cdata = text.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  if (cdata) return cdata[1];
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) =>
    e[0] === "#"
      ? String.fromCodePoint(
          e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)),
        )
      : (XML_ENTITIES[e] ?? all),
  );
}
const xmlAttributes = (text) =>
  Object.fromEntries([...text.matchAll(/([\w:.-]+)="([^"]*)"/g)].map((m) => [m[1], xmlText(m[2])]));

// Maps each JVM test class, such as app.starkeep.share.SharePathsTest, to its Kotlin or Java
// source under a src/test/ folder of this checkout, by the file's package line and its
// top-level class declarations.
function jvmTestSources() {
  const classes = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if ([".git", ".gradle", ".cxx", "build", "node_modules"].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(?:kt|java)$/.test(entry.name) && /[\\/]src[\\/]test[\\/]/.test(path)) {
        const text = readFileSync(path, "utf8");
        const pkg = text.match(/^\s*package\s+([\w.]+)/m)?.[1];
        for (const m of text.matchAll(
          /^(?:(?:public|internal|private|abstract|open|final|data)\s+)*(?:class|object)\s+(\w+)/gm,
        ))
          classes.set(pkg ? `${pkg}.${m[1]}` : m[1], relative(ROOT, path));
      }
    }
  };
  walk(ROOT);
  return classes;
}

// Reads a JUnit XML report, as Gradle writes one per test class. A test's name is its
// method, after the names of any nested classes, joined with " › ".
function readJUnit(text, set, files, jvmSources) {
  const expected = new Set();
  for (const m of text.matchAll(/<system-out>([\s\S]*?)<\/system-out>/g))
    for (const line of xmlText(m[1]).split("\n"))
      if (line.startsWith(JUNIT_EXPECTED)) expected.add(line.slice(JUNIT_EXPECTED.length).trim());
  for (const m of text.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const { name, classname = "" } = xmlAttributes(m[1]);
    const body = m[2] ?? "";
    const [outer, ...nested] = classname.split("$");
    const path = jvmSources().get(outer) ?? outer;
    files.add(path);
    const failure = body.match(/<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/);
    const status = failure ? "fail" : /<skipped\b/.test(body) ? "skip" : "pass";
    const message = failure ? (xmlAttributes(failure[2]).message ?? xmlText(failure[3] ?? "")) : "";
    set(path, [...nested, name].join(" › "), status, message, expected.has(`${classname}#${name}`));
  }
}

// Returns Map<"path › name", { status: 'pass' | 'fail' | 'skip', expected, message }> and
// the files that ran. `expected` marks a pass of a test that runs as an expected failure,
// that is, a test that failed as its marker expects. A file with no results did not run, as
// when a report lists a unit test file of another tier.
export function readReports(paths) {
  const results = new Map();
  const files = new Set();
  const sources = new Map();
  let jvm = null;
  const jvmSources = () => (jvm ??= jvmTestSources());
  const set = (path, name, status, message = "", expected = false) => {
    const key = `${path} › ${name}`;
    const before = results.get(key);
    // A test reported twice (two projects, a retry) fails if any report fails it.
    if (before && (before.status === "fail" || status === "skip")) return;
    // An expected failure in one report outranks a pass in another.
    const failsAsMarked = status === "pass" && (expected || before?.expected === true);
    results.set(key, { status, expected: failsAsMarked, message });
  };
  for (const p of paths) {
    if (p.endsWith(".xml")) {
      readJUnit(readFileSync(p, "utf8"), set, files, jvmSources);
      continue;
    }
    const data = JSON.parse(readFileSync(p, "utf8"));
    if (data.testResults) {
      // Jest joins a test's titles with " › " and marks an expected failure `it.failing`;
      // only Jest's report says whether the run was interrupted.
      const jest = "wasInterrupted" in data || "openHandles" in data;
      for (const file of data.testResults) {
        const path = relative(ROOT, file.name);
        if (file.assertionResults.length) files.add(path);
        for (const a of file.assertionResults) {
          const status = a.status === "passed" ? "pass" : a.status === "failed" ? "fail" : "skip";
          set(
            path,
            [...a.ancestorTitles, a.title].join(jest ? " › " : " > "),
            status,
            (a.failureMessages ?? [])[0],
            status === "pass" && expectsFailure(file.name, a, sources, jest ? "failing" : "fails"),
          );
        }
      }
    } else if (data.suites) {
      const rootDir = data.config.rootDir;
      const walk = (suite, titles) => {
        const isFile = suite.file && suite.title === suite.file;
        const next = suite.title && !isFile ? [...titles, suite.title] : titles;
        for (const spec of suite.specs ?? []) {
          const path = relative(ROOT, join(rootDir, spec.file));
          files.add(path);
          const runs = spec.tests ?? [];
          const statuses = runs.map((t) => t.status);
          const status = statuses.includes("unexpected")
            ? "fail"
            : statuses.length && statuses.every((s) => s === "skipped")
              ? "skip"
              : statuses.includes("expected") || statuses.includes("flaky")
                ? "pass"
                : "skip";
          const error = runs.flatMap((t) => t.results ?? []).flatMap((r) => r.errors ?? [])[0];
          // A `test.fail()` test that fails reports `expected`; one that passes reports
          // `unexpected` with no error, so the tool gives Playwright's own words.
          const failsAsMarked = runs.some(
            (t) => t.expectedStatus === "failed" && ["expected", "flaky"].includes(t.status),
          );
          const passedUnmarked = runs.some(
            (t) => t.expectedStatus === "failed" && t.status === "unexpected",
          );
          const message =
            error?.message ?? (passedUnmarked ? "Expected to fail, but passed." : undefined);
          set(path, [...next, spec.title].join(" › "), status, message, failsAsMarked);
        }
        for (const child of suite.suites ?? []) walk(child, next);
      };
      for (const suite of data.suites) walk(suite, []);
    } else {
      throw new Error(`${p} is neither a Vitest, Jest or Playwright JSON report nor JUnit XML.`);
    }
  }
  return { results, files };
}

// ---------- scenario files ----------

const SCENARIO = /^\s*Scenario( Outline| Template)?:\s*\[([A-Z0-9-]+)\]/;
const META = /^(\s*)#\s*(Test|Result):\s*(.*)$/;
const DEFECT = /^\s*#\s*Defect:\s*([A-Z][A-Z0-9]*-?\d+)/;

function scenarioFiles() {
  return readdirSync(SCENARIOS)
    .filter(
      (f) =>
        f.endsWith(".md") && !["README.md", "questions.md", "defects.md", "run-log.md"].includes(f),
    )
    .map((f) => join(SCENARIOS, f));
}

// Yields { file, lines, id, tests: [{ ref, line }], result: { value, line } | null, defects }
// per scenario.
function* scenarios() {
  for (const file of scenarioFiles())
    yield* scenariosIn(file, readFileSync(file, "utf8").split("\n"));
}

function* scenariosIn(file, lines) {
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].match(SCENARIO);
    if (s) {
      if (current) yield current;
      current = { file, lines, id: s[2], tests: [], result: null, defects: [] };
      continue;
    }
    if (!current) continue;
    const m = lines[i].match(META);
    if (m && m[2] === "Test")
      current.tests.push({ ref: m[3].replace(/^(\S+) › "(.*)"$/, "$1 › $2"), line: i });
    else if (m && m[2] === "Result") current.result = { value: m[3], line: i, indent: m[1] };
    else if (DEFECT.test(lines[i])) current.defects.push(lines[i].match(DEFECT)[1]);
    else if (/^\s*```/.test(lines[i]) || (lines[i].trim() && !/^\s*#/.test(lines[i]))) {
      yield current;
      current = null;
    }
  }
  if (current) yield current;
}

function stateOfMark(value) {
  if (!value) return null;
  if (value.startsWith("passing since")) return "passing";
  if (/^failing since \S+ \([^)]*\): fails as expected, /.test(value)) return "expected";
  if (value.startsWith("failing since")) return "failing";
  if (value === "not run yet") return "not run yet";
  if (value === "no test yet") return "no test yet";
  return null;
}

function shortMessage(message) {
  const first = (message ?? "").split("\n").find((l) => l.trim()) ?? "";
  const clean = first.replace(/\u001b\[[0-9;]*m/g, "").trim();
  return clean.length > 100 ? `${clean.slice(0, 97)}...` : clean;
}

// ---------- merges ----------

// Picks between two observations { status, date } of one test or one scenario: the same
// state keeps the earlier date, the run that first showed it; different states keep the
// failing one, whatever the dates, so a merge never hides a failure. A dated state wins
// over an undated one. Ties keep `a`, the current side.
export function pickObservation(a, b) {
  const dated = (s) => s && (s.status === "passing" || s.status === "failing") && s.date;
  if (!dated(b)) return "a";
  if (!dated(a)) return "b";
  if (a.status === b.status) return b.date < a.date ? "b" : "a";
  return a.status === "failing" ? "a" : "b";
}

function markObservation(value) {
  const m = value.match(/^(passing|failing) since (\d{4}-\d{2}-\d{2})/);
  return m ? { status: m[1], date: m[2] } : { status: value, date: null };
}

function stable(value) {
  if (value === undefined) return "undefined";
  return JSON.stringify(
    Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, value[k]]),
    ),
  );
}

function sortedJson(states) {
  const sorted = Object.fromEntries(
    Object.keys(states)
      .sort()
      .map((k) => [k, states[k]]),
  );
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

export function mergeStates(base, ours, theirs) {
  const merged = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])) {
    const [b, o, t] = [base[key], ours[key], theirs[key]].map((v) => v ?? undefined);
    let value;
    if (stable(o) === stable(t)) value = o;
    else if (stable(b) === stable(o)) value = t;
    else if (stable(b) === stable(t)) value = o;
    else if (o === undefined) value = t;
    else if (t === undefined) value = o;
    else value = pickObservation(o, t) === "a" ? o : t;
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

const RESULT_LINE = /^(\s*)# Result: (.*)$/;

// Resolves each conflict whose sides differ only in `# Result:` lines. Returns the text
// and the number of conflicts left for a person.
export function resolveResultConflicts(text) {
  const lines = text.split("\n");
  const out = [];
  let left = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("<<<<<<<")) {
      out.push(lines[i]);
      continue;
    }
    const start = i;
    const ours = [];
    const theirs = [];
    let section = ours;
    for (i++; i < lines.length && !lines[i].startsWith(">>>>>>>"); i++) {
      if (lines[i].startsWith("|||||||")) section = null;
      else if (lines[i].startsWith("=======")) section = theirs;
      else if (section) section.push(lines[i]);
    }
    let resolved = ours.length === theirs.length ? [] : null;
    for (let k = 0; resolved && k < ours.length; k++) {
      if (ours[k] === theirs[k]) resolved.push(ours[k]);
      else {
        const [a, b] = [ours[k].match(RESULT_LINE), theirs[k].match(RESULT_LINE)];
        if (!a || !b || a[1] !== b[1]) resolved = null;
        else
          resolved.push(
            pickObservation(markObservation(a[2]), markObservation(b[2])) === "a"
              ? ours[k]
              : theirs[k],
          );
      }
    }
    if (resolved) out.push(...resolved);
    else {
      out.push(...lines.slice(start, i + 1));
      left++;
    }
  }
  return { text: out.join("\n"), left };
}

// git before 2.44 leaves %S, %X and %Y unexpanded.
const label = (value, fallback) => (value && !/^%[SXY]$/.test(value) ? value : fallback);

function mergeDriver([basePath, oursPath, theirsPath, path, baseLabel, oursLabel, theirsLabel]) {
  if (!basePath || !oursPath || !theirsPath)
    throw new Error("merge-driver takes <base> <ours> <theirs> <path>.");
  if ((path ?? "").endsWith(".json")) {
    try {
      const [b, o, t] = [basePath, oursPath, theirsPath].map((p) => {
        const text = readFileSync(p, "utf8");
        return text.trim() ? JSON.parse(text) : {};
      });
      writeFileSync(oursPath, sortedJson(mergeStates(b, o, t)));
      return 0;
    } catch {
      // Not mergeable as states, such as a side with conflict markers: merge as text.
    }
  }
  const merged = spawnSync(
    "git",
    [
      "merge-file",
      "-p",
      "-L",
      label(oursLabel, "ours"),
      "-L",
      label(baseLabel, "base"),
      "-L",
      label(theirsLabel, "theirs"),
      oursPath,
      basePath,
      theirsPath,
    ],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  // git merge-file exits with the number of conflicts, at most 127, and negative (255 here)
  // on an error such as a binary file. On an error, the file stays as it stands and the
  // non-zero exit leaves the conflict to a person.
  if (merged.status === null || merged.status > 127)
    throw new Error(`git merge-file failed: ${merged.stderr}`);
  const { text, left } = resolveResultConflicts(merged.stdout);
  writeFileSync(oursPath, text);
  return left ? 1 : 0;
}

function inGitWorkTree() {
  return (
    spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: ROOT,
      encoding: "utf8",
    }).stdout?.trim() === "true"
  );
}

function installMergeDriver() {
  const set = (key, value) => {
    const r = spawnSync("git", ["config", key, value], { cwd: ROOT, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git config ${key} failed: ${r.stderr}`);
  };
  set("merge.scenario-marks.name", "scenario test states and result lines");
  set("merge.scenario-marks.driver", DRIVER);
  console.log("Registered the scenario-marks merge driver for every worktree of this clone.");
  return 0;
}

function warnIfDriverMissing() {
  if (!inGitWorkTree()) return;
  const r = spawnSync("git", ["config", "--get", "merge.scenario-marks.driver"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (!r.stdout?.trim())
    console.warn(
      "Warning: the merge driver for scenario marks is not installed, so rebases stop on marks. Run `pnpm scenario-marks install-merge-driver` once per clone.",
    );
}

// ---------- rebases ----------

// The main branch, from `<main branch>` in skill-profiles/development-process.md: the local
// branch and every remote's copy of it. Any of them may lag the main the branch sits on.
const MAIN_REFS = ["refs/heads/main", "refs/remotes/*/main"];

// Finds the branch's own marks and states, and whether their commits are still on the
// branch. A rebase gives the branch's commits new IDs, so a mark the branch wrote before
// its rebase names a commit the branch no longer holds. A mark the branch inherited from
// main may name a commit that a rebase merge copied, so only marks and states that differ
// from the branch's merge base with main count as the branch's own. A main ref that lags
// gives an older merge base, which would count main's later marks as the branch's own, so
// the newest merge base wins: the one that descends from every other. One `merge-base
// --all` over every main ref yields the merge bases that no other one descends from, so it
// names the newest alone, and a ref that shares no history adds nothing. When git cannot
// resolve the run's commit or a merge base, as outside a repository or in a shallow clone,
// or when the main refs' merge bases diverge, nothing counts as the branch's own.
function rebaseCheck(head) {
  const git = (...a) => spawnSync("git", a, { cwd: ROOT, encoding: "utf8" });
  const none = { onBranch: () => true, ownMark: () => false, ownState: () => false };
  const refs = git("for-each-ref", "--format=%(refname)^{commit}", ...MAIN_REFS);
  if (refs.status !== 0) return none;
  // A ref that names no commit, such as a tree or a missing object, would fail the whole
  // `merge-base` call, so only the commits the refs name go to it.
  const commits = spawnSync("git", ["cat-file", "--batch-check=%(objectname)"], {
    cwd: ROOT,
    encoding: "utf8",
    input: refs.stdout,
  });
  const mains =
    commits.status === 0 ? commits.stdout.split("\n").filter((l) => /^[0-9a-f]+$/.test(l)) : [];
  if (mains.length === 0) return none;
  const found = git("merge-base", "--all", head, ...mains);
  const bases = found.status === 0 ? found.stdout.split("\n").filter(Boolean) : [];
  if (bases.length !== 1) return none;
  const base = bases[0];
  const atBase = (file) => {
    const r = git("show", `${base}:${relative(ROOT, file).split("\\").join("/")}`);
    return r.status === 0 ? r.stdout : null;
  };
  const baseMarks = new Map();
  const baseStates = JSON.parse(atBase(STATES) ?? "{}");
  const known = new Map();
  return {
    onBranch(commit) {
      if (!commit) return true;
      if (!known.has(commit))
        known.set(commit, git("merge-base", "--is-ancestor", commit, head).status === 0);
      return known.get(commit);
    },
    ownMark(s) {
      if (!baseMarks.has(s.file)) {
        const marks = new Map();
        const text = atBase(s.file);
        if (text !== null)
          for (const b of scenariosIn(s.file, text.split("\n"))) marks.set(b.id, b.result?.value);
        baseMarks.set(s.file, marks);
      }
      return baseMarks.get(s.file).get(s.id) !== s.result?.value;
    },
    ownState(key, value) {
      return stable(baseStates[key]) !== stable(value);
    },
  };
}

// The commit a passing or failing mark names: "... since <date> (<tier>, <commit>)...".
function commitOfMark(value) {
  return value?.match(/^(?:passing|failing) since \S+ \([^,]+, ([0-9a-f]+)\)/)?.[1] ?? null;
}

// ---------- main ----------

function parseArgs(argv) {
  const args = {
    tier: null,
    positional: [],
    reports: [],
    filters: [],
    passthrough: [],
    workers: null,
    command: null,
    commit: null,
    inconclusive: null,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      args.passthrough = argv.slice(i + 1);
      break;
    } else if (a === "--reports")
      while (argv[i + 1] && !argv[i + 1].startsWith("--")) args.reports.push(resolve(argv[++i]));
    else if (a === "--filter") args.filters.push(argv[++i]);
    else if (a === "--workers") args.workers = argv[++i];
    else if (a === "--command") args.command = argv[++i];
    else if (a === "--commit") args.commit = argv[++i];
    else if (a === "--inconclusive") args.inconclusive = argv[++i];
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--root") i++;
    else if (a === "--help" || a === "-h") args.help = true;
    else if (!args.tier) args.tier = a;
    else if (args.tier === "merge-driver") args.positional.push(a);
    else throw new Error(`Unknown argument ${a}.`);
  }
  return args;
}

function help() {
  // The help starts below the line that names the copy's origin.
  const lines = readFileSync(fileURLToPath(import.meta.url), "utf8")
    .split("\n")
    .slice(2);
  const end = lines.findIndex((l) => !l.startsWith("//"));
  return lines
    .slice(0, end)
    .map((l) => l.replace(/^\/\/ ?/, ""))
    .join("\n");
}

const git = (args) => execSync(`git ${args}`, { cwd: ROOT }).toString().trim();

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.tier) {
    console.log(help());
    return args.help ? 0 : 2;
  }
  if (args.tier === "merge-driver") return mergeDriver(args.positional);
  if (args.tier === "install-merge-driver") return installMergeDriver();
  const spec = TIERS[args.tier];
  if (!spec)
    throw new Error(`Unknown tier ${args.tier}; the tiers are ${Object.keys(TIERS).join(", ")}.`);
  const running = args.reports.length === 0 && !args.inconclusive;
  if (!running && (args.filters.length || args.passthrough.length || args.workers))
    throw new Error("--filter, --workers and runner arguments apply only to a run of the tier.");
  // A run logs the commit it ran on and the command it ran, so the caller names neither.
  if (running && (args.commit || args.command))
    throw new Error("--commit and --command apply only to saved reports and inconclusive runs.");
  warnIfDriverMissing();

  let commit = args.commit;
  let command = args.command;
  let reports = args.reports;
  let runStatus = 0;
  let silent = [];
  let consumeRecord = false;

  if (running) {
    commit = git("rev-parse --short HEAD");
    const dirty = git("status --porcelain")
      .split("\n")
      .filter((l) => l.trim() && !l.slice(3).startsWith("scenarios/"));
    if (dirty.length)
      console.warn(
        `Warning: the working tree has changes outside scenarios/, so the tests did not run on ${commit} alone.`,
      );
    const p = plan(args.tier, args);
    command = p.command;
    const record = { commit, command, startedAt: new Date().toISOString(), reports: [] };
    if (!args.dryRun) writeRecord(args.tier, record);
    const run = runPlan(p);
    reports = run.reports;
    runStatus = run.status;
    silent = run.silent;
    if (!args.dryRun)
      writeRecord(args.tier, { ...record, finishedAt: new Date().toISOString(), reports });
    if (reports.length === 0)
      throw new Error(
        p.steps.some((s) => s.runner === "playwright")
          ? 'The run wrote no report. A Playwright run writes one only when its config adds the json reporter while PLAYWRIGHT_JSON_OUTPUT_FILE is set, as scenarios/README.md, section "Tooling", says.'
          : "The run wrote no report.",
      );
  } else {
    for (const r of reports)
      if (!existsSync(r) || !statSync(r).isFile()) throw new Error(`No report at ${r}.`);
    const record = readRecord(args.tier);
    // A report is the run's own when the run listed it and nothing wrote it after the run
    // ended, as a hand run to the same path would.
    const own = (r) =>
      record.reports.includes(r) &&
      Boolean(record.finishedAt) &&
      Math.floor(statSync(r).mtimeMs) <= Date.parse(record.finishedAt);
    // The record names the run when the reports are that run's own, or when an
    // inconclusive verdict names neither reports nor a command of its own.
    const fromRecord =
      record && (reports.length ? reports.every(own) : Boolean(args.inconclusive) && !args.command);
    if (fromRecord) {
      commit ??= record.commit;
      command ??= record.command;
      if (reports.length === 0) reports = record.reports.filter((r) => existsSync(r) && own(r));
      consumeRecord = Boolean(args.inconclusive);
      console.log(`Logging the run that started ${record.startedAt} on ${record.commit}.`);
    } else {
      if (!command)
        throw new Error(
          reports.length
            ? 'These reports did not come from the tool\'s last run of the tier. Name the command that wrote them with --command "<command>".'
            : 'No run of the tier is on record. Name the command that ran with --command "<command>".',
        );
      // With no reports, nothing tells which commit a hand run ran on.
      if (!commit && reports.length === 0)
        throw new Error("Name the commit that the run ran on with --commit <sha>.");
      if (!commit) {
        commit = git("rev-parse --short HEAD");
        const headTime = Number(git("log -1 --format=%ct"));
        const oldest = Math.min(...reports.map((r) => Math.floor(statSync(r).mtimeMs / 1000)));
        if (headTime > oldest)
          throw new Error(
            `HEAD (${commit}) is newer than the reports, so the tests ran on an earlier commit. Name it with --commit <sha>.`,
          );
      }
    }
  }

  const { results, files } = reports.length
    ? readReports(reports)
    : { results: new Map(), files: new Set() };
  const counts = { pass: 0, fail: 0, skip: 0 };
  for (const r of results.values()) counts[r.status]++;
  // The local date, as the person who ran the tests reads it.
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const summary = `${counts.pass}/${counts.fail}/${counts.skip}`;
  const log = (conclusive) => {
    const cell = command.replace(/\|/g, "\\|");
    const row = `| ${today} | ${commit} | ${args.tier} | \`${cell}\` | ${conclusive} | ${summary} |\n`;
    if (!args.dryRun) appendFileSync(RUN_LOG, row);
  };

  if (args.inconclusive) {
    log(`no: ${args.inconclusive}`);
    if (consumeRecord && !args.dryRun) rmSync(recordPath(args.tier));
    console.log("Logged an inconclusive run; no mark changed.");
    return 0;
  }

  // An inconclusive run changes no mark, not even for the parts that did report: a mark
  // names a conclusive run.
  const broken = silent.length
    ? `${silent.join(", ")} wrote no report`
    : runStatus > 1
      ? `the command exited ${runStatus}`
      : null;
  if (broken) {
    log(`no: ${broken}`);
    console.log(`The run was inconclusive, so no mark changed: ${broken}.`);
    return 0;
  }

  // Keep a state for each cited test, and change it only when the test's state changes, so
  // the date, tier and commit name the run that first showed the state. A state or a mark
  // that the branch wrote itself and whose commit its rebase dropped names a run of code the
  // branch no longer has, so this run's result replaces it (scenarios/README.md, "Tooling").
  const rebase = rebaseCheck(commit);
  const stale = (commitOf) => !rebase.onBranch(commitOf);
  const all = [...scenarios()];
  const cited = new Set(all.flatMap((s) => s.tests.map((t) => t.ref)));
  const states = existsSync(STATES) ? JSON.parse(readFileSync(STATES, "utf8")) : {};
  for (const key of Object.keys(states)) if (!cited.has(key)) delete states[key];
  for (const [key, r] of results) {
    if (r.status === "skip" || !cited.has(key)) continue;
    // An expected failure is a failing state that the test's marker expects.
    const status = r.status === "pass" && !r.expected ? "passing" : "failing";
    const expected = r.expected || undefined;
    const old = states[key];
    if (
      old?.status === status &&
      old?.expected === expected &&
      !(stale(old.commit) && rebase.ownState(key, old))
    )
      continue;
    states[key] = {
      status,
      expected,
      tier: args.tier,
      commit,
      date: today,
      message: r.status === "fail" ? shortMessage(r.message) : undefined,
    };
  }

  const unmatched = [];
  const changes = [];
  const touched = new Map(); // file -> lines
  // Later scenarios first, so a Result line inserted below a scenario's tests moves no line
  // number that an earlier scenario still needs.
  for (const s of [...all].reverse()) {
    if (s.tests.length === 0) continue;
    for (const t of s.tests) {
      const path = t.ref.split(" › ")[0];
      if (files.has(path) && !results.has(t.ref))
        unmatched.push(`${relative(ROOT, s.file)}:${t.line + 1}: [${s.id}] no result for ${t.ref}`);
    }
    // A scenario counts only when this run reported at least one of its tests.
    if (!s.tests.some((t) => results.has(t.ref) && results.get(t.ref).status !== "skip")) continue;
    const known = s.tests.map((t, i) => ({ i: i + 1, state: states[t.ref] }));
    // A failure that no marker expects outranks an expected one.
    const failing = known.filter((k) => k.state?.status === "failing" && !k.state.expected);
    const expected = known.filter((k) => k.state?.status === "failing" && k.state.expected);
    const state = failing.length
      ? "failing"
      : expected.length
        ? "expected"
        : known.every((k) => k.state?.status === "passing")
          ? "passing"
          : "not run yet";
    const current = s.result?.value ?? null;
    // Only a run that reported every cited test may replace a mark that holds its state.
    const reportedAll = s.tests.every(
      (t) => results.has(t.ref) && results.get(t.ref).status !== "skip",
    );
    const replace = reportedAll && stale(commitOfMark(current)) && rebase.ownMark(s);
    // An expected-failure mark is rebuilt from its tests' states every time, so it follows
    // a changed "# Defect:" line.
    if (stateOfMark(current) === state && state !== "expected" && !replace) continue;
    // A test that has not run leaves a passing mark alone, but clears a failure that no
    // cited test shows any more.
    if (state === "not run yet" && !["failing", "expected"].includes(stateOfMark(current)))
      continue;
    let mark;
    if (state === "not run yet") mark = "not run yet";
    else if (state === "passing") mark = `passing since ${today} (${args.tier}, ${commit})`;
    else {
      const fails = state === "failing" ? failing : expected;
      const first = fails[0];
      const which =
        fails.length === 1
          ? `test ${first.i} fails`
          : `tests ${fails.map((f) => f.i).join(", ")} fail`;
      // The failure may come from an earlier run of another tier.
      const { date, tier, commit: since } = first.state;
      let why;
      if (state === "failing")
        why = `${which}${first.state.message ? `: ${first.state.message}` : ""}`;
      else if (s.defects.length) why = `fails as expected, ${s.defects[0]}`;
      // The mark needs a defect; without one, the scenario lacks its "# Defect:" line.
      else why = `${which} as expected, and the scenario names no defect`;
      mark = `failing since ${date} (${tier}, ${since}): ${why}`;
    }
    // A failing mark rebuilt from another tier's state can repeat the current one.
    if (mark === current) continue;
    const lines = touched.get(s.file) ?? s.lines;
    touched.set(s.file, lines);
    if (s.result) lines[s.result.line] = `${s.result.indent}# Result: ${mark}`;
    else {
      const last = s.tests[s.tests.length - 1].line;
      const indent = lines[last].match(/^\s*/)[0];
      lines.splice(last + 1, 0, `${indent}# Result: ${mark}`);
    }
    changes.push(`${relative(ROOT, s.file)}: [${s.id}] ${current ?? "(none)"} -> ${mark}`);
  }

  for (const c of changes.reverse()) console.log(c);
  for (const u of unmatched.reverse()) console.log(u);
  console.log(
    `${changes.length} marks changed; ${unmatched.length} test lines without a result in files that ran; run ${summary} passed/failed/skipped.`,
  );
  if (!args.dryRun) {
    for (const [file, lines] of touched) writeFileSync(file, lines.join("\n"));
    writeFileSync(STATES, sortedJson(states));
  }
  log("yes");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
