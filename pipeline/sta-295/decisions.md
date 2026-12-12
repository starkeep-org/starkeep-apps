# Decisions: STA-295 (Photos mobile, release 1)

### STA-295 · step 3 · 2026-12-11 18:09 — The phone's scenarios live in starkeep-apps

- Question: Core holds six scenarios about Photos on a phone and the phone's half of SYNC-086. Their tests live in starkeep-apps, and a `# Test:` line may cite only a path inside its own repository. Where do the scenarios live?
- Alternatives: core keeps them with no test line; both repositories hold them; they move to `scenarios/photos-mobile-sync.md`.
- Choice: They move, as PHOTOS-MOBSYNC-050 to 056, because a scenario belongs beside the test that decides it, and one behaviour has one home. Core deletes its copies after this PR merges; until then they stay out of scope there, and gates ignore them.
- Cost to reverse: low, the text moves back.
- Tags: process, scenarios

### STA-295 · step 3 · 2026-12-11 18:09 — The copy goes away once the member has seen the library

- Question: MIGRATE-015 keeps the copy "until the next launch that opens the library". Which open counts on a phone, where background windows and a sign-in also open the database?
- Alternatives: every open; an age limit; the first screen in a later process that shows the library.
- Choice: The screen in a later process, because the other opens can follow the upgrade within minutes, before the member looked at the library.
- Cost to reverse: low, one call moves.
- Tags: data, device

### STA-295 · step 3 · 2026-12-11 18:09 — The phone removes an earlier copy before it makes one

- Question: A stopped upgrade can leave a damaged copy, and the released runner keeps it. Who handles that?
- Alternatives: wait for a core release; check the old copy's integrity; replace it.
- Choice: Replace it in `backupPath`, because the migration has not committed, so the database still holds everything, and a fresh copy costs seconds. Core gets the same finding for computers.
- Cost to reverse: low.
- Tags: data, device

### STA-295 · step 3 · 2026-12-11 18:09 — All callers share one version check

- Question: The released gate answers a second caller from its old state while the first check runs. Does the phone accept that?
- Alternatives: accept it, because a release-1 cloud refuses with 426; wait for core; share the check on the phone.
- Choice: Share it, because a cloud from before release 1 refuses nothing, and a version-2 phone would then send it new keys.
- Cost to reverse: low; the wrapper goes when core shares the check.
- Tags: sync, device

### STA-295 · step 3 · 2026-12-11 18:09 — Where the banner sits

- Question: Where does "Update required" show?
- Alternatives: the grid's header; Settings alone; a strip under the app bar on both tabs.
- Choice: The strip, in portrait and landscape, with no dismissal, because it neither scrolls away nor misses the Albums tab. Settings repeats the sentence under "Sync now", because Settings covers the strip and the button would otherwise seem to do nothing.
- Cost to reverse: low, layout only.
- Tags: ui

### STA-295 · step 3 · 2026-12-11 18:09 — A library that does not open says so

- Question: A refused or failed upgrade leaves the grid on "Loading…" without end. What shows instead?
- Alternatives: keep "Loading…"; an alert; a message in place of the grid.
- Choice: A message in place of the grid: "Free up space on this phone.", "Update Photos." or "Photos cannot open your library.", with "Try again" where trying can help. The member otherwise cannot tell a wait from a failure.
- Cost to reverse: low.
- Tags: ui, device

### STA-295 · step 3 · 2026-12-11 18:09 — No stored banner state

- Question: Does a phone that opens offline show the banner it showed yesterday?
- Alternatives: store the last state; ask the cloud each time.
- Choice: Ask each time, because a stored state could name a side that has since updated, and an offline phone cannot sync anyway.
- Cost to reverse: low.
- Tags: ui, sync

### STA-295 · step 4 · 2026-12-12 05:45 — The branch stacks on #93

- Question: #91 and #92 merged, and #93 changes four files that this plan changes. Which base does the branch take?
- Alternatives: main; #93.
- Choice: #93's head 4624966, by the coordinator's brief. `git rebase --onto origin/fix/sta-366-phone-public-links 18b64a7` ran without a conflict, and `git range-diff` shows the three commits unchanged: 2dd08ec = e2002d2, f312284 = 2d98e8e, 2720073 = f8924cb. #93's changes to the four files touch none of the plan's insertion points; `node.sendChanges` is one more caller of `sync`, which the gate covers.
- Cost to reverse: low, one rebase once #93 merges.
- Tags: process

### STA-295 · step 4 · 2026-12-12 05:45 — No sync before the cloud's first version answer

- Question: What does a phone do while the cloud has never answered `/health`? The plan let it sync, as the released gate does.
- Alternatives: sync anyway; hold the syncs silently; hold them and report the failed check.
- Choice: Hold and report, by the coordinator's ruling 1. The check runs again at each sync the phone attempts, not once a minute, because a phone that is back online should not wait.
- Cost to reverse: low, one condition in `work/version-gate.ts`.
- Tags: sync, device

### STA-295 · step 4 · 2026-12-12 05:45 — Opening a photo never waits for the version check

- Question: The plan put `fetchBlob` behind the gate. A check that is due would then delay a photo that somebody opens by one request, and a cloud that does not answer `/health` would keep the photo away.
- Alternatives: ask the gate as a sync does; ignore the gate; read the gate's state without waiting.
- Choice: Read the state, by the coordinator's ruling 3 that nothing here holds back the viewer. A download changes nothing in the cloud, so it needs no answer first.
- Cost to reverse: low, one line.
- Tags: sync, device

### STA-295 · step 4 · 2026-12-12 05:52 — The version check ends after ten seconds, and asks a busy cloud again

- Question: React Native's `fetch` has no timeout, and the account's Lambda limit answers 503 now and then. Every sync waits for the first check, so one hung or refused request could hold them all. What bounds the check?
- Alternatives: no bound, as the sync requests have none; a bound alone; a bound, and two more tries after a 429 or a 503.
- Choice: Ten seconds for each request, and two more tries after one and three seconds until the cloud has answered once. After the first answer a failed check keeps the last state, so it needs no second try.
- Cost to reverse: low, two constants in `work/version-gate.ts`.
- Tags: sync, device

### STA-295 · step 4 · 2026-12-12 05:52 — A start of the uploads gives up when a stop follows it

- Question: Starting the uploads now waits for the version check. The app can leave the foreground meanwhile, and the uploads would then start in the background.
- Alternatives: accept it, as the wait for the sign-in token already allowed it; let a stop cancel a start that waits.
- Choice: A stop cancels it, because the check makes the wait longer and more frequent.
- Cost to reverse: low, one counter in `node.ts`.
- Tags: sync, device

### STA-295 · step 4 · 2026-12-12 06:16 — Under 10 MB of usable space, an error without a cause counts as a full phone

- Question: SQLite words a disk without a free byte as "unable to open database file" or "disk I/O error", as it words a damaged file. The coordinator ruled that Photos then asks for the free space. Which space counts, and what is the limit?
- Alternatives: the space and the limit each have their own.
- Alternatives for the space: `Paths.availableDiskSpace`, which reads Java's `getFreeSpace` and also counts the blocks that Android keeps for root, so it can stay above any small limit on a full phone; `getFreeDiskStorageAsync` of `expo-file-system/legacy`, which reads what an app may use.
- Alternatives for the limit: 1 MB, 10 MB, or the 50 MB of the upgrade's headroom.
- Choice: `getFreeDiskStorageAsync`, and 10 MB. A launch over the fixtures wrote 49 KB for the stamp, with 5 photos and with 40,005, and 0.7 MB for a new library. SQLite's log can grow to about 4 MB before it folds into the database, which can grow as much. A higher limit would blame the space for damaged files on more phones.
- Harm of a wrong guess: none lasts. "Try again" works under both messages, and the message changes once there is room.
- To confirm on a device (D3): how Android words the error, and the limit. D3 on 2026-12-12 saw "database or disk is full", which names the cause. No run produced an error without a cause, so the limit stays unconfirmed.
- The check before the safety copy read `Paths.availableDiskSpace` at that time. The entry of step 6 below changes it.
- Cost to reverse: low, one constant and one function.
- Tags: storage, device

### STA-295 · step 6 · 2026-12-12 06:26 — The safety copy's check leaves out the space that Android keeps for itself

- Question: The check before the copy counted blocks that no app may write, so it could pass on a phone that is too full. The runner asks for the copy's path without waiting, and only `Paths.availableDiskSpace` answers at once. How does the check learn what an app may use?
- Alternatives: keep the gap, as SQLite refuses the copy before any change; read `getFreeDiskStorageAsync` once before the library opens and use that figure; read it once, keep only the difference between the two sources, and subtract the difference from each later answer of `Paths`.
- Choice: the difference. A figure read once misses the bytes that a removed copy gives back and the bytes that an earlier upgrade of the same launch wrote. The difference hardly moves, and `Paths` follows both.
- Harm of a wrong answer: none lasts. Without an answer from either source the upgrade goes ahead, and SQLite refuses a full disk itself. Too high an answer ends the same way. Too low an answer shows "Free up space on this phone." with "Try again", which asks both sources again.
- Cost to reverse: low, one variable in `platform.ts`.
- Tags: storage, device

### STA-295 · step 8 · 2026-12-12 09:00 — rebase onto main 3485db3 (#93, STA-366)

Author: coordinator, 2026-12-12.

- Question: How does this branch move onto main after #93's merge, and does the move need a review?
- Alternatives: a merge of main; a rebase, as the repository requires.
- Choice: `git rebase --onto origin/main 2530e1e`, from ddae8fa to 00329d5 with 26 commits, after a rehearsal on #93's head. By hand, the rebase changed `scenarios/questions.md` alone: Q111 stays open, and #93 answered Q116 to Q119. `git range-diff` shows no other change than context lines in `HomeScreen.tsx`, the run log and the marks. The phone's unit and component tests pass on the rehearsed tree, which this one equals (963 and 146 passed).
- Entries and notes above name commits by their hashes before the rebase.
- Cost to reverse: low.
- Tags: process
- Review exemption: 357228a3c079 — the rebase removed the reviewed head from the branch; no code changed by hand
- Review exemption: 339b5d3e0698 — a time limit of the component tests, no code of the app
- Review exemption: 00329d5ac2a6 — records of a device session, no code

### STA-295 · step 4 · 2026-12-12 09:20 — The phone renames the folder of files instead of moving each file

- Question: Core calls the phone's mover inside the open transaction. How does the phone move a library of thousands of files there?
- Alternatives: the merge walk that binding uses, one move per file; one rename of the folder, with the walk behind it.
- Choice: one rename when the new name is free, and the walk otherwise. A rename cannot stop halfway, and its time does not grow with the library.
- The walk also serves a rename that throws or that leaves the old folder in place.
- Difference from the plan: `plan-release-2.md` lets the mover run before the transaction, and core's code runs it inside. A rollback leaves the files moved, and the next launch goes on from there.
- Cost to reverse: low, one method.
- Tags: storage, device

### STA-295 · step 4 · 2026-12-12 09:20 — Every launch looks once for files under the old folder

- Question: Android writes the folder's new name and the database's commit to the disk apart. A power cut can keep the commit and lose the name, and the upgrade never runs again. Who moves the files then?
- Alternatives: accept the gap, because the photos are in the camera roll and the previews can be built again; flush the folder before the commit, which `expo-file-system` cannot do; look for the old folder at each launch.
- Choice: look at each launch. It costs one check of a folder that does not exist. A failure logs a warning and opens the library.
- Cost to reverse: low, one function.
- Tags: storage, device

### STA-295 · step 4 · 2026-12-12 09:20 — The phone's own migration also rewrites the three sweep positions

- Question: The plan names the alias table and the motion photo table for `photos-mobile/0001`. `acquisition_scan_cursor`, `rendition_derivation_cursor` and `full_derivation_cursor` hold file keys too. What happens to them?
- Alternatives: leave them, so that each sweep compares new keys with an old one; clear them, so that each sweep starts over; rewrite them.
- Choice: rewrite them. `common-data/` sorts before `shared/`, so an old position would hide every file from the sweep until it starts over.
- Cost to reverse: none after the release, because a released migration never changes.
- Tags: storage

### STA-295 · step 4 · 2026-12-12 09:20 — One safety copy for an upgrade, and its room counts as free at the next try

- Question: Core's `copies` interface replaced `backupPath`, and it asks before each migration that changes names. Which migrations copy, and what does the space check count?
- Alternatives: for the copies, one for each migration, or one for each launch, where `photos-mobile/0001` uses the platform's. For the check, the free space alone; the free space and what an earlier try of the same upgrade holds.
- Choice: one copy, and both amounts. With the free space alone, a phone with just enough room copies, stops, and then refuses every later launch for the room that its own copy took.
- `photos-mobile/0001` also finds the copy of an earlier launch, for a phone that stopped between the two migrations.
- The copy has no flush of its own, because neither `expo-file-system` nor op-sqlite offers one. The copy guards against a wrong upgrade, and a power cut leaves the database itself whole.
- Cost to reverse: low, one module.
- Tags: storage, device

### STA-295 · step 4 · 2026-12-12 09:20 — The fixtures of release 1 come from release 1's own packages

- Question: What do the upgrade tests start from?
- Alternatives: rows written by hand; libraries that release 1's code wrote.
- Choice: a script ran release 1's node (c8d3772, with its packages from npm) over a fake camera roll, and dumped two libraries: one signed in, and one that never signed in. The fixtures hold generated pictures only.
- Cost to reverse: low.
- Tags: tests

### STA-295 · step 5 · 2026-12-12 09:34 — Of two files under one key, the longer one stays

- Question: Both folders can hold the same key after a move that failed, and a stopped write leaves the start of a file. Which file does the merge keep?
- Alternatives: the file under the new name, as the merge did; the file whose bytes match the hash in the key; the longer file.
- Choice: the longer file. One key names one content, so the shorter file is the start of the longer one. A hash would read every such file whole on the JavaScript thread.
- Cost to reverse: low, one condition.
- Tags: storage, device

### STA-295 · step 4 · 2026-12-12 09:42 — "Continue without a copy" holds for one try, and shows only for an upgrade that copies

- Question: F100 is provisional, and its recommendation is option 3. When does the button show, and what does a press change?
- Alternatives: for the choice, a stored setting; a flag that the copies remember; an argument of the one try that the press starts. For the button, every "Free up space on this phone."; only the refusal of the space check; every upgrade that copies the library first and finds too little room, for the copy or for itself.
- Choice: an argument of the one try, and every such upgrade. The background task opens the library without that argument. When a background task's try is already open at the press, the screen waits for that try to end and then starts its own.
- A phone too full to open the library, or to record its first upgrade, shows "Try again" alone, because no copy is in question there.
- A finished copy from an earlier launch stays until a later launch shows the library. The try deletes an unfinished copy, because the upgrade needs that room.
- "Continue without a copy" is a text button below "Try again", as "Import without signing in" is. It has a touch target of 48 points, no fixed height, and the button role for a screen reader. "Try again" gains the role too.
- Cost to reverse: low. A revert of 8842327 restores option 1.
- Tags: storage, device, UI

### STA-295 · step 5 · 2026-12-12 09:51 — A file that cannot move does not keep the library shut

- Question: The mover throws when a file is left in the old folder, and core then rolls the upgrade back. What does a member see when one file can never move?
- Alternatives: fail the upgrade at each launch, as the code did; finish the upgrade without that file and try it again at each launch.
- Choice: finish the upgrade. The file is a preview or a download, and the library already opens without a file that waits in the cloud. The look at every launch tries the file again.
- The merge also goes on past such a file, so that it holds back no other.
- Binding a library to its member still stops when a file cannot move, as in release 1, and the next sync tries again.
- Cost to reverse: low, one function.
- Tags: storage, device

### STA-295 · step 5 · 2026-12-12 09:53 — The branch moved onto main a5932ae

- Question: STA-377 (#94) merged during review B. When does the branch move onto main?
- Alternatives: after the reviews, with another run of every tier; before the last runs.
- Choice: before the last runs, as the coordinator asked. The head before it was ec6b0b4 on main c8d3772, and the head after it was ab7ca49.
- The rebase stopped on nothing. `git range-diff c8d3772..ec6b0b4 a5932ae..ab7ca49` shows 18 commits on both sides.
- 13 commits are equal. 8e1e82f, fe9dfc5, 47a054a, fb893f3 and 8842327 differ only in the lines around their changes: an end-to-end test, `scenarios/run-log.md` and `scenarios/questions.md`.
- The last commits with code keep their patch: 19581ce is now ba0e77b, and bfdc3bd is now ae1eaeb.
- Each scenario file holds every scenario ID that main has.
- Cost to reverse: low.
- Left as it was: #94 gave web Photos' tests a stand-in over core's packages from before release 1, among them `@starkeep/shared-space-api` ^0.10.2. Those packages serve the tests alone.
- Tags: process

### STA-295 · step 6 · 2026-12-12 10:07 — Only single files may stay behind; a full phone still stops the upgrade

- Question: The entry "A file that cannot move does not keep the library shut" let the upgrade finish after every failure of the mover. Which failures may it pass over?
- Alternatives: every failure; single files that the phone refuses, and no other failure; a stop when no file moved at all.
- Choice: single files. A full phone or an unreadable folder fails for every file, and the library would open without any preview. A stop when no file moved would shut the library at the second try with one stuck file.
- The look at every launch still passes over every failure, because the upgrade is done by then.
- Cost to reverse: low, one condition.
- Tags: storage, device

### STA-295 · step 7 · 2026-12-12 11:40 — SQLite keeps its temporary files in memory on the phone

- Question: Android 12 and older give SQLite no folder for temporary files. Where do these files go?
- Alternatives: memory, with `PRAGMA temp_store = MEMORY`; a folder of the app's own, with `PRAGMA temp_store_directory`.
- Choice: memory. The upgrade of 40,019 photos peaks at 71 MB of native memory for one statement, against 5 MB with a folder, and takes the same time. Android builds its own SQLite with the same choice (`SQLITE_TEMP_STORE=3`).
- The folder works too, but SQLite calls that setting deprecated, and it holds for the whole process instead of one connection. It also takes space on a full phone that the check before the upgrade does not count.
- Every Android version gets the setting, so that one behaviour gets tested.
- `plan.md`, section "The fix of problem 1", holds the numbers.
- Cost to reverse: low, one statement.
- Tags: storage, device

### STA-295 · step 7 · 2026-12-12 11:59 — Photos needs Android 12 or later

- Question: Which is the oldest Android version that Photos supports?
- Alternatives: Android 7, the default of Expo, which Photos had until now.
- Choice: Android 12 (API 31). The owner, on 2026-12-12: "I think we should establish a minimum supported Android version, which I think should be Android 12. Android 7 is extremely old and we don't need to support it."
- `expo-build-properties` in `photos-mobile/app.json` sets it, and a unit test fails when the value is not 31.
- Removed: nothing. 791acfe removed the look whether a folder's rename took place, and 1e492b5 brought it back at the coordinator's request. Nobody has shown that every Android from 12 on reports each refused rename, and the files can be a member's only copy.
- Left for a ticket: the check for Android 10 and older in `trashMediaUris`, because no test covers that function.
- SQLite's temporary files stay in memory, because Android 12 also names no folder for them.
- Cost to reverse: low, one value. A phone below it keeps its installed version until then.
- Tags: device, storage

### STA-295 · step 8 · 2026-12-12 12:26 — No further review after the device sessions

Author: coordinator, 2026-12-12.

- Question: Three commits with code followed review C: the place of SQLite's temporary files, the minimum Android version, and a removed check that came back. Do they need a fourth review?
- Alternatives: a review D of the three commits; no review.
- Choice: no review. Each is small and has a test, unit and integration passed on 1e492b5, and a device session on Android 12 and 17 ran the build with all three.
- Cost to reverse: low.
- Tags: process
- Review exemption: 397fa25d1eddd6bb25 — a small fix after the reviews; the coordinator read the diff, its tests failed first, and the Android 12 session ran it
- Review exemption: c112de6f786c9cd791 — a small fix after the reviews; the coordinator read the diff, its test fails for another value, and both sessions ran the build
- Review exemption: 791acfe0c3a8c82d87 — 1e492b5 takes its change of the code back
- Review exemption: 1e492b5132397e4353 — a small fix after the reviews; the coordinator read the diff; it restores code that review C read, with a new comment
- Review exemption: 55b5575de2f41d443e — records only
- Review exemption: 70b45b8351b2523a7f — records only
- Review exemption: 9bb7407d3311c0ce8d — records only
- Review exemption: 1dc129b9763e731199 — records only
