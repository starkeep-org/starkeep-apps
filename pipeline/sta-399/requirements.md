# STA-399 requirements: apps fakes and device setup checks

The owner asked on 2026-12-14 for three changes that tell a product defect apart from a test setup mistake: check the web album fake against the real local data server (H1), let screen tests meet a broken-off answer (H2), and check device setup before anyone judges data loss (H3). The changes belong in test fixtures and device scripts. General review instructions stay unchanged.

## Problems

1. A reviewer confirmed a defect that the product does not have. The web album tests' fake data server answered a metadata write with an empty success, while the real local data server moves the record's update time. An implementer and a reviewer both counted PHOTOS-SHARE-015 as failing; one browser run against the real local stack disproved the defect in about a minute. The person affected is the developer-operator, who pays for the extra fix and review cycle. Evidence: the operator's friction log, entry of 2026-12-11 17:27 for STA-359; commit 35a5747 then taught the fake the metadata write.
2. Members could not rename an album, set its cover or delete it in web Photos for about five weeks (STA-377). The album tests ran against a stand-in that accepted a partial album row, which both real databases refuse, so four reviews of starkeep-org/starkeep-apps#93 passed the broken actions. Evidence: STA-377; the operator's friction log, entry of 2026-12-11 23:10.
3. On the phone, "Delete album" could delete an album and leave its public link live when the cloud's answer about the album's links broke off. The link client's unit test covered the broken-off answer, but the screen tests' fake cloud could not produce one, so no test showed what the screen did next. A visitor could still open the deleted album's link. Evidence: the operator's friction log, entry of 2026-12-11 21:30; STA-366 review 3 and commit a110e50.
4. During a device session, two setup mistakes looked like lost data for several minutes each: a snapshot of Photos' files taken while the app ran a background task, and a restore into a folder that refused writes. The person affected is whoever runs a device session and judges whether an upgrade loses data. Evidence: the operator's friction log, entry of 2026-12-12 for the STA-295 device session. The checks that caught both mistakes exist only as scripts on the operator's machine, outside the repository.

## What already holds

The owner asked to check each criterion against the code before proposing a change. The branch starts at ee2e603.

- Problem 2 is fixed for album rows. `photos/__tests__/photos-tables.ts` runs every `/app-data/db/<table>` request through the platform's own SQLite applier, with the tables from Photos' manifest (commit 2b0d5e9). A partial row fails there as in the product. No requirement below repeats that work.
- The fake's metadata write moves the record's update time (`browserData` in `photos/__tests__/album-fake-plane.tsx`, commit 35a5747). Nothing checks that behaviour against the real data server, and the fake still answers every other browser request that it does not model with an empty success (`return Response.json({})` at the end of `browserData`).
- The fake's signed data-server path already refuses an unmodelled request with a 404 and an error (`signed` in `photos/__tests__/album-fake-plane.tsx`).
- The phone's fake cloud already breaks off answers. `photos-mobile/__ui_tests__/fake-link-cloud.ts` has the connection states `lost` and `cut`, and the screen test "asks the same when the cloud's answer breaks off (PHOTOS-MOB-138)" uses `cut`. That test checks only the question and the kept album. No test checks the "Delete album" answer, or the link, after a broken-off answer, and no link-screen test uses `cut`.
- Web Photos' fake has no broken-off state. Two web tests break off an answer by replacing `fetch` by hand (`photos/__tests__/album-changes.test.tsx` and `photos/__tests__/albums-on-a-computer.test.tsx`). No web test deletes an album while the answer about its links breaks off.
- The repository holds no device script that snapshots or restores Photos' data. `photos-mobile/maestro/` holds the Maestro flows and `push-media.sh` only.

## Goals

1. A test that passes or fails through the web album fake gives the same verdict as the real local data server for every write the fake models (problems 1 and 2).
2. Each screen that acts on a public-link request's outcome has a screen test with a broken-off answer, on the phone and in web Photos (problem 3).
3. A device session refuses an incomplete snapshot and a failed restore before anyone compares the app's data (problem 4).

## Non-goals

- Checks that need a signed-in real phone stay on STA-385.
- Review instructions and skills stay unchanged; the owner placed these changes in fixtures and device scripts.
- No live deployment changes and no package release.
- Postgres stays out of the fake's conformance check. The cloud's database checks the same NOT NULL rule before its key lookup, by the comment in `photos/__tests__/photos-tables.ts`; no incident showed a gap there, and the cloud tier reaches Postgres.
- The phone's fake link cloud gets no conformance check against the cloud's link routes in this feature. No incident traced a defect to that fake's rules, as opposed to its missing broken-off state.
- The device scripts check setup only. The upgrade-specific row comparison of the STA-295 session stays out, because it depends on one upgrade's table names.

## Requirements

### H1. The web album fake matches the real local data server

- R1. The web album fake answers every request that it does not model with an error status and a message that names the method and the path, on both its browser path and its signed path. A test that reaches an unmodelled route fails instead of passing on an empty success.
- R2. A conformance suite runs each write case that the fake models against the real local data server and against the fake, and fails when the two outcomes differ in status, in the error's kind, or in the record state that a later read returns. The cases cover at least:
  - a metadata write moves the record's `updated_at`, so the next "updated after" read returns the record;
  - a label write leaves the record's `updated_at` unchanged;
  - a label write that would give one record a 33rd value for one key fails whole with `InvalidLabelWrite`;
  - registering bytes that the library already holds answers the existing record with `deduped: true`;
  - a metadata write to an unknown record fails with "not found";
  - a label write that names an unknown record gets the real server's answer, whatever that answer is.
- R3. The conformance suite runs in a test tier that starts the real local data server, and the scenario README or the tier's documentation names the suite, so a person who changes the fake knows which run checks it.
- R4. A change that adds a write case to the fake adds the same case to the conformance suite. The fake's header comment states the rule and names the suite.

### H2. Screen tests meet a broken-off answer

- R5. Web Photos' album fake offers a cloud state in which a public-link request takes effect in the cloud and its answer breaks off midway, so a web screen test selects the state instead of replacing `fetch` by hand.
- R6. On the phone, a screen test deletes an album while the answer about the album's links breaks off, and checks both answers to "Delete anyway?": "Keep album" keeps the album and its link, and "Delete album" removes the album (PHOTOS-MOB-380).
- R7. In web Photos, a screen test does the same as R6 (PHOTOS-SHARE-380).
- R8. On the phone, a screen test breaks off the answer to each link change on the link screen ("Create link", "Stop sharing", "Replace link" and a new lifetime), and checks the message, "Try again", and that the change takes effect once (PHOTOS-MOB-381).
- R9. In web Photos, a screen test breaks off the answer to each link change in the link dialog, and checks that the dialog shows the link as the cloud holds it (PHOTOS-SHARE-381).

### H3. Device setup checks

- R10. A device script in `photos-mobile/` takes a snapshot of Photos' data on an emulator. The script refuses the snapshot, with a non-zero exit and a message that names the running process, when Photos runs before or after the copy. The script retries a bounded number of times before it refuses.
- R11. The snapshot records the number of files and their total size beside the copy.
- R12. A device script restores a snapshot, then counts the files and their total size on the device. The script exits non-zero and names the difference when either count differs from the snapshot's record, such as after a folder refused writes.
- R13. A device script compares two snapshots only when both carry a passed check from R10 and R11, and refuses otherwise. A reported difference then means that the app changed its data.
- R14. Each refusal of R10, R12 and R13 has an automated test that runs the script against a stand-in for `adb`, with no emulator.
- R15. The scripts take the package name, the device and the snapshot folder from arguments or the environment, and hold no operator path. `photos-mobile/maestro/README.md` describes the scripts, and names STA-385 as the home of checks that need a signed-in real phone.

## Requirement | Scenarios

| Requirement | Scenarios |
| --- | --- |
| R1 | None. The fake is test code; no member sees it. The suite's own tests and the tests of PHOTOS-SHARE-015 and the album scenarios decide it. |
| R2 | None, for the reason of R1. PHOTOS-SHARE-015 states the product behaviour that the metadata case guards. |
| R3 | None. The requirement concerns where a test runs. |
| R4 | None. The requirement concerns how a fixture changes. |
| R5 | None. The fixture state serves the tests of PHOTOS-SHARE-380 and PHOTOS-SHARE-381. |
| R6 | PHOTOS-MOB-380 |
| R7 | PHOTOS-SHARE-380 |
| R8 | PHOTOS-MOB-381 |
| R9 | PHOTOS-SHARE-381 |
| R10 | None. Device scripts are test tooling that no member, visitor, local operator or app developer runs; R14 names their tests. |
| R11 | None, for the reason of R10. |
| R12 | None, for the reason of R10. |
| R13 | None, for the reason of R10. |
| R14 | None. The requirement names the tests of R10 to R13. |
| R15 | None, for the reason of R10. |

## Assumptions

The planner confirms each assumption with a probe or a source reading before the design relies on it.

- A1. The real local data server moves a record's `updated_at` on a metadata write. A browser run on the real local stack showed the effect on 2026-12-11 (problem 1), and R2's suite turns the observation into a test.
- A2. The real local data server leaves `updated_at` unchanged on a label write. The fake's header cites starkeep-core's label conformance test "does not touch the records table when a label is written" as its source.
- A3. The e2e tier's harness, which builds starkeep-core's local data server from a core checkout, lets a test send signed requests to the data server's record, label and browser data routes. R2 and R3 need that access.
- A4. `adb exec-out run-as <package>` reads and writes an app's private files only on a debuggable build. The scripts of the STA-295 session installed a debuggable build before each snapshot.
- A5. A `tar` extraction through `run-as` into a folder that refuses writes can leave files out without failing the script, so a file count after the restore is the reliable check. Problem 4's restore looked complete until a count showed otherwise.
- A6. `pidof <package>` on the emulator reports Photos' process while the app or one of its background tasks runs.

## Corner conditions

Neither starkeep-apps nor starkeep-core keeps a system constraints document on its main branch, and the apps project profile names none. No corner condition applies by list. Two conditions from the problems shape the requirements instead:

- A test double that answers success for a request it does not model hides defects and invents others. R1 and R2 address the condition.
- A broken-off answer differs from a refused request and from a lost request, because the change took effect. R5 to R9 address the condition.

## Slices

The three groups ship separately, and none depends on another:

- Slice 1: R1 to R4, web test fixtures and one conformance suite in the e2e tier.
- Slice 2: R5 to R9, the web fake's new state and screen tests on the phone and the web.
- Slice 3: R10 to R15, device scripts in `photos-mobile/` with their tests.

## Owner questions

None. Each open choice concerns test code or tooling that no user sees, and `decisions.md` logs the choices.
