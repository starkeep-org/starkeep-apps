Reviewed head: a1529401194836e375955c82840d940812a19f66

# STA-399 review A, step 5

Reviewer A (`rev-a-399`) reviewed `origin/main...a152940` with the `write-self-code-review` skill in autonomous mode and the `write-scenarios` skill. The review packet ran as `node ~/.claude/skills/feature-pipeline-coordinator/scripts/review-packet.mjs pipeline/sta-399 --base origin/main --scenarios scenarios`. Neither repository keeps a system constraints document, so the packet ran without `--constraints`.

## Problems found

1. The album files' guard against unmodelled requests did not cover the 12 `it.fails` tests. Vitest turns an `afterEach` error of an `it.fails` test into the expected failure, so such a test could fail on a test-setup reason and still count as the defect it names. Fixed.
2. The conformance cases' "updated after" check could not fail. The cases read the list from the record's own `updated_at`, and the read includes that millisecond, so every case saw the record listed. Fixed; a tier-2 run is owed.
3. The device script read an adb failure as "Photos stopped". A device that went away before the check after the copy left a snapshot with a passed check that nobody had confirmed. The stand-in adb modelled no adb failure at all. Fixed.
4. The test "takes the device from ANDROID_SERIAL" passed on an empty call log. Fixed.
5. The decision log did not explain one departure from the plan's test plan: the emulator probe of a restore into a folder that refuses writes did not happen. Fixed with a decision entry.

## 1. Problems

No concerns. The requirements state each problem as the developer-operator observed it, and each problem cites its evidence: the friction log entries, STA-377, STA-366's review and commit a110e50. Section "What already holds" of `requirements.md` checks each criterion against the code first, as the owner asked.

## 2. Functional changes

No concerns. The change touches test fixtures, screen tests, a device script and documents, and no product code. The 18 entries of `decisions.md` concern test code, test tooling or scenario layout. None of them changes what a user can do or see, decides which data the system keeps, or touches a contract with another system, so none meets a condition of section "Owner questions" of the `development-process` skill.

## 3. Design

The design follows the plan's section "Design", with the departures that `decisions.md` logs: the device count by `wc -c`, the restore through `adb shell -T` without the `.` entry, fixed-name tests in place of `it.each`, the conditional `cutNextAnswer`, the inclusive "updated after" read, and the routes the fake models beyond the plan. The brief's checks hold as follows.

- The fake answers 501 `UnmodelledRoute` for every request that no route models, on the signed path (`FakePlane.signed` passes every path but `/app-data/db/` and `/data/public-shares` to `FakeDataPlane.fetch`, and an unmatched public-share request falls through to it) and on the browser path (`browserFetch` ends in `unmodelledAnswer`). `/app-data/db/` requests run the platform's own applier, which answers an unsupported method as the real server does.
- The `afterEach` guard failed every plain test that hit an unmodelled route, but not an `it.fails` test (problem 1). A probe added an `it.fails` test that only fetched `/api/nothing-here`: the run reported "1 expected fail" and passed. Vitest 5.0.5's runner (`run.BPv-BBRv.js`, the `test.fails` block after the hooks) flips every failure but a syntax error, hook errors included.
- The tier-2 spec runs each case of `CASES` against the real server and then against a fresh `FakeDataPlane` with the same tag, and asserts `toMatchObject(intended)` on the real outcome and `toEqual(real)` on the fake's. Tier 1 runs the same cases on the fake against the intended outcome.
- The conformance cases measured `listedAfterCursor` with the record's own `updated_at` as the cursor (problem 2). A probe ran the four record cases on the fake: each reported `listed: true`, the three label cases with `moved: false` as well.
- The PHOTOS-SHARE-025 test fails on STA-267 and not on its setup. A probe ran the test without `.fails`: it failed only on `expected [ 'a' ] to deeply equal [ 'a', 'sunset' ]`, with no unmodelled request. A second probe moved "sunset"'s `updated_at` along with its label change, as a fix of STA-267 would, and the test passed. The added record "newest" therefore removes only the inclusive read's chance return of "sunset".
- The moved PHOTOS-MOB-138 test keeps both of its assertions, the question and the kept album, and adds the link check and the absence of a `DELETE`.
- `device-data.sh` refuses a snapshot while `pidof` names a process, before and after the copy, and refuses a restore whose file count or byte total differs from `check.txt`. `photos_pid` ended in `|| true` on the host, so adb's own failure ("adb: device offline", exit 1) read as "no process" (problem 3). `fake-adb.sh` modelled `run-as` refusals, the `exec-out` exit status and toybox tar's mode handling, but no adb failure.

## 4. Tests

- The test "takes the device from ANDROID_SERIAL" asserted `calls().every(...)`, which holds on an empty log (problem 4).
- The plan's step 9 named a restore into a folder made read-only through `run-as chmod`. Section "Confirmed assumptions" of `plan.md`, A5, records why the emulator could not stage it, but `decisions.md` held no entry for the departure (problem 5).
- The other tests of section "Test plan" exist and assert what the plan names. The release-build refusal rests on the stand-in, as A4 records.

## 5. Simplicity

No concerns. The fix for problem 1 replaces the three files' repeated guard lines by one helper, `failOnUnmodelledRequests` in `album-fake-plane.tsx`.

## 6. Scenarios

- The project's checker copy, `pnpm check:scenarios`, reports 484 scenarios and 0 errors on the reviewed head.
- PHOTOS-MOB-380, PHOTOS-MOB-381, PHOTOS-SHARE-380 and PHOTOS-SHARE-381 follow sections "Point of view", "Intended behaviour" and "Granularity and ownership" of the standard. Each cited test asserts the outcome its row states, and the `# Coverage: partial.` lines name what no test opens.
- The skill's newer checker, which the packet runs with `--known-reds --diff`, reports two errors. Section "Declined" answers both.

## Strings

The packet lists 33 added strings of four or more words. The messages of `photos-mobile/scripts/device-data.sh` reach only the developer-operator who runs the script in a device session; no member, visitor or local operator sees them, so the UI copy rules do not apply. Each message names the failed check and the next action. The strings of `scenarios/test-states.json` are test names. The added messages of this review's fixes follow the same pattern.

## Fixed

- Problem 1, commit 08d5f45. `failOnUnmodelledRequests` fails a plain test in `afterEach`, and collects the unmodelled requests of an `it.fails` test for an `afterAll` check, which Vitest never flips. The probe test then failed the file with "expected failures that reached a request the fake does not model". The alternatives lose: an error class that Vitest exempts from the flip relies on a private runner detail, and dropping `it.fails` breaks the rule that tests assert intended behaviour only.
- Problem 2, commit 0da04fa. `stateOf` reads the list from one millisecond past the record's `updated_at` before the write. On the fake, the metadata case then reports `listed: true` and the three label cases `listed: false`. A cursor from a second, newer record would follow Photos more closely, but needs another seeded record per case and still meets the same millisecond. Dropping the field would leave R2's "the next updated-after read returns the record" unchecked. The real server's side needs a tier-2 run.
- Problem 3, commit 0d44dab. `photos_pid` sends `pidof <package> || true`, so the device ends `pidof`'s exit 1, and an adb failure fails the call and the script. A new test takes the device away at the check after the copy; the test failed before the fix with exit status 0 and passes after it. `fake-adb.sh` gains `FAKE_ADB_OFFLINE_FROM`, which answers "adb: device offline" with exit status 1, and a trailing `|| true` in a `shell` command; its garbled header line is fixed. Parsing adb's error text would break on adb's changing wording, and an `adb get-state` before each `pidof` adds a call and a race. No emulator ran the changed device command; toybox `sh` runs `a || true` as every POSIX shell does.
- Problem 4, commit eaea1c4. The test also asserts a non-empty call log.
- Problem 5, in this review's commit. `decisions.md` gains the entry "The refused-write probe the emulator could not stage".

## Declined

- The newer checker's `diff-mark-kept` error on PHOTOS-MOB-138 asks for "not run yet", because the scenario lost one `# Test:` line. The project's copy of the checker governs this repository until an upgrade replaces it, and that copy passes. The two remaining cited tests did not change, and the marks tool writes the line; a hand-written "not run yet" would break "never edit a mark the tool writes" and discard a true mark. The next unit run through `pnpm scenario-marks unit` settles the mark.
- The newer checker's `known-red-defect` error names `scripts/vitest-marker-reporter.mjs`, which this branch does not change. The file is the marks tool's reporter, which reads `test.options.fails`, not a test with an expected failure. A friction entry reports the false positive.

## For the user

None.

## Test runs

- `pnpm --filter photos-web exec vitest run --project unit` on the four album test files, after fix 1 and before its commit: 82 passed, 12 expected failures.
- `pnpm --filter photos-web exec vitest run --project unit __tests__/fake-data-plane.test.ts` after fix 2: 17 passed. `pnpm --filter photos-web typecheck:e2e`: exit 0.
- `pnpm --filter photos-mobile exec vitest run __tests__/device-data.test.ts`: 1 failed, 20 passed before fix 3; 21 passed after it.
- `pnpm check:links && pnpm typecheck && pnpm scenario-marks unit` on eaea1c4, the last fix: links and typecheck clean; unit tier 2630 passed, 0 failed, 5 skipped; 0 marks changed. `pnpm check:scenarios` afterwards: 484 scenarios, 0 errors.
- Owed: tier 2, `pnpm --filter photos-web test:e2e data-plane-conformance`, for fix 2.
