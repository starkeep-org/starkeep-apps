Reviewed head: 8012dcc9186787066a20274e88b7baa7601cf0ee

# STA-377 review B, step 6

The review covers `origin/fix/sta-366-phone-public-links..8012dcc`, and gives most of its time to `5408892..bd4217d`. Problems found:

1. The cleanup on load could take the photos out of an album that had come back from another device. Fixed for a page whose photos arrive late. One narrower way is left, design finding D2.
2. The cleanup sent one request per deleted album, all at once, to a cloud that runs 10 functions at a time. Fixed.
3. A failed deletion could show "Cannot read properties of null …" to the member. Fixed.
4. "Replace link" pressed during a deletion warned about the link of an album that was gone. Fixed.
5. A failed album change stayed silent when the member had taken the last photo out of the selection. Fixed.

Four commits change logic: 2062727, 8e69a3b, a80180f and 523342c.

## 1. Problems

No concerns.

## 2. Functional changes

- **Decision entries.** No entry needs to become an owner question as the code stands. If the coordinator accepts D2 instead of fixing it, the rest risk decides which photos an album keeps, and belongs in question F120.
- **The link that another device makes during a deletion** stays open, as the decision entry "A link made during the deletion" says. After this review, "Stop sharing" and "Replace link" still stop such a link when the member presses them during the deletion.

## 3. Design

### Can the cleanup empty an album that a member still has? (rows T2, T3, T10)

| Case | Answer |
| --- | --- |
| The photos and the albums come from different moments | Yes before the fix, shown by a test. The page reads the albums once. When the library failed to load, the page asked for it again every 30 seconds, and the cleanup then used a list of albums that could be hours old. The page now reads the albums again right before each removal. |
| Another device brings the album back with a later rename (F120) | The same test covers it. The time between the new read and the removal is one request. D2 describes what is left. |
| The page stays open for hours | No. The cleanup runs once for each load, so a later refresh of the photos never starts it. |
| The page holds only a part of the library | No. The cleanup removes labels only from photos on the page, so a missing photo keeps its label. The page loads the 500 newest photos (`listPhotos` asks for one page), so labels on older photos stay for good. The option recommended in D2 ends that too. |
| The album has no row on this computer yet | No. The album is in neither list, and an existing test covers it. |
| The read of the albums fails or breaks off | No. The attempt ends without a removal. |

### Load on the cloud (rows T12, T13, T15)

The requests must run one after another. Each one holds two functions in the cloud, Photos' own and the data server's, so five deleted albums fill the account's 10 slots while the page asks for its tiles. The cleanup now takes one album at a time and stops at the first failure. A page load repeats at most the first failed album, which costs one read, one removal and its two repeats. A load with no label left sends nothing, as before.

### A deletion answers with success once the row is written (rows T8, T18, T22)

| Exit | What the member gets | Verdict |
| --- | --- | --- |
| The answer gets lost after the row | The page reads the albums, and the album goes | Correct, tested |
| The gateway's 30 seconds run out while labels are left | The same | Correct, because the row is the first write |
| The time runs out before the row is written | "The cloud isn't answering.", and the album stays. A second press finishes | Correct |
| The data server cannot be reached after the row | The route throws, and the page reads the albums | Correct |
| `listAlbums` fails after the failed deletion | The first failure's message, and the album stays. A second press finishes | Correct, except for an answer that broke off: finding 3, fixed |
| "Create link" during the deletion | No link, and the dialog closes | Correct, tested |
| "Replace link" during the deletion | The dialog closed, and then an alert said "Beach: The link may not have changed." | Finding 4, fixed |
| "Stop sharing" or a new lifetime during the deletion | Nothing is left to change, and nothing fails | Correct |
| The deletion fails while a link change waits | The link change runs as usual | Correct |
| The album page, its selection or its link dialog is open | Each closes with the album. A dialog about another album or a photo stays | Correct |
| The member opened another view meanwhile | The view stays | Correct |

### The selection bar (row T18)

Finding 5. The bar now stays while a change runs and while it shows a failure, also with nothing selected. It then reads "0 selected" and offers only "Clear"; Escape works too. The alternative, a selection that the member cannot change during a request, needs a lock in the grid and does not cover a photo that another device deletes meanwhile.

## 4. Tests

Each fix has a test that failed before it. The new step of the cloud journey repeats a deletion when labels are left, so it cannot show a deletion that never frees a photo at the first attempt; the unit tests and tier 2 cover that.

## 5. Simplicity

No concerns. The cleanup stays one hook.

## 6. Scenarios

PHOTOS-SHARE-098 is new and covers finding 1. `pnpm check:scenarios` reports 0 errors. The other findings refine PHOTOS-SHARE-091, 092, 093 and 097, whose outcomes do not change.

## Strings

The change adds no string. "0 selected" (2 words) is a new state of an existing one.

## Findings of review-1.md

- Finding 1 (silent failure after Escape): resolved, and finding 5 above closes the gap that its fix left.
- Finding 3 (one busy answer in the cloud journey): resolved. No cloud run has covered it yet.
- D1 (a deletion that stopped halfway): resolved. A member can no longer share the deleted album from the page that deleted it, and the next load frees the photos within the limits of D2.

## Fixed

| # | Finding | Fix and why | Commit | Test in `album-changes.test.tsx` |
| --- | --- | --- | --- | --- |
| 1 | The cleanup used an old list of deleted albums (T2). | The page reads the albums again before each removal. A time limit on the old list was the alternative, and any limit leaves a gap. | 2062727 | "leaves the photos in an album that came back …" |
| 2 | All cleanup requests ran at once (T13). | One album at a time, and the first failure ends the attempt. | 2062727 | "frees the photos of several albums one request at a time …" |
| 3 | An answer that broke off showed a script error (T18). | The page treats it as a list that could not be read. | 8e69a3b | "says that the deletion failed when the page cannot read the albums after it" |
| 4 | A false warning about a link (T18). | "Replace link" does nothing more once the album is gone, after it stopped any other link. | 523342c | "warns of no link once the album is gone …" |
| 5 | A silent failure after the last photo left the selection (T18). | The bar stays until the member has the message. | a80180f | "still says so when the member takes the last photo out …" |

## Declined

- **Reading the albums once for the whole cleanup instead of before each album.** The second read costs one request per album that still has labels, which is rare, and it keeps the gap to one request.
- **Going on with the next album after a failure.** A busy cloud would get up to three more requests per album, and the next load tries again anyway.

## For the user

### D2. Design finding: the cleanup can still remove photos that were added to an album on its way back

- Traced in starkeep-core, not shown by a test. Rows T2 and T10.
- Labels and album rows sync on two separate channels: labels on Drive's, and rows on Photos' own (`startDriveEngine` and `startEngineFor` in `apps/local-data-server/sync-supervisor.ts`). Each channel has its own schedule and its own pause after a failure.
- Sequence: the member deletes "Beach" on the laptop. A computer that was offline renames "Beach" and adds a photo to it later. The computer syncs, and the photo's label arrives before the album's row. A page that loads in that moment reads "deleted", and takes the new label away. The row then arrives, and "Beach 2026" is back without the added photo, on every device.
- Reading the albums again does not help, because the data server itself still says "deleted".
- Likelihood: low. It needs the conflict of F120 and a page load between the two channels, usually seconds. A channel that fails and pauses makes the gap longer.
- Harm: photos leave an album that the member has, without a message. The removed labels stay in the database.
- Option 1, recommended: the cleanup removes only labels older than the deletion, which are the ones the deletion itself should have removed. A route of Photos reads the album's row and its labels through `GET /data/labels`, which returns each label's `updated_at`, and compares the two stamps. It replaces the page's second read, and also reaches the photos beyond the 500 that the page loads. A photo that an offline device adds to a deleted album then keeps its label.
- Option 2: accept the gap, and name it in question F120.
- The test that would show it: the label of a photo stamped after the deletion, a row that still says deleted, a page load, and then the row that brings the album back. The stand-in keeps no stamp for a label, so the test needs that first.

### D3. Question: what does Photos say when the browser itself is offline?

- Traced. `call` in `photos/src/lib/albums-client.ts` passes the browser's own error on, so a rename in cloud Photos without a connection says "Failed to fetch" in Chrome. Requirement R4 asks for one short sentence. The behaviour is older than this branch and covers every album call.
- Recommendation: leave it to STA-262, STA-264 and STA-265, which wait for the words of questions Q75 to Q77.

## Test runs

- `pnpm scenario-marks unit --workers 2` on 523342c: 2418 passed, 0 failed, 5 skipped.
- `pnpm scenario-marks integration --workers 2` on 523342c: 74 passed, 0 failed, 15 skipped.
- `pnpm typecheck` passed on 523342c.
- A first unit run on a80180f was stopped by this review before it ended, because finding 4 changed the code. It wrote no mark.
- This review ran no tier 2 and no cloud test. Tier 2 last ran on bd4217d, before the change to the selection bar.
