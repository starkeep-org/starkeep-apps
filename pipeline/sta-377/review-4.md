Reviewed head: 770b337bcfeb779cecb84a13183cbc7ef1b8ddba

# STA-377 review D, step 7: the move onto main

The review read 53b2c7b on main at c8d3772, and only what the move changed by hand: 69f02e7, 71bc142 and a76118c, and the new commit 302dcf3. Problems found:

1. No web test showed that the Albums tab drops the album in PHOTOS-SHARE-083, although the branch removed the scenario's defect line. Fixed in 770b337, which changes a test only.
2. Photos can say "Could not delete "Beach"" about an album that the cloud did delete, when the answer and the check after it both get lost and the member has left the album. Open as question D4, and older than this branch in its words.

No product code changed in this review.

## The five points of the brief

### 1. `remove` with `deleteIt`

| Case | What the member gets | Evidence |
| --- | --- | --- |
| The answer gets lost, and the cloud deleted the album | The album goes, also after a yes to "Delete anyway?", and its link stops after that yes | Two tests. Both fail when the check is taken out. |
| The deletion is refused, and the album still stands | "The album couldn't be deleted.", and the album keeps its photos | Test of PHOTOS-SHARE-092 |
| The request gets lost before it arrives | The browser's "Failed to fetch", and the album stays, which `decisions.md` leaves to STA-262, STA-264 and STA-265 | Code reading |
| The deletion is refused, and the check fails too | The same as a refused deletion | Test "says that the deletion failed when the page cannot read the albums after it" |
| The answer gets lost after a yes, and the check fails too | "Failed to fetch", and the album stays on the page although its row says deleted. The next press takes it away and stops its link | A temporary test, not committed. D4 covers a member who left the album. |
| A retry after a refused request | The album goes | Test of PHOTOS-SHARE-092 |

### 2. `makeLink` and `replaceLink` with `gone`

No concerns. Only `deleteIt` adds an album, after the deletion counts as done, so a failed deletion leaves nothing in `gone`. After a yes to "Delete anyway?" the deletion does not wait for a link change under way. `stopAfterDeletion` waits for that change and then stops its link, and a change that starts later finds the album in `gone`.

### 3. `onDelete` in `photos/app.tsx`

No concerns. `deleteAlbum` answers true only for its own press that deleted the album. "Keep album", a failure and a second press leave the view and the link dialog as they are.

### 4. The 8 s wait

The wait covers the retry's own time. The deletion and the check after it each pause 0.3 s and 0.9 s, 2.4 s together, and the test measured 2.2 s from the end of the click. The 8 s are only a limit. The member waits the same 2.4 s plus the requests before the message appears.

### 5. The removed defect lines

The tests of PHOTOS-SHARE-074 and PHOTOS-SHARE-083 fail when the page keeps a deleted album in its list, the second one since 770b337. The same edit also fails the tests of PHOTOS-SHARE-019, PHOTOS-SHARE-020 and PHOTOS-SHARE-093.

## The six questions

1. Problems: no concerns.
2. Functional changes: no concerns beyond D4. The decision entry of the move settles no owner question.
3. Design: no concerns.
4. Tests: finding 1.
5. Simplicity: no concerns. One `deleteIt` serves both deletions.
6. Scenarios: no concerns beyond finding 1. `pnpm check:scenarios` reports 0 errors.

## Fixed

- **Finding 1, 770b337.** The test of PHOTOS-SHARE-083 read only the album's row. It now also reads the list of albums that the page shows. The product code was correct, so the test passed at once, and it fails when `remove` leaves the album in the list.

## Declined

- **A committed test of the lost answer together with the lost check.** The temporary test passed, and the tests of PHOTOS-SHARE-092 and of the lost answer cover each half.

## For the user

### D4. Question: what does Photos say when it cannot tell whether a deletion happened?

- Problem: the header of the album alerts `Could not delete "Beach": Failed to fetch` after the member left the album. The sentence is false when the cloud deleted the album and both the answer and the check got lost.
- Shown by a temporary test: the row says deleted while the page shows "Failed to fetch". The words of the alert come from reading `album-header.tsx`. No run showed the alert in this case.
- Likelihood and harm: low. The connection must drop between the deletion and its answer. A second press finishes the deletion. After a reload instead, the album is gone, and a link that the member accepted with "Delete anyway?" may stay live, as that question says.
- Recommendation: `"Beach" may not have been deleted.` when the check fails too, like the link messages "The link may not have changed.". The wording belongs with STA-262, STA-264 and STA-265, so the recommendation is to leave it out of this PR. Proposed scope: Merge-safe.

## Test runs

Every run is on 770b337, the last commit with code.

| Run | Passed | Failed | Skipped or not run |
| --- | --- | --- | --- |
| `pnpm scenario-marks unit --workers 2` | 2530 | 0 | 5 |
| `pnpm scenario-marks integration --workers 2` | 74 | 0 | 15 |
| `pnpm scenario-marks e2e` | 22 | 1 (STA-362) | 2 |

- The failed end-to-end test is the uninstall test of STA-362, as expected. The harness came from starkeep-core at fc48a6a5.
- `pnpm check:links`, `pnpm check:scenarios`, `pnpm check:icons`, `pnpm typecheck` and the build of `photos` passed.
- The integration and end-to-end runs warned about changes outside `scenarios/`. `git status` showed none, and the friction entry of 2026-12-12 09:07 names the fault in the marks tool.
- This review ran no cloud test. The cloud journey last ran on 9d91b2f, before the move.
