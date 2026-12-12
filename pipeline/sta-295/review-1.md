Reviewed head: 2b33979caaeb07c33bb21baa1f307a8d7d4a5535

# STA-295 Photos mobile, release 1: review A

Reviewer: `revA-295a`, step 5, 2026-12-12. Range: `origin/fix/sta-366-phone-public-links..2b33979`, PR #95. Each result below names its source: **observed** in a run, or **code reading**.

**Two behaviour defects are fixed, each with a test that failed first.** Two findings go back unfixed (section "For the user"). No path loses a photo, a record or an unsynced change.

## 1. Are these the right problems, framed sensibly?

No concerns. The four problems match core's requirements R14, R21 and R22. Problems 9 and 10 rest on the plan's probes P3 and P4, and the source of the published packages agrees with both.

## 2. Are these functional changes the right solution?

The change solves all four problems, and no decision entry meets a condition for an owner question. F100 carries the one choice that does.

1. **Defect, fixed.** The version check trusted the phone's clock (section "Fixed", item 1).
2. **Defect, fixed.** Two known defects described the old message only (section "Fixed", item 3).
3. **Question, returned.** A full disk often reads as "Photos cannot open your library." (section "For the user", item 1).

### Unsynced photos at the first launch

- The stamp changes no row and runs in one transaction. `library-upgrade.test.ts` compares every table before and after. Observed.
- Stores that storage-sqlite 0.5.0, 0.5.3, 0.6.1, 0.6.3 and 0.10.2 created all open with 0.11.0 and answer `recorded`. A 0.4.0 store answers `UNKNOWN_LAYOUT`. Observed, which agrees with the plan's probe P1. I did not repeat P1's second half, that 0.10.2 refuses the 0.4.0 store too.
- A disk that is really full never damages the library. I ran the stamp and a breaking upgrade on a 2 MB volume filled to the last block. Each failure left every row and a clean `integrity_check`, and the library opened once there was room. Observed on macOS with Node's SQLite, not on a phone.

### Can a phone stop syncing for good?

No case does. The table is code reading unless it says observed. "Held" means that the photo stays in the grid and in the upload queue.

| Case | Before the first answer | After an answer |
| --- | --- | --- |
| No network, or no answer in 10 s | Held. Each sync asks again: every 30 s while Photos is open, at each return to it, at each background window, and at "Sync now". Settings says "Photos cannot reach the cloud." Observed. | The last state stays, and the next check runs a minute later. Observed. |
| 429, 503 | Two more tries after 1 s and 3 s, then as above. Observed. | The last state stays. Observed. |
| 403, 404, a login page | As no network. Observed. | The last state stays. Observed. |
| 200 without a version | Counts as version 1, so a cloud from before release 1 syncs. Observed. | The same. |
| A background window ends during the check | The window's abort ends the request, and the next window asks again. | The same. |
| Sign-in or sign-out during a check | The node closes, and the new node starts its own check. Observed after the fix of item 2 in section "Fixed". | The same. |
| The phone's clock goes back | Not affected. | The check waited until the clock caught up. Fixed. |

A `/health` route that fails for good while `/sync` works would hold every sync. The coordinator's ruling 1 accepts this, and assumption A102 asks for one real sync before the release ships.

### What the gate must not hold back

Imports, the grid and albums work with a closed gate. Observed. A caption takes the same path as an album's row, and the viewer opens every photo that the phone holds. Code reading. A photo whose file only the cloud holds does not open until the versions match, as design A5 states. An album made while the gate is closed reaches another device after the versions match (new test). `sendChanges` gives up without an error while the gate is closed, and the next regular sync sends the change. A link to a photo that the cloud lacks answers "This photo hasn't reached the cloud yet." beside the banner, and stopping a link still works, because links use their own channel. Code reading.

## 3. Is the design sound, and does it implement the intended behaviour?

1. **Defect, fixed.** `close()` in `photos-mobile/src/node.ts` left the uploads running on a closed database (section "Fixed", item 2).
2. The implementation departs from the plan's section "Design" in no undocumented place. `freeUpSpace` and the deployment settings do not ask the gate, and A5 lists neither. Freeing space under mixed versions asks the cloud first, so a refusal or a missing key frees nothing. Code reading.
3. The safety copy holds. The space check counts the WAL, a stale or empty copy goes before the next attempt, and only the screen of a later process deletes a copy. A copy that a full disk cut short left a 0-byte file, and the next launch replaced it. Observed.
4. The five packages rise together, and the lockfile holds one copy of each new version. `protocol-primitives` 0.11.0 stays for `admin-manifest` in `photos/`, as before this change. `uploader.ts` and `sync-engine.ts` did not change between the two releases. Code reading.

## 4. Is the test coverage strong enough?

The tests check outcomes on a real SQLite file and through the whole node. I closed these gaps, and each new test passed at once:

- An album made while the gate is closed, with its photo, arrives afterwards.
- The safety copy works where a folder's name holds a quote. The plan's F3 lists this test, and no test held it.
- The gate's closing ends a background window's drain, and the file stays queued.
- A 403, a 429 and a login page count as no answer.

D1 to D5 and a signed-in phone's first sync remain unobserved. `plan.md`, section "For the device session", says so.

## 5. Is it as simple as it can be?

No concerns. `version-gate.ts` wraps the platform's gate for three reasons that its header names, and each has a test.

## 6. Do the scenarios hold up?

- `pnpm check:scenarios` reports 461 scenarios and 0 errors.
- R14, R21 and R22 each have a scenario, and every new scenario names its tests.
- PHOTOS-MOB-076 and 077 cover the unanswered cloud. Their defect lines were out of date (section "Fixed", item 3).
- The plan's list of removed or narrowed behaviour lacks one entry: "Sync now" on a phone whose cloud has not answered yet shows a new message in place of the raw error. The two defect lines now state it.

## User-visible strings

| String | Words | Where | Copy rule |
| --- | --- | --- | --- |
| Update required | 2 | Banner | Label, one to three words |
| The cloud needs an update. | 5 | Banner, Settings | One short sentence for a misreadable state |
| Update Photos. | 2 | Banner, Settings, library that does not open | One short sentence |
| Photos cannot reach the cloud. | 5 | Settings, after a failed sync | One short sentence for an error |
| Free up space on this phone. | 6 | Library that does not open | One short sentence for an error |
| Photos cannot open your library. | 5 | Library that does not open | One short sentence for an error |
| Try again | 2 | Button on the library that does not open | Button, one to three words |
| 2 files (2 MB) to upload | 6 | Settings, while the gate is closed | Existing pattern without its reason; the banner's sentence stands beside it |

Every string follows its rule.

## Fixed

1. **The check follows a phone's clock that goes back** (90ff054). The gate measured the minute since the last answer on the phone's clock. A clock corrected by an hour kept "Update required", or an old match, for an hour. The fix compares the distance in both directions. A monotonic clock was the alternative, but the port `now` exists only as wall time, and one `Math.abs` covers the case. The test failed first.
2. **The uploads stop when the library closes** (5310a5b). Signing in or out closes the node while the app stays open, and nothing stopped the old node's uploads. The running uploads kept a 60-second timer on a closed database, which logged "database is not open". Running uploads had this fault before this change. New here is a start that waits for `/health` and then starts on the closed database. `close()` now stops the uploads, which also cancels a waiting start. A stop in `use-library.ts` was the alternative, but it would miss a background window. Both tests failed first. A database read that already runs at the close can still log one such line.
3. **Two known defects state the new message** (edd2b00). PHOTOS-MOB-076 (STA-232) and PHOTOS-MOB-077 (STA-240) named the raw error only.
4. **The plan's item 5 overstated a new failure.** `plan.md`, section "What a phone does at its first launch after the update", now says that today's launch fails on a full disk too.

Commit 6c29ff3 adds the album test and the quote test. Commit edd2b00 is the final code head, and `state.md` holds its runs.

## Declined

1. **500, 502 and 504 get no quick retry before the first answer.** The next sync asks again within 30 seconds in an open app. A background window can lose its rows until the next window, and the cloud's known throttle answers 503, which does get the retry.
2. **An upload that meets a 426 closes the gate only at the next check.** The uploader pauses for 30 seconds, counts no attempt, and the gate closes about a minute later. Nothing reaches the cloud meanwhile, because the cloud refuses it.
3. **A background job that meets the mismatch during its drain reports "sent=0".** Only the device log shows the line, and the next job names the versions.
4. **A held sync leaves no entry in the sync trace.** An entry every 30 seconds would push out the syncs that the trace exists for, and the log names the closed gate once.

## For the user

Design findings for the implementer. Neither blocks review B.

1. **A full phone often reads "Photos cannot open your library."** The plan's A4 promises "Free up space on this phone." for a full disk, and `libraryProblemOf` recognises only SQLite's "database or disk is full". Both messages carry "Try again", and it works once there is room, so the member lacks only the reason. Observed on the 2 MB volume, where the column for today's launch ran only the schema and Photos' tables and the other two ran the whole node:

   | Free bytes | Today's launch (0.10.2) | First launch after the update | Later launches |
   | --- | --- | --- | --- |
   | 0 | unable to open database file | unable to open database file | unable to open database file |
   | 4,096 | database or disk is full | database or disk is full | disk I/O error |
   | 40,960 | opens | database or disk is full | opens |

   Whether Android words the failure the same way is a hypothesis. Recommendation: when the error is not recognised, ask `Paths.availableDiskSpace` and show the space message below a small limit. Matching SQLite's two other sentences is the alternative, but both also describe a damaged file. I did not fix this, because the limit needs a value that a phone confirms.
2. **The device session never fills the disk before the stamp.** D3 uses the patched build, where the space check answers first, so no run shows what item 1 looks like on Android. Recommendation: add one step to D3. Fill the storage, install this branch's build over #93's, open Photos, and note the message and the log line.
