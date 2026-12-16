# STA-399 decisions

### STA-399 · step 1 · 2026-12-15 21:32 — Which requirements get scenarios

- Question: Do the test fixtures of H1 and the device scripts of H3 get scenarios, or only the product behaviours that H2's screen tests decide?
- Alternatives: write scenarios for the fixtures and scripts with the local operator as actor; give the fixtures and scripts requirement-level tests and no scenarios.
- Choice: the second. The scenario README's actors observe Photos itself, and no actor runs the album fake or the device scripts, which ship to nobody. A scenario with a tester as actor would state test tooling as product behaviour. R14 and R2 name the tests that decide the tooling, and the table "Requirement | Scenarios" in `requirements.md` gives the reason per requirement.
- Cost to reverse: low; a later step can add scenarios without changing a requirement.
- Tags: process, tests

### STA-399 · step 1 · 2026-12-15 21:32 — How far the broken-off answer reaches

- Question: Does H2 cover only "Delete album", where the incident happened, or every screen that acts on a public-link request's outcome?
- Alternatives: only "Delete album" on the phone; "Delete album" on the phone and in web Photos; every link action on both.
- Choice: every link action on both (R6 to R9). The phone's link client counts a broken-off answer as a busy cloud, and the link screen branches on that class exactly as "Delete album" does. Web Photos treats an empty body after a success status as an answer, so its link dialog meets the same case. A screen test per action is the check the owner asked for; a client test cannot show the screen's next action.
- Cost to reverse: low; dropping rows of PHOTOS-MOB-381 or PHOTOS-SHARE-381 removes tests only.
- Tags: tests, links

### STA-399 · step 2 · 2026-12-15 21:32 — Where the existing broken-off delete test belongs

- Question: The phone test "asks the same when the cloud's answer breaks off (PHOTOS-MOB-138)" decides a broken-off answer, while PHOTOS-MOB-138 states a busy cloud. Does the broken-off case extend PHOTOS-MOB-138 or get its own scenario?
- Alternatives: add a second `Given` to PHOTOS-MOB-138 as an outline; write PHOTOS-MOB-380 and move the test there once the tests check both answers.
- Choice: the second. A busy cloud refuses before acting, while a broken-off answer follows a request that reached the cloud, and each needs its own steps. PHOTOS-MOB-380 carries a note that names the move for step 4.
- Cost to reverse: low; one scenario merges into another.
- Tags: scenarios

### STA-399 · step 3 · 2026-12-15 21:41 — Where confirmed assumptions live

- Question: Neither repository keeps a system constraints document. Where do the confirmed assumptions A1 to A6 go?
- Alternatives: start a constraints document in starkeep-apps in this feature; record each assumption with its evidence in `plan.md`.
- Choice: the second. The `development-process` skill starts a constraints document with a seeding investigation that drafts entries from the defect list and the decision logs, which is outside this feature. Section "Confirmed assumptions" of `plan.md` gives each fact its source, its verification date and the test that would fail.
- Cost to reverse: low; the seeding investigation copies the entries.
- Tags: process, constraints

### STA-399 · step 3 · 2026-12-15 21:41 — How the conformance suite compares the fake with the real server

- Question: Does the suite compare the fake with the real local data server live in one run, or against a recorded answer file?
- Alternatives: a Playwright spec in tier 2 that runs each case against both planes; a golden file recorded in tier 2 and compared with the fake in tier 1; cases inside `photos-app.spec.ts`.
- Choice: a separate spec, `photos/e2e/data-plane-conformance.spec.ts`, that runs one case table against both planes. A golden file goes stale without notice and needs a second run to refresh it. A separate spec gives the suite a name that `photos/e2e/README.md` can cite (R3). Contingency C1 of `plan.md` moves the cases into `photos-app.spec.ts` if the shared stack's install state conflicts.
- Cost to reverse: low; the case table stays, only its runner moves.
- Tags: tests, fakes

### STA-399 · step 3 · 2026-12-15 21:41 — One route table for the fake's two paths

- Question: Does the fake keep separate handlers for the signed path and the browser's `/api/local-data` path?
- Alternatives: add an error fallback to each handler; move both into one route table in a React-free module.
- Choice: one table in `photos/__tests__/fake-data-plane.ts`. One real data server sits behind both paths, and two lists of modelled routes can disagree again. A React-free module also loads in the Playwright spec.
- Cost to reverse: low; test code only.
- Tags: tests, fakes

### STA-399 · step 3 · 2026-12-15 21:41 — How an unmodelled request fails a test

- Question: How does the fake make a test fail that reaches an unmodelled route (R1)?
- Alternatives: answer 404 as the signed path does today; throw from `fetch`; answer 501 and record the request, with an `afterEach` check per album test file.
- Choice: 501 with the method and path, recorded in `plane.unmodelled` and checked after each test. A test that expects an error message passes on any error status, and the page handles a thrown `fetch` as a lost connection, which a test can also pass on. 501 differs from the real 404 "Record not found".
- Cost to reverse: low; test code only.
- Tags: tests, fakes

### STA-399 · step 3 · 2026-12-15 21:41 — Where the web fake breaks an answer off

- Question: Where does the web fake break a public-link answer off, and for how long?
- Alternatives: in the `gateway` hook before the route; between the data server and the cloud; between the browser and Photos' route after the route ran, as a lasting state `"cut"` plus a one-shot `cutNextAnswer(method)`.
- Choice: the third. The change must take effect, so the break comes after the route. The data-server-to-cloud break reaches the page as a 502, which the `"offline"` state already models. PHOTOS-SHARE-380 needs every link read to break off, and PHOTOS-SHARE-381 needs the dialog's later re-read to succeed, so the fake offers both.
- Cost to reverse: low; test code only.
- Tags: tests, fakes, links

### STA-399 · step 3 · 2026-12-15 21:41 — Form and place of the device scripts

- Question: Which language, layout and folder do the device scripts of R10 to R13 use, and how are they tested?
- Alternatives: three Bash scripts with a sourced library; one Bash script with three subcommands; a Node script. Tests in Bats, or in Vitest with a stand-in `adb` on `PATH`. Folder `photos-mobile/maestro/` or `photos-mobile/scripts/`.
- Choice: one Bash script, `photos-mobile/scripts/device-data.sh`, tested from Vitest with `fake-adb.sh`. Bash matches `push-media.sh`; one script shares argument parsing and adb helpers; Vitest already runs in tier 1 and Bats would add a framework. Outside `maestro/`, a script change does not trigger the device-flow tier, which exists for broken flows.
- Cost to reverse: low; tooling only.
- Tags: tooling, device

### STA-399 · step 3 · 2026-12-15 21:41 — Defects the new tests find

- Question: When a new screen test of slice 2 or a conformance case finds a product defect, does this feature fix it?
- Alternatives: fix the defect in this feature; record it with a `# Defect:` entry, a ticket and an `it.fails` test, and fix it under the ticket.
- Choice: the second. The owner placed H1 to H3 in fixtures and scripts, and a product fix in Photos web would add tier 2 and review to slice 2. The ticket keeps the defect visible, and the `it.fails` test turns green when the fix lands. Contingency C4 of `plan.md` names one candidate.
- Cost to reverse: low; a fix can join the branch later.
- Tags: scope, defects

### STA-399 · step 3 · 2026-12-15 21:41 — Tier 2 for slice 2

- Question: Does slice 2 need tier 2?
- Alternatives: run tier 2 because the tests concern Photos web; skip it because the slice changes test code only.
- Choice: skip it. The profile runs tier 2 on changes to Photos web code or its data flow, and slice 2 changes neither. Contingency C4 adds tier 2 if a product fix joins the slice.
- Cost to reverse: low; one tier-2 run.
- Tags: tests, tiers

### STA-399 · step 4 · 2026-12-15 21:57 — Routes the fake models beyond the plan

- Question: After the 501 answer landed, the album tests reached three more unmodelled requests: Photos' own cover route on the browser path, the image metadata read and the app-private file read on the signed path. How does the fake answer them?
- Alternatives: model each request as the real server answers it (contingency C3); keep a 404 fallback for the signed path and for Photos' own routes.
- Choice: the first. The fake runs Photos' real cover route and answers the two data-server reads as `readMetadata` and the app-private file read of the local data server answer them, with no cover stored. A request that reaches neither the record plane nor Photos' routes in the fake also answers 501, so R1 holds on every path the browser takes. All three routes read only, so they need no conformance case.
- Cost to reverse: low; test code only.
- Tags: tests, fakes

### STA-399 · step 4 · 2026-12-15 21:57 — What the conformance suite and the source reading changed in the fake

- Question: The suite and the source reading of the real server showed three answers in which the fake differed. Which side changes?
- Alternatives: change the fake to the real answers (contingency C2); file a core ticket for each difference.
- Choice: the fake changes, because none of the three real answers harms a member. The real "updated after" read includes the cursor's own millisecond (`hlcLowerBound` in core's `records-plan.ts` compares with the earliest clock of that millisecond), which the first tier-2 run showed; the fake now does the same. The real server refuses a label write to a missing record with `InvalidLabelWrite` (`planLabelWrites`), and dedups a registration on parent, name and content together, so the fake does both. The inclusive read let the PHOTOS-SHARE-025 test pass by chance, because its label change sat on the record at the page's cursor; the test now adds a newer record, so the test fails on STA-267 again and not on the fixture's order.
- Cost to reverse: low; test code only.
- Tags: tests, fakes

### STA-399 · step 4 · 2026-12-15 21:57 — Each conformance case states its intended outcome

- Question: Does the conformance suite only compare the fake with the real server, or also check the outcome the requirement states?
- Alternatives: compare only; give each case an intended outcome that the real outcome must match, and run the cases on the fake in tier 1 against the same outcome.
- Choice: the second. A comparison alone passes when both planes answer wrongly in the same way, and the tier-1 run catches a fake change before any tier-2 run. A real outcome that misses the intended one is a real-server defect under contingency C2.
- Cost to reverse: low; test code only.
- Tags: tests, fakes

### STA-399 · step 4 · 2026-12-15 22:10 — How the device script counts, copies and restores

- Question: The plan counts device files with `stat -c %s`, copies everything but `cache` and `code_cache`, and streams a restore over the existing data. Do these hold as written?
- Alternatives: keep the plan's commands; count with `find … -exec wc -c {} \;`, which toybox, macOS and Ubuntu all run the same way, leave out `lib` as well, and clear the app's data, caches aside, before a restore.
- Choice: the second. With `wc -c`, the stand-in `adb` runs the script's own device command on the host, so the tests check the command itself; macOS `stat` has no `-c`. Android keeps `lib` as a link to the app's native libraries, which a restore cannot recreate. A restore over old data leaves files that the snapshot never held, so the count would refuse every restore after the app wrote a new file. A refused snapshot keeps its folder with `passed=no` in `check.txt`, so the copy stays for inspection and `restore` and `compare` refuse it. Steps 6 to 8 landed as one commit, because the three commands share the helpers. The emulator probe of plan step 9 confirms each command.
- Cost to reverse: low; tooling only.
- Tags: tooling, device

### STA-399 · step 4 · 2026-12-15 22:30 — Shape of the broken-off screen tests

- Question: The plan writes PHOTOS-MOB-381 and PHOTOS-SHARE-381 as one `it.each` row per Examples row, breaks a web answer with a plain one-shot `cutNextAnswer(method)`, and leaves the web fake cloud without link lifetimes. Do these hold?
- Alternatives: keep the plan's form; one test with a fixed name per Examples row over a shared helper, a one-shot break that waits for a condition, and a fake cloud that applies a lifetime.
- Choice: the second. Section "Metadata lines" of the `write-scenarios` skill lets a `# Test:` line cite only a fixed test name, which `it.each` titles are not. The moved web test needs its break on the first list after the link exists, because the dialog reads the links once more before it creates one, so `cutNextAnswer` takes an optional condition and `plane.pendingCuts` shows that the break happened. The lifetime row needs the fake cloud to set the expiry that a lifetime names, as the phone's fake cloud already does. Plan steps 3 and 4 landed as one commit, because the web tests need the fixture.
- Cost to reverse: low; test code only.
- Tags: tests, fakes, scenarios

### STA-399 · step 4 · 2026-12-15 22:50 — How a restore reaches the device

- Question: The emulator probe showed that `adb exec-in` returns before the device's `tar -x` ends, and that an archive with a `.` entry gives the app's data folder a mode that run-as refuses. How does the restore stream the snapshot?
- Alternatives: keep `adb exec-in` and poll the count until it settles; stream through `adb shell -T`, which waits for the device command, with an archive of the folder's entries only.
- Choice: the second. A polled count cannot tell a slow write from a refused one, while `adb shell -T` ends when the device's tar ends, so the count that follows is final. The archive leaves out `.`, so the data folder keeps the mode Android gave it. The stand-in `adb` now models toybox tar's mode handling and a run-as refusal on standard output, so the tests fail on either mistake.
- Cost to reverse: low; tooling only.
- Tags: tooling, device

### STA-399 · step 5 · 2026-12-15 23:51 — The refused-write probe the emulator could not stage

- Question: Plan step 9 named an emulator restore into a folder made read-only through `run-as chmod`, which the count must catch. The probe could not stage the refusal, because toybox tar gives a folder its archived mode before it writes into it. Does the feature need another way to stage a refused write on the emulator?
- Alternatives: stage the refusal another way, such as a full data partition; accept the stand-in test of R14 for the refused write, and keep the emulator run for whole restores.
- Choice: the second. R14 asks for a stand-in test of each refusal, and `fake-adb.sh` drops the named files during `tar -x` as a refused write does. A full partition would stage a different failure, and would put the emulator's other data at risk. Section "Confirmed assumptions" of `plan.md`, A5, records the probe.
- Cost to reverse: low; one emulator probe.
- Tags: tooling, device, tests

### STA-399 · step 8 · 2026-12-16 — review exemption for the step-7 records

- Question: Does the shipper's commit eea4b4a need a review before the merge gate?
- Alternatives: order a review of the commit; exempt it, because it changes only the PHOTOS-MOB-138 result mark that the marks tool wrote, run-log rows and state lines.
- Choice: exempt it by the bullet "Log every decision to skip a review, with the reason" of section "Reviews: judgment over ritual": the commit records the step-7 results and changes no code, test or scenario text.
- Cost to reverse: one short review of a records-only commit.
- Tags: review, merge-gate
- Review exemption: eea4b4a9b4ea — records only: the tool-written PHOTOS-MOB-138 mark, run-log rows and state lines.

### STA-399 · step 8 · 2026-12-16 — Background link work from an earlier album test

- Question: Hosted run 49737771765 failed PHOTOS-SHARE-381's Create link test, because the fake cloud held no link to Beach. A traced run showed the cause: "Delete album" on a busy cloud starts a last stop of the album's links that nothing awaits, and its read with retries reached the next test's plane, whose `fetch` stub is global. A forced repro, which held that read until the new link existed, failed the same way: the earlier page deleted the new link. How do the album tests keep one test's background work out of the next?
- Alternatives: await the page's background link work in `afterEach`, which no signal marks as done; fresh album ids per test, so a stray stop targets an album the running test never uses.
- Choice: the second, through `freshAlbumId` in `album-fake-plane.tsx`, in all three album test files. A one-shot break now waits for an answer that carried out its request, so a stray stop of a gone link (404) leaves the running test's break in place. Stray reads still reach the running test's plane, and they change nothing there.
- Cost to reverse: low; test code only.
- Tags: tests, fakes, flaky
