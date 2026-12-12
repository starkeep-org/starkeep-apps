Reviewed head: e2c7d1615c550530276f635ff4c7e88d99fa0592

# Review 2 of STA-366, STA-367 and STA-368 (reviewer B, step 5)

The review covers `b8f4b18..e2c7d16`, PR #93, with the ten fix commits of review 1. Rows such as T8 name the trigger row of `review-properties.md` that led to a finding.

## Problems found

1. In web Photos, a second "Create link" made a second link when the first one had lost its answer and a busy cloud turned away the read before the second. Fixed.
2. Web Photos counted "Stop sharing" as done when it could not read the links first, although another device's link stayed live. Fixed.
3. On the phone, "Create link" stayed on "Creating…", and "Delete album" did nothing, when the cloud's answer broke off midway. Fixed.
4. The phone gave up on a link change after 20 seconds, and the cloud can make the change for 30. The link then went live without Photos showing it. Fixed.
5. The phone warned "Its public link stops working too." about a link that had already expired. Fixed.
6. "Delete album" said "The cloud isn't answering." (web) or "The album's public link could not be stopped." (phone) when the cloud had answered and refused to list the links. Fixed.

The findings of review 1 are resolved (section "The findings of review 1").

## 1. Are these the right problems?

No concerns. The problems match the tickets, and each names the test that showed it.

## 2. Are these the right solutions?

- **Defects, fixed.** Problems 5 and 6 above.
- **Decision entries.** No entry settles an owner question. This review adds two entries: how long a change waits, and what "Delete album" says about a refusal.

## 3. Is the design sound?

### The late and repeated sequences

| Sequence | Phone | Web Photos |
|---|---|---|
| A creation times out, then the member stops or deletes | Defect, fixed (problem 4). A change now waits 35 seconds, longer than the cloud works on it. | No limit on a change, so nothing lands after Photos gave up. The local data server or the gateway ends a request that hangs. |
| A creation loses its answer, then the member creates again | The change fails when its read fails, and finds the first link otherwise. | Defect, fixed (problem 1). |
| A stop times out, then the member deletes the album | The deletion reads the links again, and "Not found" counts as stopped. | Same. |
| Two screens for one album on two devices | Each change reads first. Two creations at the same moment still make two links, and the next stop ends both. | Same. |
| Photos restarts between a timeout and the late landing | The launch and each opening of the link screen read the links again. | A page load reads them again. |

### Rules that the phone and web Photos both hold (row P2)

| Rule | Result |
|---|---|
| Which link shows | One function in `packages/photos-albums` |
| A change reads the links first, and fails without a read | Differed, now equal (problems 1 and 2) |
| A stop or a deletion covers every link | Equal |
| A replacement leaves one address | Equal result. The phone keeps the link that lasts longest by the fresh read, and web Photos keeps the link that the dialog showed. |
| Changes of one album or photo run in turn | Equal |
| A link that is already gone counts as stopped | Equal |
| An answer with an error keeps the album, and no connection deletes it without a known link | Equal, with equal words since the fix of problem 6 |
| The question warns only about a link that opens | Differed, now equal (problem 5) |
| A failed change that landed after all counts as done | The phone only. Web Photos shows the error, and the next read shows the link. No message is false, so the difference stays. |
| A limit on a change | The phone only, because React Native's `fetch` has none of its own |

### The grid after c2db8a8

- A deleted photo leaves the grid, because the read by ID keeps the filters of the library: no tombstone, no stand-in and no `photos/derived` label. The phone has no feature that hides a photo.
- A photo that lost its file leaves the grid, because `resolveLibraryItems` judges every kept photo again.
- A measurement over SQLite held 20,000 photos with files and 1,000 newer ones that wait, with 90 photos per page. One reload read 990 rows for a grid of one page, and 1,800 rows for a grid scrolled to the end. Each took 22 queries of the record table and about 0.2 seconds on this Mac. No phone measurement exists.
- The grid can grow by a page per reload while the number of waiting photos changes, up to 10 pages. `decisions.md` records the choice.

### Design finding D1

D1 is settled, and this review checked only the direction of the failure. A text that `NEVER_REACHED` does not match sets `answered: true`, so web Photos keeps the album. Since the fix of problem 6, the member then reads the server's own words and not "The cloud isn't answering."

## 4. Is the test coverage strong enough?

- Seven new tests failed before their fixes. They cover the six problems, and problem 6 has one on each platform.
- The web test for PHOTOS-SHARE-080 passed from the start, because web Photos already ignored expired links.
- `onDelete: node.sendChanges` in `photos-mobile/src/platform.ts` still has no unit test, as review 1 says. The shipper's device check covers it.

## 5. Is it as simple as it can be?

The change adds about 900 lines of source with its comments, 1,570 lines of tests and 1,100 lines of scenarios and pipeline files. The fixes of this review leave the source a few lines shorter. Removed here:

- The link screen's second check for a change that landed after all. `useLinks` already makes that check after each change.
- The cleanup of the phone's queue of changes, which web Photos never had. The queue holds one finished promise per album or photo.
- `knownLinks` in web Photos, a fallback to an older list, which caused problems 1 and 2.

A simpler design could also drop these parts, and each carries a promise, so they stay:

- The late messages go away if the owner picks option 2 of F113.
- The separate memory of the last good read on the phone (`lastRead` in `use-links.ts`) goes away once STA-266 stops links after a reconnect.
- `answered` and `NEVER_REACHED` in web Photos go away once the local data server sends a code (D1).
- The read by ID in `rereadLibrary` could go if a reload kept the old grid without checking it. Deleted photos would then stay.

## 6. Do the scenarios hold up?

- Added PHOTOS-SHARE-079 (a repeated creation in web Photos, F111) and PHOTOS-SHARE-080 (an expired link, on both platforms). `owner-questions.md` carries the block of PHOTOS-SHARE-079.
- The phone uses up its reserved range with PHOTOS-MOB-149, so PHOTOS-SHARE-080 covers both platforms.

## Visible strings

This review adds no string. "Delete album" can now show the cloud's own words after a refusal, as the link screen already does. Every other string of review 1's table is true in each case that shows it.

## The findings of review 1

| # | Resolved | Checked in |
|---|---|---|
| 1 | Yes | `remembering` in `use-links.ts` |
| 2 | Yes | `remove` in `use-albums.ts`, which still uses the read's own answer |
| 3 | Yes | `inTurn` in `use-albums.ts` |
| 4 | Yes | `readLinks` in `use-albums.ts` |
| 5 | In part: the limit stayed below the cloud's own | Problem 4 of this review |
| 6 | Yes | `reload` in `use-library.ts` |
| 7 | Yes | `lateFailureText`, `public-link-dialog.tsx` |
| 8 | Yes | `AlbumView.tsx`, `app.tsx` |

## Fixed

| # | Finding and row | Fix, and why it won | Commit | Test that failed first |
|---|---|---|---|---|
| 1, 2 | `currentLinks` used the last known links when the read failed (P2, T2, T8). | The change fails, as on the phone. Keeping the fallback for a stop alone would still call a partial stop done. | 00eff42 | `albums-on-a-computer.test.tsx`, "a link change while the cloud turns away the read before it", two tests |
| 3 | `callOnce` took an unreadable body for an empty one, and reading it threw past every handler (T12, T18). Main cleared the button in that case. | An answer that breaks off counts as no answer. Catching the error in each screen would need three handlers. | 8a84153 | `public-links.test.ts`, "breaks off" |
| 4 | `LINK_TIMEOUT_MS` of 20 seconds is below the `timeout` of 30 of the `api` function in starkeep-core's `cloud-data-server-program.ts` (P1, T12). | A change waits 35 seconds, and a read keeps 20. Remembering unfinished requests would add state that a restart loses. | d3dadba | `public-links.test.ts`, "as long as the cloud can still make it" |
| 5 | `knownLink` counted expired links (P2, T18). | The question counts links that still open, and the deletion still stops every link. | f030454 | `album-delete-offline.test.tsx`, PHOTOS-SHARE-080 |
| 6 | "Delete album" mapped every answer to fixed words (T18). | Both platforms show the cloud's own words. | 19e09fb | Both suites, "says what the cloud said" |
| 7 | Two guards changed no result (question 5). | Removed. | 3927834 | Existing tests pass before and after |

## Declined

- **A link made for an album while its deletion runs stays live.** The member must confirm the deletion and then create a link in the same album before the deletion ends. The link shows no photo, because the deletion removes the album's labels.
- **A phone that loses the answer to a creation and then its connection deletes the album.** Photos knows no link then, and STA-266 owns the deletion without a connection.
- **The read by ID passes one SQL variable per photo of the grid**, and SQLite allows 32,766. A member must scroll past that many photos in one launch while more than 10 pages wait, and a reload then cuts the grid to 10 pages. A split query adds code for a case nobody reaches.
- **One shared module for the link changes of both platforms** would end the pairs of section "Rules that the phone and web Photos both hold". The two sides differ in their clients, their error types and their state, so the shared part needs an interface with two implementations. STA-266 changes both sides again, and that work can judge it better.

## For the user

Nothing new. F110 to F113 and Q94 stay open.

## Test runs

- `pnpm scenario-marks unit --workers 2`, the full unit tier, on 400e493: 2377 passed, 0 failed, 5 skipped. The count of passed tests includes tests that fail as expected.
- `pnpm check:links` and `pnpm typecheck` on 400e493: no error.
- `pnpm check:scenarios` after the run: 450 scenarios, 0 errors.
- Later commits change only `scenarios/` and `pipeline/`.
- This review ran no tier 2, device or cloud test. `fast-track.md`, section "For the shipper", lists them.
