Reviewed head: 2f8471ea88a698ea99874a10c84256f5dfa8dd3c

# STA-377 review C, step 6

The review covers only `8012dcc..e3b0b84`. Problem found:

1. No test showed that the link buttons still work after a failed deletion. Fixed with a test in 85e96f4.

The review committed no change of logic, and it has no design finding.

## The five points of the brief

1. **The cleanup on load is gone.** No code, scenario, test state or sentence of the PR text promises it. `deletedIds` stays in the answer of `GET /api/albums`, because the check after a lost answer reads it. `decisions.md` and `review-2.md` keep the history, and the last decision on it reverses the earlier one.
2. **`gone` holds.** The page adds an album only after the deletion counts as done, and link changes of one album wait for the deletion. A new link and a replaced link both check `gone` before their request. A failed deletion never adds the album.
3. **The check after a lost answer holds.** `listAlbums` can reject, answer with an error, break off midway, or lack the list of deleted albums. Each case keeps the album and shows the failure of the deletion itself. That failure is one short sentence, except for the browser's own "Failed to fetch", which `decisions.md` leaves to STA-262, STA-264 and STA-265.
4. **The selection bar holds.** It goes away after a success, "Clear" and Escape. The failure shows in the bar or in the album picker, never in both. No effect runs in a loop: the filter of the selection returns the same object when nothing changes, and the message clears only when a selection starts or ends. Another album or tab mounts a new bar.
5. **Each added test fails without its change.** The table shows the temporary edits. None is committed.

| Temporary edit | Unit tests that failed |
| --- | --- |
| An answer that breaks off is not caught | "says that the deletion failed when the page cannot read the albums after it" |
| "Replace link" does not check `gone` | "warns of no link once the album is gone …" |
| The bar shows only while a photo is selected | "still says so when the member takes the last photo out …" |
| "Clear" keeps the message | The same |
| "Remove from album" stays enabled with no photo selected | The same |
| Escape works only while a photo is selected | The same |
| The album counts as gone before its deletion succeeds | None on 2f8471e; "still makes and replaces a link after the deletion failed" since 85e96f4 |
| A success keeps the selection | None; tier 2 covers it |

## The six questions

1. Problems: no concerns.
2. Functional changes: no concerns. Taking the cleanup out matches the decision entry "No cleanup on load".
3. Design: no concerns.
4. Tests: finding 1.
5. Simplicity: no concerns.
6. Scenarios: no concerns. `pnpm check:scenarios` reports 0 errors, and PHOTOS-SHARE-093 names the label that stays (STA-379).

## Fixed

- **Finding 1.** The new test makes a link and replaces it after a failed deletion. The code was correct, so the test passed at once, and it fails with the edit in the table.

## Declined

- **A unit test that the bar goes away after a success.** `photos/e2e/photos-app.spec.ts` checks it after "Create and add" and after "Set as cover". The code of that path did not change in this range.
- **The words after "Replace link" waited for a deletion that stopped the link and then failed.** The page asks the cloud to replace a stopped link, and shows the cloud's own answer. This is a reading of the code, not shown by a test. The behaviour is older than this range, and the buttons work again after it.

## Test runs

- `pnpm scenario-marks unit --workers 2` on 85e96f4: 2414 passed, 0 failed, 5 skipped.
- `pnpm scenario-marks integration --workers 2` on 85e96f4: 74 passed, 0 failed, 15 skipped.
- The type check of `photos` passed on 85e96f4.
- This review ran no tier 2 and no cloud test. Tier 2 last ran on e3b0b84, and no product code changed since.
