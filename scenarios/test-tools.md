# Test tools

The repository's own test tools, as a contributor uses them: the marks tool's exit status, its check of the test lines a change adds, and the run of known failures without their markers. The rules of the marks tool stand in [README.md](README.md), section "Tooling". starkeep-core's `scenarios/test-tools.md` states the same behaviour for core's copy of the tool.

## Exit status of a marks run

```gherkin
Scenario Outline: [APPS-TOOLS-360] A contributor whose run has an unexpected test result sees the marks written and the tool exit with status 1
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > exits 1 after writing the marks when a test without a marker fails (APPS-TOOLS-360)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > exits 1 after writing the marks when an expected failure passes (APPS-TOOLS-360)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > exits 1 after writing the marks when the runner exits 1 and no test failed (APPS-TOOLS-360)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > a real Vitest run with a failing test writes its marks, logs a conclusive row and exits 1 (APPS-TOOLS-360)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > a real Playwright run with a failing test writes its marks, logs a conclusive row and exits 1 (APPS-TOOLS-360)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > a real Vitest run that --bail stops after a failing test is red, not inconclusive (APPS-TOOLS-360)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > a real Jest run with a failing test writes its marks, logs a conclusive row and exits 1 (APPS-TOOLS-360)"
  # Result: passing since 2026-12-15 (unit, 984b1f3)
  Given a contributor runs a tier with `pnpm scenario-marks`
  And in that run <result>
  When the run ends
  Then the scenarios' result lines show the run
  And the run log holds a conclusive row for the run
  And the tool exits with status 1
  And the tool's last line says that the run failed

  Examples:
    | result                                                         |
    | a test without an expected-failure marker fails                |
    | a test marked as an expected failure passes                    |
    | the test runner exits 1 although no test in its reports failed |
```

```gherkin
Scenario: [APPS-TOOLS-361] A contributor whose run holds only passing tests and expected failures sees the tool exit with status 0
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > exits 0 when every test passes or fails under its marker and every line of the branch has a result (APPS-TOOLS-361)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > a real Playwright run that passes logs a conclusive row and exits 0 (APPS-TOOLS-361)"
  # Result: passing since 2026-12-15 (unit, 984b1f3)
  Given a contributor runs a tier with `pnpm scenario-marks`
  And in that run every test passes, except tests marked as expected failures, which fail
  And every test line the contributor's branch added or changed has a result
  When the run ends
  Then the scenarios' result lines show the run
  And the tool exits with status 0
```

```gherkin
Scenario Outline: [APPS-TOOLS-362] A contributor whose run ends without a full result sees no mark change and an exit status above 1
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > logs a part that wrote no report as inconclusive and exits 3 (APPS-TOOLS-362)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > logs a runner exit above 1 as inconclusive and exits 3 (APPS-TOOLS-362)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > logs a run whose test worker a signal stopped as inconclusive though the runner exited 1 (APPS-TOOLS-362)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > logs a run as inconclusive when a Jest file says a signal stopped its worker (APPS-TOOLS-362)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks exit status > stops the runner, logs the run as inconclusive and exits 130 on Ctrl-C (APPS-TOOLS-362)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > a real Vitest run whose worker a signal stopped reads as inconclusive (APPS-TOOLS-362)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > a real Jest run whose worker a signal stopped reads as inconclusive (APPS-TOOLS-362)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > a real Playwright run whose worker a signal stopped reads as inconclusive (APPS-TOOLS-362)"
  # Result: passing since 2026-12-15 (integration, 984b1f3)
  Given a contributor runs a tier with `pnpm scenario-marks`
  When <cause>
  Then no result line and no stored test state changes
  And the run log holds a row that names the run inconclusive and gives the cause
  And the tool exits with a status above 1
  And the tool's last line names the cause

  Examples:
    | cause                                                              |
    | a part of the tier writes no report                                |
    | the test runner exits with a status above 1                        |
    | a signal stops the test runner, and the runner exits with status 1 |
    | the contributor stops the tool with Ctrl-C                         |
```

## Test lines that no result matches

```gherkin
Scenario: [APPS-TOOLS-363] A contributor whose new test line joins the test's groups with the wrong separator sees the runner's name for the test
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks test lines > lists the branch's own line with the wrong separator, names the runner's name and exits 1 (APPS-TOOLS-363)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks test lines > lists the branch's own line with Vitest's separator against a Jest name and exits 1 (APPS-TOOLS-363)"
  # Result: passing since 2026-12-15 (unit, 984b1f3)
  Given a contributor's branch adds a test line that joins a Vitest test's group names with "›", the separator of Jest, instead of ">"
  When the contributor runs only that test's file through `pnpm scenario-marks`
  And the test passes
  Then the tool lists the test line as a line of this branch that no result matches
  And the tool names the test as the runner reported it, with ">"
  And the tool exits with status 1
```

```gherkin
Scenario: [APPS-TOOLS-364] A contributor whose test line was wrong before the branch sees the line listed and keeps the run's status
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks test lines > lists an inherited unmatched line apart and keeps exit 0 (APPS-TOOLS-364)"
  # Result: passing since 2026-12-15 (unit, 984b1f3)
  Given the main branch holds a test line whose name no test in its file reports
  And the contributor's branch leaves that line unchanged
  When the contributor runs the line's file through `pnpm scenario-marks`
  And every test in the file passes
  Then the tool lists the line apart from the lines of this branch
  And the tool exits with status 0
```

```gherkin
Scenario: [APPS-TOOLS-365] A contributor whose cited test file fails to load sees the file's error instead of a list of unmatched test names
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks test lines > names a file that failed to load once, keeps its scenarios' marks and exits 1 (APPS-TOOLS-365)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > names a real Vitest file that imports a missing module (APPS-TOOLS-365)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > names a real Jest file that requires a missing module (APPS-TOOLS-365)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > names a real Playwright spec that imports a missing module (APPS-TOOLS-365)"
  # Result: passing since 2026-12-15 (integration, 984b1f3)
  Given a scenario cites a test in a file that imports a module that does not exist
  When the contributor runs the file's tier through `pnpm scenario-marks`
  Then the tool names the file once, with the error that stopped it from loading
  And the tool lists none of the file's test lines as names that no result matches
  And the scenario's result line stays as it was
  And the tool exits with status 1
```

## Known failures without their markers

```gherkin
Scenario: [APPS-TOOLS-366] A contributor sees that each known failure still fails for its recorded reason
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > reports each known failure as failing for its recorded reason and exits 0 (APPS-TOOLS-366)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > turns it.fails off in a real Vitest run and confirms each recorded failure (APPS-TOOLS-366)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > turns it.failing off in a real Jest run and confirms each recorded failure (APPS-TOOLS-366)"
  # Result: passing since 2026-12-15 (integration, 984b1f3)
  Given every test marked as an expected failure in a file belongs to a scenario with a "# Fails with:" line for the test
  When the contributor runs the file's tier through `pnpm scenario-marks` with the expected-failure markers turned off
  And each marked test fails with the failure its "# Fails with:" line records
  Then the tool reports each marked test as failing for its recorded reason
  And the tool exits with status 0
```

```gherkin
Scenario Outline: [APPS-TOOLS-367] A contributor whose known failure fails for another reason, or does not fail, never sees it confirmed
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > reports a different failure with both failures (APPS-TOOLS-367)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > reports a timeout as timed out (APPS-TOOLS-367)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > reports a setup failure as failing in setup (APPS-TOOLS-367)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > reports a passing known failure as passing (APPS-TOOLS-367)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > reports a timeout as timed out though the recorded line names a timeout (APPS-TOOLS-367)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > reports a Jest it.failing timeout as timed out (APPS-TOOLS-367)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > prints a ready line for a known failure whose scenario records none (APPS-TOOLS-367)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > never confirms a real Vitest timeout or a beforeAll that fails only when the whole file runs (APPS-TOOLS-367)"
  # Test: photos/__tests__/integration/scenario-marks-runners.test.ts › "real runners > never confirms a real Jest timeout or hook failure (APPS-TOOLS-367)"
  # Result: passing since 2026-12-15 (unit, fbeee0f)
  Given a test marked as an expected failure belongs to a scenario
  When the contributor runs the test's tier through `pnpm scenario-marks` with the expected-failure markers turned off
  And <outcome>
  Then the tool reports the test as <report>
  And the tool never reports the test as failing for its recorded reason
  And the tool exits with status 1

  Examples:
    | outcome                                                                    | report                                                         |
    | the test fails with another failure than its "# Fails with:" line records  | failing differently, with both failures                        |
    | the test runs past its time limit                                          | timed out                                                      |
    | a Jest test marked with it.failing runs past its time limit                | timed out                                                      |
    | a setup step before the test fails, only when the whole file runs          | failing in setup, with the setup step's failure                |
    | the test passes                                                            | passing, so the known defect may be fixed                      |
    | the scenario's "# Fails with:" line names a timeout and the test times out | timed out                                                      |
    | the scenario has no "# Fails with:" line for the test, and the test fails  | not recorded, with the failure as a ready "# Fails with:" line |
```

```gherkin
Scenario Outline: [APPS-TOOLS-368] A contributor's run of known failures without their markers leaves the test files and the marks as they were
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > writes no mark, no test state, no run record and no scenario file, and logs one markers-off row (APPS-TOOLS-368)"
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > leaves the working tree unchanged outside the run log when Ctrl-C stops the run (APPS-TOOLS-368)"
  # Result: passing since 2026-12-15 (unit, fbeee0f)
  Given a contributor's working tree has no changes
  When the contributor runs a tier through `pnpm scenario-marks` with the expected-failure markers turned off
  And <end>
  Then the working tree still has no changes outside the run log
  And the run log holds a row that names the run as one without markers, which changes no mark

  Examples:
    | end                                                      |
    | the run ends                                             |
    | the contributor stops the run with Ctrl-C before it ends |
```

```gherkin
Scenario Outline: [APPS-TOOLS-369] A contributor who asks for a run without markers that cannot run every marked test plainly is refused before any test runs
  # Intent: confirmed
  # Test: photos/__tests__/scenario-marks.test.ts › "scenario-marks markers off > refuses the aws tier, the android tier and a -t pattern before any test runs (APPS-TOOLS-369)"
  # Result: passing since 2026-12-15 (unit, 984b1f3)
  Given a contributor asks `pnpm scenario-marks` for a run with the expected-failure markers turned off
  And the request names <request>
  When the tool starts
  Then the tool runs no test
  And the tool says why it refuses the run
  And the tool exits with a status above 1

  Examples:
    | request                                 |
    | the `aws` tier                          |
    | the `android` tier                      |
    | a test-name pattern after `--`, as `-t` |
```
