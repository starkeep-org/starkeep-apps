Reviewed head: 1e664bc44194255364fed1fda9bd4197cf1b286e

# STA-399 review C, step 6

Reviewer C (`rev-c-399`) reviewed Reviewer B's commits 2462963, 46f648a, b23c947 and 4266f33, and the documents of 1e664bc, with the `write-self-code-review` skill in autonomous mode and the `write-scenarios` skill. The review read the code of each commit first, then the plan's sections "Design" and "Test plan", and `review-1.md` and `review-2.md` last. Neither repository keeps a system constraints document, so no invariant list applied.

## Problems found

The review found no problem in Reviewer B's commits. Each commit does what its message states, and a mutation of each fixed fake shows that the new checks fail without the fix.

One problem lies outside the review's scope, in section "Outside this review's scope".

## 1. Problems

No concerns. Each of Reviewer B's four problems names a failure that a test or a probe shows: a stand-in answer unlike adb's, a fake rule that no case checked, a diff that hid the new tests, and a scenario row that left out a confirmation.

## 2. Functional changes

No concerns. The four commits change test fixtures, one test file's layout and one scenario row, and no product code. Reviewer B logged no decision entry, and none was owed: the stand-in's exit status and the extra list read are test-code choices that no condition of section "Owner questions" of the `development-process` skill covers.

## 3. Design

No concerns.

- The fake adb now checks for a lost device after it parses `-s` and the mode, and answers `shell` with "adb: device offline" and exit status 1, and every other mode with "error: device offline" and exit status 255. The device script calls adb only with `shell` and `exec-out` (`photos-mobile/scripts/device-data.sh`, `adb_cmd`), so no other mode reaches the new branch. The script runs under `set -euo pipefail`, so either status ends the copy's pipeline and the script. Reviewer B's probe used a serial that names no device rather than a device that went away. Both cases fail in adb's connection step, and only the error text differs, which no part of the script reads.
- `stateOf` in `photos/__tests__/data-plane-cases.ts` adds a second list read from the record's own `updated_at`. After a write that moves `updated_at`, the read returns the record under either rule, so only the label and retraction cases can tell an inclusive read from an exclusive one. The label case states `listedAtOwnTime: true`, and tier 2 compares the whole outcome of every case with `toEqual`, so the retraction and 33rd-value cases check the field against the real server as well.
- The new field's doc comment and the fake's own comment in `fake-data-plane.ts`, `FakeDataPlane.list`, state the same millisecond rule.

## 4. Tests

No concerns.

- The test "refuses when the device goes away during the copy, and leaves no passed check" in `photos-mobile/__tests__/device-data.test.ts` asserts that the copy was the script's last adb call. The assertion shows that the script stopped at the copy's own failure, not at the `pidof` check after it. With the fake's old answer restored, only the message assertion failed (run below), so the script's refusal holds under either adb form, and the message assertion pins the stand-in's fidelity.
- With the fake data plane's read made exclusive (`>` for `>=` in `FakeDataPlane.list`), the metadata and label cases of `fake-data-plane.test.ts` failed, as commit 46f648a states (run below).

## 5. Simplicity

No concerns. Commit b23c947 leaves `photos-mobile/__ui_tests__/link-actions.test.tsx` differing from main only by its header and the PHOTOS-MOB-381 tests (`git diff origin/main` on the file).

## 6. Scenarios

- `pnpm check:scenarios` reports 484 scenarios and 0 errors on 1e664bc.
- The "Replace link" row of PHOTOS-SHARE-381 now reads "presses "Replace link" and confirms". `albums-on-a-computer.test.tsx` stubs `confirm` to answer yes for every test, and `public-link-dialog.tsx` asks "Replace the link? …" before the replacement, so the cited test runs the confirmation that the row names. The row now matches PHOTOS-MOB-381's row and the Stop sharing row.
- The device script's refusals have no scenarios, by the step-1 decision "Which requirements get scenarios". The new test needs none.

## Strings

Reviewer B's commits add two lines that the stand-in adb prints, "adb: device offline" and "error: device offline". Only the device script's tests read them, so no user sees them and no UI copy rule applies.

## Fixed

None.

## Declined

None.

## For the user

None.

## Outside this review's scope

The skill's checker, `node ~/.claude/skills/write-scenarios/scripts/check-scenarios.mjs scenarios --questions --feature-questions pipeline --diff origin/main`, reports one error on 1e664bc: `scenarios/photos-mobile.md`, PHOTOS-MOB-138, "The test lines of [PHOTOS-MOB-138] changed, and the mark names the run before the change; write "not run yet". [diff-mark-kept]". The branch removed the scenario's third `# Test:` line when the broken-off test moved to PHOTOS-MOB-380, and the mark still names main's run on de81404. The repository's checker copy has no `--diff` flag, so `pnpm check:scenarios` cannot show the error. The change came before Reviewer B's commits, so this review leaves it to step 7: reset the mark to `# Result: not run yet` and let the next unit run through `pnpm scenario-marks unit` write the new mark.

## Test runs

- `pnpm scenario-marks unit --workers 2` on 1e664bc: 2631 passed, 0 failed, 5 skipped; 0 marks changed.
- `pnpm check:scenarios` on 1e664bc: 484 scenarios, 0 errors.
- `node ~/.claude/skills/write-scenarios/scripts/check-scenarios.mjs scenarios --questions --feature-questions pipeline --diff origin/main` on 1e664bc: 1 error, the PHOTOS-MOB-138 mark above.
- `pnpm --filter photos-web exec vitest run --project unit --maxWorkers=2 __tests__/fake-data-plane.test.ts` with the fake's read made exclusive, uncommitted and reverted: 2 failed (the metadata and label cases), 15 passed.
- `pnpm --filter @starkeep/photos-mobile exec vitest run --maxWorkers=2 __tests__/device-data.test.ts` with the fake adb's old `exec-out` answer, uncommitted and reverted: 1 failed ("expected 'adb: device offline\n' to contain 'error: device offline'"), 21 passed.
- Tier 2 did not run, because this review changed no fake and no conformance case.
