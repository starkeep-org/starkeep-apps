# STA-399 plan: apps fakes and device setup checks

This plan implements R1 to R15 of `requirements.md` in three independent slices. The planner wrote it on 2026-12-15 against branch head e433c9d.

## Problems

The numbers follow section "Problems" of `requirements.md`.

1. A reviewer confirmed a defect that the product does not have, because the web album fake answered a metadata write unlike the real local data server.
2. Members could not rename, re-cover or delete an album in web Photos for about five weeks, because the album tests' stand-in accepted a row that both real databases refuse.
3. On the phone, "Delete album" could leave a deleted album's public link live after a broken-off answer, and no screen test could produce that answer.
4. Two device-session setup mistakes, a snapshot taken while Photos ran and a restore into a folder that refused writes, looked like lost data for several minutes each.

Problem 2 is fixed for album rows (section "What already holds" of `requirements.md`). R1 to R4 close the remaining gap: the fake still answers unmodelled browser requests with an empty success, and nothing checks the modelled writes against the real server.

## Confirmed assumptions

Neither repository keeps a system constraints document, so each assumption stays here with its evidence (decision "Where confirmed assumptions live" in `decisions.md`). Each entry below would become a system constraint once a document exists.

- A1 holds, by source reading. `writeMetadata` in `starkeep-core/packages/common-data-api/src/common-records/routes.ts` writes through `ctx.records.putMetadata`, and the comment there says the store "also moves the record's `updated_at`". The same function answers 404 `{ error: "Record not found" }` for an unknown or deleted record. Verified: 2026-12-15, core at 9388948f. The conformance suite's metadata case (step 2) fails if the fact changes.
- A2 holds, by source reading. `addLabels` in the same file writes labels through `ctx.database.upsertLabels` and states that a label write does not touch `records.updated_at`. Core's `packages/storage-sqlite/__tests__/label-conformance.test.ts` › "does not touch the records table when a label is written" checks that the node watermarks stay unchanged. The cap of 32 values per key lives in `LABEL_VALUES_PER_KEY_MAX` of `packages/protocol-primitives/src/records/labels.ts`, and `addLabels` answers a refused plan with `{ error: "InvalidLabelWrite" }` and status 400 or 403. Verified: 2026-12-15. The conformance suite's label cases fail if either fact changes.
- A3 holds, by source reading. `installAppDirect` in `starkeep-core/e2e/src/lds.ts` posts a manifest to the data server's `/admin/apps/install` and returns an `LdsApp` whose `fetch` signs any path with the app's credential. `photos/e2e/photos-app.spec.ts` already uses it for `GET /data/records/:id/metadata/image`, and `createRecordWithBytes` of the same harness sends `POST /data/files` and `POST /data/records`. The browser's `/api/local-data/<path>` requests reach the same routes: `photos/src/routes/local-data.ts` forwards them to the data server with Photos' signature (`createDataProxyHandler`). A signed request to `/data/<path>` therefore observes what the browser path observes. Verified: 2026-12-15.
- A4 holds, by the Android documentation and the existing setup. `adb shell run-as <package>` runs a command as the app only when the installed build is debuggable, and `photos-mobile/maestro/README.md`, section "Running them", allows a debug build or a release build. The snapshot script must therefore refuse a non-debuggable build with a clear message (step 6). Step 9 probes it on the emulator. Probe on 2026-12-15, emulator `starkeep-a17` (toybox 0.8.13-android) with the debug build (`dumpsys package` flags `DEBUGGABLE`): `adb shell "run-as app.starkeep.photos true"` exits 0. No release build was installed, so the refusal of a release build rests on the stand-in test only.
- A5 holds, by the adb documentation. `adb exec-out` runs without the shell protocol, so the host sees no exit status from the device command, and a `tar` extraction that skips files reports success to the script. A file count and a byte total after the restore are the reliable check. Step 9 probes it on the emulator. Probe on 2026-12-15: `adb exec-out "run-as app.starkeep.photos false"` exits 0, and a run-as refusal reaches the host on standard output, where an earlier count read it as one empty file; the count now refuses any line that is not a file size. `adb exec-in` also returns before the device's `tar -x` ends: a count right after it read 15 of 85 files, and a snapshot moments later held all 85. The restore therefore streams through `adb shell -T`, which waits for the device command. A first restore that streamed the `.` entry gave the data folder the host's mode 755, after which run-as refused the app ("readable or writable by others: 40755") until Photos was reinstalled; the stream now holds only the folder's entries, and the stand-in models toybox tar's mode handling. Toybox `find -path … -prune -exec wc -c`, `tar --exclude` and `tar -x` behave as the script uses them (contingency C5 did not trigger). A folder made read-only with `run-as chmod 500` did not refuse the restore, because toybox tar gives the folder its archived mode before it writes; the refused-write check therefore rests on the stand-in test, and the emulator run checked only whole restores.
- A6 holds for the app's process model, by source reading; the emulator probe of step 9 must confirm the command. No manifest in `photos-mobile/` or its Android dependencies declares `android:process` (a search of `modules/` and `node_modules` AndroidManifest files on 2026-12-15 found none), so Photos' background tasks (`expo-background-task`, `expo-task-manager`) run in the app's one process. `pidof app.starkeep.photos` therefore reports Photos while the app or one of its tasks runs. Android keeps a backgrounded process cached after the member leaves Photos, so `pidof` also reports an idle cached process; the script treats that as running, and its message names `adb shell am force-stop <package>` as the way to stop it. Probe on 2026-12-15: right after a cold boot, before anyone opened Photos, `pidof app.starkeep.photos` reported process 6965, and the snapshot refused with that process ID. After `adb shell am force-stop app.starkeep.photos`, `pidof` exited 1 and the snapshot passed with files=85 bytes=12827485. A restore of that snapshot, a second snapshot and `compare` found the same files (contingency C6 did not trigger).

## Design

### Slice 1: the web album fake matches the real local data server (R1 to R4)

The fake's data-server part moves into a React-free module, `photos/__tests__/fake-data-plane.ts`, with one route table that both the signed path and the browser's `/api/local-data` path use. `album-fake-plane.tsx` keeps the page helpers, the public-link routes and `PhotosTables`, and delegates record, label, metadata and file-URL requests to the new module.

- One handler serves both paths. The real topology has one data server behind both paths (A3), so one table removes the drift between `signed` and `browserData`. The alternative, a separate 404 fallback in `browserData`, keeps two lists of modelled routes that can disagree again.
- An unmodelled request gets status 501 with `{ error: "UnmodelledRoute", detail: "the fake data plane has no <METHOD> <path>" }`, and the plane records the request in `plane.unmodelled`. Each album test file checks in `afterEach` that the list is empty. A status alone does not satisfy R1's "fails instead of passing": a test that expects an error message would pass on any error status. The alternative, throwing from `fetch`, turns the request into a network failure that the page handles as a lost connection, which a test can also pass on. 501 keeps the answer apart from the real 404 "Record not found".
- The fake models `POST /data/records/file-urls`, answering `{ urls: { <id>: { url } } }` as `getPhotoFileUrls` in `photos/src/lib/data-server-client.ts` reads it. A probe on 2026-12-15 instrumented `browserData` and ran the three album test files (59 passed, 12 expected failures): the only unmodelled browser request was this route, 60 times. Today's `{}` answer makes `Object.entries(result.urls)` throw inside the page, which the page swallows.
- The conformance suite is a Playwright spec, `photos/e2e/data-plane-conformance.spec.ts`, in tier 2. One case table, `photos/__tests__/data-plane-cases.ts`, runs against two planes with one interface: the real data server through `installAppDirect` and `createRecordWithBytes`, and the fake in process. Each case returns an outcome of status, `error`, `deduped` where present, and the record state that a later read returns (in the "updated after" list or not, and the record's album labels). The spec asserts `expect(fake).toEqual(real)` per case. The alternative, a golden file recorded from the real server and compared in tier 1, goes stale silently and needs a second run to refresh it. A live comparison in one run cannot go stale.
- The cases cover R2's six and the fake's label retraction (`POST /data/labels/retract`), because R4 asks for a case per modelled write. A tier-1 test in `photos/__tests__/fake-data-plane.test.ts` checks that every write route in the fake's table names a case in the case table, so R4 holds by a check rather than by a comment alone. The header of `fake-data-plane.ts` states the rule and names the spec.
- The spec installs Photos with its own manifest through `installAppDirect`, which re-posting makes idempotent, and seeds records from bytes unique to the run, so the shared stack's other specs never meet a deduplicated upload. The "updated after" case takes its cursor as Photos does, from the record's `updated_at` in a list answer.
- When a case differs, the fake changes to match the real server. The real server never changes to match the fake in this feature.
- `photos/e2e/README.md` gains a section that names the spec and says that a change to `fake-data-plane.ts` needs a tier-2 run (R3).

### Slice 2: screen tests meet a broken-off answer (R5 to R9)

- Web Photos' fake gains the cloud state `"cut"` and a one-shot `plane.cutNextAnswer(method)`. Under `"cut"`, every `/api/public-links` request runs Photos' route for real, so the change takes effect in the fake cloud, and the browser receives the route's status with a body that delivers its first bytes and then errors (`ReadableStream` with `enqueue` and `error(new TypeError("network error"))`). `cutNextAnswer` breaks only the next answer to a request with that method. PHOTOS-SHARE-380 needs the lasting state, because every read of the album's links breaks off. PHOTOS-SHARE-381 needs the one-shot, because the dialog reads the links again after a pause and must get a whole answer then. The alternative, the existing `gateway` hook, runs before the route, so the change never takes effect.
- The break sits between the browser and Photos' server, where the member's page meets it. A break between the data server and the cloud reaches the page as a 502, which the existing `"offline"` state already models.
- The existing hand-made stream break in `photos/__tests__/albums-on-a-computer.test.tsx` › "a link that the page has not seen yet" › "shows in the dialog after the list that follows its creation broke off" moves to `cutNextAnswer("GET")`. The two hand-made breaks of `/api/albums` and `/api/albums/:id` in `album-changes.test.tsx` stay, because R5 concerns public-link requests.
- On the phone, `photos-mobile/__ui_tests__/fake-link-cloud.ts` already offers `"cut"`; no fixture change is needed.
- The phone test "asks the same when the cloud's answer breaks off (PHOTOS-MOB-138)" moves to PHOTOS-MOB-380 and gains the link check, and a second test checks "Delete album". The spec agent's recommendation fits, because the test sets the `"cut"` state that PHOTOS-MOB-380 states and PHOTOS-MOB-138 does not.

### Slice 3: device setup checks (R10 to R15)

- One Bash script, `photos-mobile/scripts/device-data.sh`, offers `snapshot`, `restore` and `compare`. Bash matches `maestro/push-media.sh` and needs no new dependency. One script shares the argument parsing and the `adb` helpers; three scripts would need a sourced library for the same code.
- The script lives outside `photos-mobile/maestro/`, because the device-flow tier runs on every change under that folder and the script changes no flow. The README section of R15 lands in `photos-mobile/maestro/README.md` in step 9, which holds the emulator lock and runs the device flows once.
- Arguments: `--package` (or `PHOTOS_PACKAGE`, default `app.starkeep.photos` from `app.json`), `--device` (or `ANDROID_SERIAL`, passed as `adb -s`), and the snapshot folder as a required positional argument. The script holds no operator path (R15).
- `snapshot <folder>`: refuse an existing folder; check `run-as` (A4); check `pidof` up to `SNAPSHOT_RETRIES` times (default 5) with `SNAPSHOT_RETRY_DELAY` seconds between (default 3), and refuse with the process ID and the force-stop hint when it stays; count the files and their bytes on the device; copy the app's data folder except `cache` and `code_cache` with `adb exec-out run-as <package> tar -cf - …` and extract on the host; check `pidof` again and refuse when Photos ran during the copy; count the host copy, refuse when it differs from the device count; write `check.txt` with `files=`, `bytes=` and `passed=yes` (R10, R11).
- `restore <folder>`: refuse a snapshot without `passed=yes`; force-stop the app; stream the copy back with `adb exec-in run-as <package> tar -xf -`; count the files and bytes on the device; exit non-zero and print both counts when either differs (R12, A5).
- `compare <a> <b>`: refuse unless both folders carry `passed=yes`; then list each relative path with its size and content hash, and print the differences. Identical snapshots exit 0, and differences exit 1 with the list (R13).
- Device counts use `find <dirs> -type f` and `stat -c %s` under `run-as`; host counts use `find -type f` and `wc -c`, which behave the same on macOS and on CI's Ubuntu.
- The tests run the script from Vitest in `photos-mobile/__tests__/device-data.test.ts`, with a stand-in `adb` (`photos-mobile/__tests__/fake-adb.sh`) first on `PATH`. The stand-in serves a folder as the app's data, logs each call, and takes its behaviour from environment variables: a process ID per `pidof` call, a non-debuggable build, and files it drops during a restore. The alternative, Bats, adds a test framework that tier 1 does not run.

## Modules touched

- `photos/__tests__/fake-data-plane.ts` (new), `photos/__tests__/fake-data-plane.test.ts` (new), `photos/__tests__/data-plane-cases.ts` (new).
- `photos/__tests__/album-fake-plane.tsx`, `photos/__tests__/album-changes.test.tsx`, `photos/__tests__/albums-on-a-computer.test.tsx`, `photos/__tests__/albums-in-the-cloud.test.tsx`.
- `photos/e2e/data-plane-conformance.spec.ts` (new), `photos/e2e/README.md`.
- `photos-mobile/__ui_tests__/album-delete-offline.test.tsx`, `photos-mobile/__ui_tests__/link-actions.test.tsx`.
- `photos-mobile/scripts/device-data.sh` (new), `photos-mobile/__tests__/device-data.test.ts` (new), `photos-mobile/__tests__/fake-adb.sh` (new), `photos-mobile/maestro/README.md`.
- `scenarios/photos-mobile.md`, `scenarios/photos-sharing-and-cloud.md`: `# Test:` lines and result marks only.

No product code changes, unless a contingency below says otherwise.

## Test plan

### Scenario tests

| Scenario | Test | Tier |
| --- | --- | --- |
| PHOTOS-MOB-380 | `photos-mobile/__ui_tests__/album-delete-offline.test.tsx` › "a shared album deleted on a phone that can reach the cloud" › "keeps the album and its link on Keep album when the cloud's answer breaks off (PHOTOS-MOB-380)", the moved PHOTOS-MOB-138 test with a check that the fake cloud still holds the link and got no `DELETE` | unit (Jest) |
| PHOTOS-MOB-380 | same file › "deletes the album on Delete album when the cloud's answer breaks off (PHOTOS-MOB-380)" | unit (Jest) |
| PHOTOS-MOB-381 | `photos-mobile/__ui_tests__/link-actions.test.tsx` › "a link change whose answer breaks off" › one `it.each` row per Examples row: the message and "Try again" under `"cut"`, then the screen's result and the fake cloud's link count after "Try again" under `"good"` | unit (Jest) |
| PHOTOS-SHARE-380 | `photos/__tests__/albums-on-a-computer.test.tsx` › "deleting an album while the cloud's answer about its links breaks off" › "keeps the album and its link on Keep album (PHOTOS-SHARE-380)" and "deletes the album on Delete album (PHOTOS-SHARE-380)", under `plane.cloud = "cut"` | unit (Vitest) |
| PHOTOS-SHARE-381 | `photos/__tests__/albums-on-a-computer.test.tsx` › "a link change whose answer breaks off" › one `it.each` row per Examples row, with `plane.cutNextAnswer(<method>)` | unit (Vitest) |

PHOTOS-MOB-138 loses its third `# Test:` line, and PHOTOS-MOB-380 carries both of its tests. PHOTOS-MOB-380's `# Note:` about the move goes once the move lands. The web scenarios carry `@local @cloud`; the tests render the computer page, and cloud Photos uses the same `albums-client.ts`, so each web scenario gets a `# Coverage: partial` line that names the cloud page as untested, as PHOTOS-SHARE-074's tests do today.

### Further tests

- R1: `fake-data-plane.test.ts` › an unmodelled browser request and an unmodelled signed request each answer 501 with the method and the path, and land in `plane.unmodelled`.
- R1: each album test file's `afterEach` asserts `plane.unmodelled` is empty, so every existing album test guards R1.
- R2: `data-plane-conformance.spec.ts`, one test per case: metadata write moves `updated_at`; label write keeps `updated_at`; a 33rd value fails whole with `InvalidLabelWrite`; repeated bytes answer `deduped: true` with the existing record; metadata write to an unknown record answers "not found"; label write to an unknown record matches the real answer; label retraction removes the value and keeps `updated_at`.
- R4: `fake-data-plane.test.ts` › every write route in the fake's table has a conformance case.
- R5: `fake-data-plane.test.ts` or a short test beside `album-fake-plane.tsx` › under `"cut"` a link request creates the link in the fake cloud and its body read rejects after partial bytes; `cutNextAnswer` breaks one answer only.
- R10: `device-data.test.ts` › refuses when Photos runs on every check, naming the process ID; succeeds when Photos stops within the retries; refuses when Photos ran during the copy; refuses a non-debuggable build; refuses an existing snapshot folder.
- R11: `device-data.test.ts` › `check.txt` holds the file count and byte total of the stand-in's data; a host copy that differs from the device count refuses.
- R12: `device-data.test.ts` › a restore whose device count or bytes differ exits non-zero and prints both counts; a whole restore exits 0; a snapshot without `passed=yes` refuses.
- R13: `device-data.test.ts` › compare refuses when either snapshot lacks `passed=yes`; identical snapshots exit 0; a changed file exits 1 and names the file.
- R15: `device-data.test.ts` › the script passes `--device` as `adb -s` and uses `--package`; a missing folder argument prints the usage and exits non-zero.
- A4 to A6 on the emulator (step 9): a snapshot, restore and compare round trip on the debug build; a snapshot refused while Photos runs; a restore into a folder made read-only through `run-as chmod` that the count catches.

### Removed or narrowed behaviour

- The fake's empty success for unmodelled browser requests goes away. The 2026-12-15 probe found one route that the existing album tests reach, `POST /data/records/file-urls`, and step 1 models it. No scenario states the fake's behaviour.
- The PHOTOS-MOB-138 test of a broken-off answer moves to PHOTOS-MOB-380 (step 5). PHOTOS-MOB-138's statement about a busy cloud keeps its two tests.
- The hand-made stream break in the "a link that the page has not seen yet" test moves to the fixture state (step 3), with the same assertions.

## Steps

Each step is one commit, `STA-399: <summary>`. The slices are independent; within a slice the steps run in order.

### Slice 1

1. Move the fake's data-server part into `photos/__tests__/fake-data-plane.ts`, with one route table for both paths, the 501 answer, `plane.unmodelled`, and `POST /data/records/file-urls`. Add the `afterEach` guard to the three album test files and the R1 tests. Run tier 1 and integration.
2. Add `photos/__tests__/data-plane-cases.ts` and `photos/e2e/data-plane-conformance.spec.ts`, the R4 table check, the header rule, and the `photos/e2e/README.md` section. Change the fake where a case differs. Run tier 1, `pnpm --filter photos-web typecheck:e2e` and tier 2.

### Slice 2

3. Add the `"cut"` state and `cutNextAnswer` to the web fake, with the R5 test, and move the hand-made public-link break to the fixture. Run tier 1.
4. Add the PHOTOS-SHARE-380 and PHOTOS-SHARE-381 tests and their `# Test:` and `# Coverage:` lines; run `pnpm scenario-marks unit`. Run tier 1 and the scenario checker.
5. Move the broken-off test to PHOTOS-MOB-380, add the "Delete album" test and the PHOTOS-MOB-381 tests, and update the `# Test:` lines; run `pnpm scenario-marks unit`. Run tier 1 and the scenario checker.

### Slice 3

6. Add `photos-mobile/scripts/device-data.sh` with argument parsing and `snapshot`, `fake-adb.sh`, and the R10, R11 and R15 tests. Run tier 1.
7. Add `restore` and the R12 tests. Run tier 1.
8. Add `compare` and the R13 tests. Run tier 1.
9. Under the emulator lock: run the round trip and the refusals of section "Further tests" on the emulator's debug build, fix what the probe finds, add the R15 section to `photos-mobile/maestro/README.md`, and run `pnpm --filter photos-mobile test:device` once. Record the probe output for A4 to A6 in this plan's section "Confirmed assumptions". Run tier 1.

## Test tiers by slice

The tiers follow `skill-profiles/test-changes.md`, section "Tiers".

- Slice 1 runs tier 1, integration and tier 2. The conformance spec lives in tier 2, and the fake is Photos web test code. Tier 3 does not apply, because no cloud behaviour changes.
- Slice 2 runs tier 1 and integration. Tier 2 does not apply, because the slice changes test code only and no Photos web code or data flow. A contingency that changes Photos web code adds tier 2.
- Slice 3 runs tier 1 for steps 6 to 8. Step 9 alone needs the emulator lock: it runs the A4 to A6 probe and the device flows, because it changes `photos-mobile/maestro/README.md`.

## Invariants the design touches

No system constraints document lists invariants. The design keeps these rules of the project:

- Tests assert intended behaviour only. A conformance case that shows a real-server defect uses `it.fails` over the intended answer with the defect's ticket; a new screen test that fails follows contingency C4.
- The answered question Q116 sets the "Delete anyway?" choice. The tests of PHOTOS-MOB-380 and PHOTOS-SHARE-380 assert that choice and nothing beyond it.
- Committed code holds no `link:` path into starkeep-core (`pnpm check:links`). The conformance spec reaches core only through the harness that `scripts/link-core-harness.mjs` links before each e2e command.
- The repository holds no operator path (R15). The scripts read every machine-specific value from arguments or the environment.
- A restore overwrites Photos' data on the named device. The script acts only on the device that `adb -s` names, or the one device adb sees, and adb refuses on its own when several devices are attached without a serial.

## Corner conditions

No corner-condition list exists. The sweep covers the conditions of `requirements.md` and the ones the design meets:

- A test double that answers success for an unmodelled request: steps 1 and 2 with the 501 answer, the `afterEach` guard and the conformance suite.
- A broken-off answer after the change took effect: steps 3 to 5.
- Two writes in one millisecond: the real server orders by its clock, while the "updated after" cursor is an ISO time. The metadata case reads its cursor from a list answer before the write and writes once, as Photos does; the conformance case would show a mismatch as a failure. Excluded beyond that: Photos' refresh path is not in this feature.
- Deduplication across the shared tier-2 stack: the spec seeds bytes unique to the run (step 2).
- A retry after a change that took effect: PHOTOS-MOB-381's rows assert one link after "Try again" (step 5).
- A date that crosses midnight: the PHOTOS-SHARE-381 lifetime row computes the expected date from the same clock the page reads (step 4).
- An idle cached process: the snapshot refuses it as running and names the force-stop (step 6, A6).
- A release build: the snapshot refuses it, because `run-as` fails (step 6, A4).
- An empty data folder: a snapshot of zero files passes with `files=0`; a test covers it (step 6).
- A file name with a newline: excluded, because Photos writes no such names in its data folder, and the counts stay correct even then.
- A device that goes offline midway: `set -euo pipefail` makes each failed `adb` call refuse, and the counts catch a silent loss (steps 6 and 7).

## Contingencies

- C1. Trigger: the conformance spec's install conflicts with `photos-app.spec.ts` or `photos-platform.spec.ts` on the shared stack. Action: move the case runner into `photos-app.spec.ts` after its install test, which already holds `photosApp`.
- C2. Trigger: a conformance case shows a fake that differs from the real server. Action: change the fake to the real answer in step 2. When the real answer is itself a defect, ask the coordinator for a starkeep-core ticket and mark the case `it.fails` with it.
- C3. Trigger: after step 1, an existing test reaches another unmodelled route. Action: model the route as the real server answers it, with a conformance case when the route writes. Never restore the empty success.
- C4. Trigger: a new screen test of slice 2 fails on the scenario's intended behaviour. Action: confirm the defect against the code, add the `# Defect:` entry by the `write-scenarios` skill, ask the coordinator for a ticket, and mark the test `it.fails` with the ticket (decision "Defects the new tests find" in `decisions.md`). One candidate: `call` in `photos/src/lib/albums-client.ts` turns a broken-off body into `null`, so `createPublicLink` and `updatePublicLink` throw a `TypeError` on `.link`; the existing re-read after a pause may still show the link.
- C5. Trigger: the emulator probe shows that toybox lacks `stat -c`, `find` or `tar` as used. Action: switch the device count to `wc -c` per file or `ls -lR`, and the copy to `adb shell run-as … tar` with base64, and update the stand-in to match.
- C6. Trigger: `pidof` misses Photos while a background task runs. Action: match `ps -A -o PID,NAME` lines that start with the package name, which also covers a `:`-suffixed process.
- C7. Trigger: no starkeep-core checkout with dependencies is available for tier 2. Action: report step 2 blocked; slices 2 and 3 continue.

## Architecture questions

None. The plan adds no package, dependency, service, table, protocol or pattern across modules.

## Owner questions

None. Every choice concerns test code or tooling that no member sees, and `decisions.md` logs each one.
