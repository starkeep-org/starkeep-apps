Reviewed head: 5aec49bcb8dfbdcde74d17e6df0e59761aa845bf

# STA-399 review B, step 6

Reviewer B (`rev-b-399`) reviewed `origin/main...5aec49b` with the `write-self-code-review` skill in autonomous mode and the `write-scenarios` skill. The review read the code first and `review-1.md` afterwards, and gave extra attention to Reviewer A's commits 08d5f45, 0da04fa, 0d44dab and eaea1c4. Neither repository keeps a system constraints document, so no invariant list applied.

## Problems found

1. The fake adb answered a lost device in one form for every mode. Real adb 37 answers `adb shell` with "adb: <error>" and exit status 1, but `adb exec-out` with "error: <error>" and exit status 255. No test took the device away during the copy, which the plan's corner condition "A device that goes offline midway" names. Fixed.
2. No conformance case checked the fake's inclusive "updated after" read any more. Commit 0da04fa moved the cases' cursor one millisecond past the record's time, so a fake with an exclusive read passed every case. The fake's header states the rule, and the PHOTOS-SHARE-025 test's setup relies on it. Fixed.
3. Commit 02440a7 rewrapped a dozen existing lines of `photos-mobile/__ui_tests__/link-actions.test.tsx` at 80 columns. The repository asks for no such format, and the rest of the file does not follow it. Fixed.
4. The "Replace link" row of PHOTOS-SHARE-381 left out the confirmation that web Photos asks for. Fixed.

## Earlier findings

- Review A, problem 1 (the guard skipped `it.fails` tests): resolved. A probe file with two `it.fails` tests, one that reached `PUT /data/nothing` and one that did not, failed the file in `afterAll` with only the first test named, and Vitest still counted both tests as expected failures. Section "Design" below argues why the guard cannot fail a correct expected failure.
- Review A, problem 2 (the "updated after" check could not fail): resolved for the metadata case. The tier-2 run on 5aec49b passed all seven cases. Problem 2 of this review restores the check that the fix removed.
- Review A, problem 3 (an adb failure read as "Photos stopped"): resolved. `photos_pid` lets only the device's `|| true` end `pidof`'s status, so an adb failure fails the script. Problem 1 of this review corrects the stand-in's answer for `exec-out`.
- Review A, problem 4 (the ANDROID_SERIAL test passed on an empty log): resolved. The test asserts a non-empty call log.
- Review A, problem 5 (the missing decision entry): resolved. `decisions.md` holds "The refused-write probe the emulator could not stage".

## 1. Problems

No concerns. The requirements state each problem as the developer-operator observed it, with its evidence.

## 2. Functional changes

No concerns. The change touches test fixtures, screen tests, a device script, documents and scenario lines, and no product code. All 18 entries of `decisions.md` concern test code, test tooling or scenario layout. None of them changes what a user can do or see, which data the system keeps, or a contract with another system. No entry meets a condition of section "Owner questions" of the `development-process` skill.

## 3. Design

The code follows the plan's sections "Design" and "Test plan". `decisions.md` logs each departure: the count by `wc -c`, the restore through `adb shell -T`, fixed-name tests in place of `it.each`, the conditional `cutNextAnswer`, the inclusive read, and the extra routes the fake models. R1 to R15 each have their code and test.

- The guard of 08d5f45 cannot turn a correct `it.fails` test into a false failure. The guard fails the file only for a request that no route models. Such a request gets a 501 from the fake, so the expected failure may rest on the fake rather than on the defect. The test would also stay red after the defect's fix. Contingency C3 of the plan models the route in that case. Each test builds its own plane in `beforeEach`, so one test's requests never land in another test's list.
- The fake adb's lost-device answer did not match real adb for `exec-out` (problem 1). A probe against the running adb server, version 37.0.3, used a serial that names no device and touched no emulator. `adb -s <none> shell "pidof x || true"` printed "adb: device '<none>' not found" and exited 1. `adb -s <none> exec-out …` printed "error: device '<none>' not found" and exited 255. The script refused in both forms, because `set -o pipefail` passes any non-zero status on. The fake still claimed "exit status 1" for every call, and no test reached the copy's own failure.
- The device script holds no operator path. Every device command runs through `run-as` on the device that `--device` or `ANDROID_SERIAL` names.
- No credential, signing capability or privileged route changes. The reachability pass does not apply.

## 4. Tests

- After 0da04fa, no case read the list at the record's own time (problem 2). A fake whose read excluded the cursor's millisecond passed all seven cases on the fake. The same fake now fails the metadata and label cases in tier 1.
- The other tests of section "Test plan" exist and assert what the plan names.
- `scenarios/run-log.md` held no tier-2 row of this branch before this review. The full tier-2 suite with the conformance spec beside the other specs (contingency C1) runs at step 7.

## 5. Simplicity

The rewrap of existing lines in `link-actions.test.tsx` changed no behaviour and hid the new tests in the diff (problem 3). No other concerns.

## 6. Scenarios

- `pnpm check:scenarios` reports 484 scenarios and 0 errors on 5aec49b and after the fixes.
- PHOTOS-MOB-380, PHOTOS-MOB-381, PHOTOS-SHARE-380 and PHOTOS-SHARE-381 keep one actor's point of view and state intended behaviour. Each cited test asserts the outcome of its row, and the `# Coverage: partial.` lines name what no test opens.
- The "Replace link" row of PHOTOS-SHARE-381 said "presses "Replace link"" (problem 4). `public-link-dialog.tsx` asks "Replace the link? …" first, and the other web scenarios of the action say "and confirms".

## Strings

This review adds two lines that the stand-in adb prints, "adb: device offline" and "error: device offline". Only the device script's tests read them, so no UI copy rule applies.

## Fixed

- Problem 1, commit 2462963. The fake answers `exec-out` with "error: device offline" and exit status 255, and `shell` as before. A new test takes the device away at the copy and checks that the snapshot refuses without a passed check. The test failed before the fix on the message and passes after it. The alternative, a fake that prints no message at all, would hide which call failed.
- Problem 2, commit 46f648a. `stateOf` also reads the list from the record's own `updated_at`, and the label case states that the record comes back. A fake with an exclusive read fails two cases in tier 1, and the restored fake passes all 17 tests of `fake-data-plane.test.ts`. The alternative, a separate case for the read alone, would seed one more record per run for a check that every case can make.
- Problem 3, commit b23c947. The file now differs from main by its header and the new tests only. All 18 tests of the file pass.
- Problem 4, commit 4266f33. The row reads "presses "Replace link" and confirms".

## Declined

- A metadata write in the same millisecond as the record's creation would leave the real `updated_at` unchanged, because the server renders only the wall time of its clock. The fake's clock always moves on by one millisecond. Two HTTP round trips separate the record's creation from the case's write, and the case took 37 ms in the tier-2 run. A wait for the next millisecond would guard a sequence that no run has shown, and a failure would name the real outcome, never pass falsely.

## For the user

None.

## Test runs

- `STARKEEP_CORE_DIR=~/projects/starkeep/starkeep-core-main pnpm scenario-marks e2e --filter photos-web --workers 2 -- data-plane-conformance` on 5aec49b, core main 9388948f: 7 passed, 0 failed, 0 skipped; 0 marks changed.
- `pnpm --filter photos-mobile exec vitest run __tests__/device-data.test.ts`: the new test failed before fix 1, and 22 passed after it.
- `pnpm --filter photos-web exec vitest run --project unit __tests__/fake-data-plane.test.ts`: 2 failed with an exclusive read in the fake, and 17 passed with the branch's fake.
- `pnpm --filter photos-mobile exec jest __ui_tests__/link-actions.test.tsx` after fix 3: 18 passed.
- On 4266f33, the last fix: the same tier-2 command, 7 passed, 0 failed, 0 skipped; `pnpm check:links`, `pnpm typecheck` and `pnpm --filter photos-web typecheck:e2e`, each exit 0; `pnpm scenario-marks unit --workers 2`, 2631 passed, 0 failed, 5 skipped, 0 marks changed; `pnpm check:scenarios`, 484 scenarios and 0 errors. No fix touches `photos/__tests__/integration/`, so the integration tier did not run.
