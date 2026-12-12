Reviewed head: fe729a77e26388109c7fb55515e50355b4020d0c

# Review 3 of STA-366, STA-367 and STA-368 (reviewer C, step 6)

The review covers reviewer B's commits, `e2c7d16..fe729a7`, and every path of a link change that answers late, breaks off or never answers, on the phone and in web Photos. Rows such as T17 name the trigger row of `review-properties.md` that led to a finding.

## Problems found

1. In web Photos, a "Create link" that lost its answer left a live link, and the dialog kept offering "Create link" until the member reloaded the page. Fixed.
2. In web Photos, the dialog never read the links when it opened, so a link made on the phone after the page loaded stayed hidden behind "Create link". Fixed.
3. The phone deleted an album and left its link live when the cloud's list of links broke off midway. Reviewer B's fix 8a84153 caused this result. Fixed.
4. The phone's link screen threw away a list that held the link when a change to another link failed at the same time, and then offered "Create link". Fixed.
5. Cloud Photos gives up on a link change after 10 seconds, and the cloud can make the change for 30. Design finding D3.
6. "Stop sharing", "Replace link", a new lifetime and "Delete album" show no sign of progress on the phone while the member waits. Returned as U1.

## The answer to the deciding question

**Yes, at fe729a7 a member could end with a live link that Photos denied while the cloud could be reached.** Problems 1 to 4 are four such cells. Each has a test that failed at fe729a7 and passes now.

After the fixes, three cells remain. The notes under the table name them. Each needs the cloud to be slower than usual, or a connection that fails at one exact moment.

### The states of one album's link

Each row is one end of an action. "Honest" means that the screen shows the link, says that the outcome is uncertain, or says that it cannot read the links. The results come from code reading, except where the row names a test.

| Action and end | Phone | Web Photos |
|---|---|---|
| Open the screen; the link is unknown to Photos | Honest: the screen reads the links before it offers anything. Problem 4 broke this: **fixed**, PHOTOS-MOB-129 | **Denied, fixed** (problem 2), PHOTOS-SHARE-081 |
| Create; answer received | Link shows | Link shows |
| Create; answer lost, screen open | Honest: link shows after the read that follows, or "Try again", PHOTOS-MOB-135 | **Denied, fixed** (problem 1), PHOTOS-SHARE-082 |
| Create; answer lost, screen closed | Honest: "may not have been created", and the next opening shows the link, PHOTOS-MOB-148 | The message was honest, and the next opening **denied the link: fixed**, PHOTOS-SHARE-076 |
| Create; lands after Photos gave up | Honest: the next opening or "Try again" finds it | Honest since the fix of problem 2 (note a) |
| Create again after a lost answer | One link, or an honest failure | Same, PHOTOS-SHARE-079 |
| Stop; answer lost | Link gone, and the read that follows shows it | Same |
| Stop; request lost | "Sharing may still be on." | The error shows beside the link, or the dialog says that it cannot reach the cloud |
| Stop; one of two links fails | "Sharing may still be on." | The link that is left shows with the error |
| Replace; answer lost | New address shows | The old, dead address showed until a reload: fixed with problem 1 |
| Lifetime; answer lost | New expiry shows with the failure | The old expiry showed until a reload: fixed with problem 1 |
| Delete album; list received | Every link stops first, PHOTOS-MOB-137 | Same, PHOTOS-SHARE-072 and 073 |
| Delete album; cloud busy, slow or refusing | Album stays, PHOTOS-MOB-138 | Album stays, PHOTOS-SHARE-074 |
| Delete album; list breaks off | **Album deleted, link live: fixed** (problem 3) | Album stays when the break is between page and Photos. Between a computer and the cloud: note b |
| Delete album; a stop fails | Album stays | Album stays |
| Delete album; a creation still runs | Deletion waits its turn, PHOTOS-MOB-149 | Same, PHOTOS-SHARE-077 |
| Delete album; a creation lands after Photos gave up | Note a | Note a |
| Delete album; no connection | STA-266 | STA-266 |
| No action; another device makes a link | The album lacks its "Shared" mark until the next read (note c) | Same |

Notes on the cells that remain:

- **a. A creation that lands after its album is gone.** Photos gave up on the creation, the member deletes the album, and the cloud makes the link after the deletion read the list. The link shows no photo, because the deletion removes the album's labels. The phone needs a creation that the cloud finishes later than 35 seconds after the press. Cloud Photos needs one that takes the cloud longer than 10 seconds (D3).
- **b. "cloud request failed" on a computer.** The local data server uses these words also when the cloud took the request and dropped the connection. Web Photos then deletes an album that it knows no link of. D1 gives the server a code for this case.
- **c. A missing mark.** An album's mark follows the last read: the launch, an opening of the link screen, a link change or "Delete album". The link screen itself is right.

## 1. Are these the right problems?

No concerns. Requirement R11 in `fast-track.md` now states what problems 1, 2 and 4 broke.

## 2. Are these the right solutions?

No concerns beyond the problems above. The three decision entries of this review settle no owner question: one records the coordinator's wider scope, and two choose how the web dialog reads and what it shows meanwhile.

## 3. Is the design sound?

### Does the design need a third round of patches?

**Web Photos' design did.** The page edited its own list of links after a successful change, and needed guards to settle that list against running reads. Reviews 1 and 2 each repaired one of those guards. This review removed the list edits instead. Every change is now one function that reads, changes and reads again, as the phone does, and the newest read decides what shows. The source of `use-albums.ts` is shorter than before.

**The phone's design holds.** Fix 3 removes a special case, and fix 4 corrects which read counts.

**Both clients still work around the platform.** See D2, which names the simpler design.

### The wait of 35 seconds

- **Where the limit stands.** `timeout: 30` of the function `api` in starkeep-core's `packages/admin-installer/src/builtin-programs/cloud-data-server-program.ts`. The gateway in front has the same limit: the resource `api-integration` in that file sets no `timeoutMilliseconds`, and the type documentation of `@pulumi/aws` states a default and a maximum of 30,000 ms for HTTP APIs.
- **What happens when someone raises it.** The gateway still answers with an error after 30 seconds, so the phone stops waiting then, and the function goes on. The change can land after Photos counted it as failed. No test in either repository notices. The next opening of the link screen shows the link, so the result is note a and not a hidden link.
- **The 35 seconds are no guarantee today.** They start when the member presses, before the phone refreshes its sign-in, connects and sends. A request that reaches the cloud after 10 seconds can land after 40. The read on each opening protects the member, and the wait only makes the case rarer.

### What the member sees during the wait

- The member can leave at any time. Back and a press beside the sheet close the link screen, and the dialog's "Done" and "Cancel" stay active. A failure then shows as a message (F113).
- "Create link" reads "Creating…" on the phone.
- The other actions only ignore presses (U1).
- One change can take longer than 35 seconds. The phone reads the links first (up to 20 seconds), repeats a stop or an update that a busy cloud turned away up to twice, and reads the links again at the end.

### Reachability

The change adds no entry point and no credential. The callers are the same as on main.

| Capability | Where | Least-authenticated caller |
|---|---|---|
| Create, change and stop a public link in cloud Photos | `photos/src/routes/public-links.ts` | A signed-in member. The paths are not in `publicPaths`. |
| The same on a computer | Same file, through the local data server | Any process on the computer that reaches Photos' local address |
| The same from the phone | `photos-mobile/src/photos/public-links.ts` | The member signed in on that phone |

## 4. Is the test coverage strong enough?

- Five new tests and one extended test failed at fe729a7 and pass now.
- Reverting each of the three parts of the web fix on its own failed at least one test: the second read, the read on opening, and the wait for that read.
- The fake cloud on the phone could not break off an answer, which is why review 2 tested that case only in the client and missed the deletion.

## 5. Is it as simple as it can be?

The fixes add 71 lines of source and remove 67, comments included. `setLinkList`, `currentLinks` and `changeLink` are gone from web Photos.

## 6. Do the scenarios hold up?

- Added PHOTOS-SHARE-081 (confirmed by PHOTOS-MOB-129, its counterpart on the phone) and PHOTOS-SHARE-082.
- PHOTOS-SHARE-076 asked the member to reload the page. The dialog now shows the link when it opens again, and the scenario, its test and its block in `owner-questions.md` say so.
- PHOTOS-MOB-129 had no test and now has a partial one. PHOTOS-MOB-138 has a second test.

## Visible strings

This review adds no string. The web dialog now shows its existing "Loading…" when it opens without a known link.

## Fixed

| # | Finding and row | Fix, and why it won | Commit | Test that failed first |
|---|---|---|---|---|
| 1, 2 | Web Photos read the links at page load and before a change, and never after a failure or on opening (T17, T23, P2). | Read after every change and on every opening. Reading only after a failure would keep the list edits and their guards. | 3234513 | `albums-on-a-computer.test.tsx`, PHOTOS-SHARE-076, 081 and 082 |
| 3 | `callOnce` counted a list that broke off as "offline", and "Delete album" goes on when the phone is offline (T2, P1). | The cloud did answer, so the result is "busy", which keeps the album. A check in `deleteAlbum` would leave the wrong name for other callers. | 9f7573f | `album-delete-offline.test.tsx`, "its answer broke off" |
| 4 | `read` in `use-links.ts` dropped every read that was not the newest, also when the newest one failed and changed nothing (T10, T17). | A failed read that keeps the list no longer counts. A read from an earlier sign-in still never shows. | 460d4a5 | `link-actions.test.tsx`, PHOTOS-MOB-129 |

Commit 2cc2860 corrects one comment that claimed too much about the wait, and changes the scenarios and the feature folder.

## Declined

- **A link change that landed after all still shows its error in the web dialog, beside the link.** The message says that the cloud did not answer, which is true, and the link shows.
- **The page shows a raw error when an answer breaks off between the browser and Photos' own server.** The album stays, and the next read shows the link. The gateway sends complete answers, so the case is rare.
- **A 401 inside cloud Photos counts as "never reached".** Photos checks the sign-in before each call, so the answer needs a sign-in that fails between that check and the call, for an album whose link the page does not know.
- **"Create link" for a photo that is not in the cloud waits for a sync without a limit.** The member can close the screen, and the link shows once it exists.

## For the user

### D2. Design finding: let the platform stop and create links by their album or photo

- Problem: both clients read the list, act on each link and read again, because the platform knows links only by their IDs. Every defect of this feature's link part sits between those requests.
- Recommendation, in starkeep-core: a `DELETE` on `/data/public-shares` with the `labelKey` and `labelValue`, or the `recordId`, that the list already accepts, which stops every link of one album or photo; and a key on a creation, so that a repeated creation returns the first link.
- What goes away: the read before a stop and before a creation, the loop over several links, and partial stops. The read on opening and after a change stays.
- Effect on this PR: none. The work fits STA-266, which must stop links after a reconnect and needs the same request.

### D3. Design finding: cloud Photos waits a third as long as the cloud works

- Where: `timeoutSeconds: 10` of the handler `static` in `photos/starkeep.manifest.json`, which serves `/api/public-links`. Review 2 states that nothing lands after web Photos gave up. That holds on a computer and not in the cloud.
- Problem: after 10 seconds the member reads that the cloud is not answering, and the link can still go live for 20 seconds more. The next opening of the dialog shows it.
- Recommendation: raise the handler's limit to 30 seconds. A hanging request then costs more compute time, and an installed Photos keeps 10 seconds until its next update. A code reading found this, and no run has shown it.

### U1. The phone shows no progress for four actions

- Where: the body of an existing link in `LinkSheet.tsx`, and `confirmDelete` in `AlbumView.tsx`.
- Problem: after "Stop sharing", "Replace link", a lifetime or "Delete album", the screen looks unchanged until the answer comes. A member on a slow connection can believe that the press did nothing. Main behaves the same.
- Recommendation: the spinner that the link screen already shows while it opens, with no new text. This review did not add it, because nobody has looked at the result on a phone.

F110 to F113 and Q94 stay open.

## Test runs

- `pnpm scenario-marks unit --workers 2`, the full unit tier, on 2cc2860: 2382 passed, 0 failed, 5 skipped. The count of passed tests includes tests that fail as expected.
- `pnpm check:links` and `pnpm check:scenarios` ran on the files of 2cc2860 before the commit, and `pnpm typecheck` on 2cc2860: no error, 452 scenarios.
- The tool keeps the first passing commit of a test. This review changed the test of PHOTOS-SHARE-076, so its mark and its entry in `test-states.json` now name 2cc2860, set by hand from that run.
- Later commits change only `scenarios/` and `pipeline/`.
- This review ran no tier 2, device or cloud test.
