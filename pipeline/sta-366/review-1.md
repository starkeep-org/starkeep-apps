Reviewed head: d125ee32436d9518f3f2912ce3536948a325ed44

# Review 1 of STA-366, STA-367 and STA-368 (reviewer A, step 5)

The review covers `b8f4b18..d125ee3`, PR #93. Commits after `0fa3b28`, the commit of the first unit run, change only `scenarios/` and `pipeline/`, as stated. Rows such as T8 name the trigger row of `review-properties.md` that led to a finding.

## Problems found

1. The phone deleted an album and left its link live when the connection dropped between the read of the links and the stop. Fixed.
2. Web Photos deleted an album without stopping a link that its own read had just found, when another link changed during the read. Fixed.
3. Web Photos let a slow "Create link" land after the member deleted the album or stopped sharing. Fixed.
4. Web Photos deleted an album when the cloud gave no answer in time, against R6. Fixed.
5. A phone request that ran out of time could still reach the cloud later, and the phone sent a timed-out request up to three times. Fixed.
6. The grid lost up to one page of photos when the files of waiting photos arrived. Fixed.
7. Photos said for certain that a link was not created when only the answer got lost. Fixed on the phone and on the web.
8. A slow deletion closed another album that the member had opened since, on the phone and on the web. Fixed.
9. Web Photos tells a busy cloud from an unreachable one by the wording of another repository. Design finding D1.

## 1. Are these the right problems?

No concerns. Each problem in `fast-track.md` has a test that failed before its fix, and the problems match the tickets.

## 2. Are these the right solutions?

- **Defect, fixed (T17).** R4's messages "The link wasn't created." and "The link didn't change." claim an outcome that Photos does not know. See fix 7.
- **Decision entries.** None of the six entries settles an owner question. The entry about time limits sets thresholds that decide neither which records exist nor a record's value. F110 to F113 carry the questions that do.

## 3. Is the design sound?

### Web Photos' test for a busy cloud

`NEVER_REACHED` in `photos/src/routes/public-links.ts` matches four message texts of `forwardToCloud` in starkeep-core's `apps/local-data-server/server.ts`.

- **No status, code or field carries the fact today.** The local data server answers 503 for "not configured", "not signed in" and "cannot reach the pool", and 502 for a failed request. The cloud's gateway answers 503 and 502 too, and the local data server passes the cloud's status and body through. The body holds only `error`.
- **An unknown text counts as an answer of the cloud, so Photos keeps the album.** A reworded message therefore never leaves a live link. It does stop a member from deleting any album on a computer that is offline, is signed out or never joined a cloud, with the words "The cloud isn't answering."
- **One text can already fail the other way.** "cloud request failed" also covers a cloud that accepted the request and then dropped the connection. Web Photos then deletes an album that it knows no link of. Fix 4 removes the slow form of this case.
- **The tests here cannot notice a reworded message**, because `album-routes.test.ts` and `album-fake-plane.tsx` hold copies of the texts.

See D1.

### The other areas of the brief

- **The extra sync is sound.** `node.sync` runs every sync of Drive's channel through one queue, so the extra sync never races a regular one. `createChangeSender` keeps one send running and one waiting. A signed-out node has no engine and sends nothing. `downloadFiles: false` has a test.
- **The grid drops deleted photos.** `rereadLibrary` takes only IDs from the old grid and reads each record again, with the filter on deleted records.

## 4. Is the test coverage strong enough?

The review reverted or broke 26 lines of the change, one at a time, and ran the affected tests. Tests failed for 23 of them. The three survivors:

- `LinkSheet`'s key per album or photo. The existing test closed the screen between the two targets, which resets the state anyway. Added a test that switches directly.
- `loadMore` reading on past a page that all waits. Added a test.
- `onDelete: node.sendChanges` in `photos-mobile/src/platform.ts`. No unit test loads that file, because it needs the native modules. The type requires the member, so nobody can leave it out by accident. The shipper's device check in `fast-track.md` now deletes a photo too.

## 5. Is it as simple as it can be?

No concerns. The rule for the shown link lives once in `packages/photos-albums`, and `send-changes.ts` reuses `createSyncFollowUp`.

## 6. Do the scenarios hold up?

- Every requirement has a scenario. R7's second half, an album with a known link on a phone with no connection, belongs to PHOTOS-MOB-112, PHOTOS-SHARE-021 and STA-266.
- Every new scenario names a test. PHOTOS-MOB-145 and 146 also name the shipper's cloud check for the part that no unit test reaches.
- PHOTOS-MOB-111, 112, 131 and PHOTOS-SHARE-020, 021 still state the intended behaviour. No test asserts a behaviour that the change removed.
- Added: PHOTOS-MOB-148 and PHOTOS-SHARE-076 (a lost answer, F113), PHOTOS-MOB-149 and PHOTOS-SHARE-077 (deletion right after "Create link", confirmed by PHOTOS-SHARE-020), PHOTOS-SHARE-078 (replacement with two links, F111). `owner-questions.md` carries the new blocks of F111 and F113.

## Visible strings

The copy rule allows one short sentence for an error, and one to three words for a label. The change adds no label and no helper text.

| String | Words | Where |
|---|---|---|
| The cloud isn't answering. | 4 | Phone link screen, phone and web "Delete album", web link dialog |
| Sharing may still be on. | 5 | Phone link screen and late message, web late message |
| The link may not have been created. | 7 | Late message, phone and web (reworded by fix 7) |
| The link may not have changed. | 6 | Late message, phone and web (reworded by fix 7) |
| Could not delete "Beach" | 4 | Title of the phone's message (reworded by fix 8) |
| The album's public link could not be stopped. | 8 | Phone "Delete album"; the change dropped "Try again." |

## Fixed

| # | Finding and row | Fix, and why it won | Commit | Test that failed first |
|---|---|---|---|---|
| 1 | `useLinks` remembered only the links of reads made for the screen, not those that a change read itself (T2). | Every successful list updates what `knownLink` knows. Passing the links out through `LinkResult` would change each caller. | 225b3d7 | `album-delete-offline.test.tsx`, "right after Photos learned of the link" |
| 2 | `readLinks` drops its answer from `lastLinks` when another change lands during the read, and `remove` then used `lastLinks` (T10). | The caller uses the read's own answer. Always storing the answer would bring a stopped link back on screen. | 29d5bce | `albums-on-a-computer.test.tsx`, "only its own read found" |
| 3 | Web Photos ran no changes in turn, and the phone did (P2, T10). | One queue per album or photo, as on the phone. Blocking the dialog's "Cancel" would trap the member. | 50769fa | Same file, PHOTOS-SHARE-077 |
| 4 | A stalled read ended after minutes as "cloud request failed", which counts as never reached (T2, T13). | One limit of 20 seconds over the read and its retries, which counts as busy. | 726c1a0 | Same file, PHOTOS-SHARE-074 |
| 5 | `raceDeadline` abandoned the request, and the retry loop repeated it (T8, T12). | Abort the request at the limit, and repeat only a request that the cloud turned away. | e76cd3d | `public-links.test.ts`, "withdraws a request" |
| 6 | A first read that passes waiting photos shows up to two pages, and the next reload asked for one (T17). | A reload asks for at least what the grid shows, within the limit of 10 pages. Reading exact counts would need many small queries while photos wait. | c2db8a8 | `library-reload.test.tsx`, "when the files of the newest ones arrive" |
| 7 | Late messages claimed an unknown outcome (T17, T18). | "may not have". | 575df55 | PHOTOS-MOB-148, PHOTOS-SHARE-076 |
| 8 | The end of a deletion closed whatever was open (T10). A failure named no album. | Close only the deleted album's own view, and name the album. | ab11077, cdc01dd, bb1ca91 | "leaves another album open", both suites |

Commit fb7796a adds the tests of section 4 and the scenarios of section 6.

## Declined

- **A link that another device makes between the stop and the deletion stays live.** The window is about a second, and no order of calls in the app closes it. The deletion also removes the album's labels, so the link shows no photo. Asking the cloud again after the deletion only moves the window.
- **A request that the cloud already received can land after the abort.** The phone cannot recall it. Stop and delete read the links again, so a second attempt finds such a link.
- **A retry of the extra sync can outlive a sign-out.** The sign-out closes the database, and the retry fails on its first read, before any request.
- **"Stop sharing" ends at the first link that fails and leaves the rest for "Try again".** The screen says "Sharing may still be on.", which is true.
- **Web "Replace link" stops the other links first, so it can end sharing when another device stopped the shown link.** The failure leaves less public, and the dialog shows the error.

## For the user

### D1. Design finding: the local data server should say whether it reached the cloud

- Where: `forwardToCloud` in starkeep-core's `apps/local-data-server/server.ts`, and `NEVER_REACHED` in `photos/src/routes/public-links.ts`. Rows T2 and T4.
- Problem: a reworded message in starkeep-core stops members on an offline or cloudless computer from deleting any album, and no test in either repository notices.
- Recommendation: add a `code` to the four answers, such as `cloud-not-configured`, `not-signed-in` and `cloud-unreachable`, beside the unchanged `error`. Photos reads the code first, and keeps the texts as a fallback for a local data server of an older release. starkeep-core's `cloud-proxy-seam.test.ts` asserts the codes.
- Alternative: assert the four texts in that starkeep-core test. The test is smaller, and Photos keeps parsing prose.
- Effect on this PR: none. The change fails safe for a live link, so the PR can merge before the starkeep-core change.

## Test runs

- `pnpm scenario-marks unit`, the full unit tier, on fb7796a: 2369 passed, 0 failed, 5 skipped. The count of passed tests includes tests that fail as expected. The tool ran with its default number of workers, not with `--maxWorkers=2`. Later commits change only `scenarios/` and `pipeline/`.
- `pnpm check:links` and `pnpm typecheck` on fb7796a: no error.
- `pnpm check:scenarios` after the run: 448 scenarios, 0 errors.
- This review ran no tier 2, device or cloud test. `fast-track.md`, section "For the shipper", lists them. Tier 2 is still due, because web Photos changed.
