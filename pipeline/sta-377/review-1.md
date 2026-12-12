Reviewed head: 56656ee24967fce9da63ab51da65a6047dc53a84

# STA-377 review A, step 5

The review covers `origin/fix/sta-366-phone-public-links..56656ee`. The three changes work, and the new order of a deletion is sound up to the last step. Problems found:

1. A failed album change could stay silent, or show its message on the next selection. Fixed.
2. A deletion that stops at its last step leaves labels that nothing ever removes, and a member can then make a public link that nobody can stop. Design finding D1.
3. The cloud journey's new step could fail on one busy answer. Fixed.

## 1. Problems

No concerns. The evidence in `fast-track.md` names the run or the test that showed each problem.

## 2. Functional changes

- **D1, traced and shown by a probe.** See section "For the user".
- F120 describes the platform's rule correctly, and Merge-safe holds. A row syncs whole and the later stamp wins, before and after this branch, on both databases. The branch changes no sync rule. It makes the loss reachable from web Photos, because a rename there failed before.
- No decision entry needs to become an owner question. "No repair of emptied albums" leaves a state that the member had confirmed, and "The order of a deletion" is cheap to reverse.

## 3. Design

### Where a deletion stops (rows T3, T8, T9, T23)

| Stop | The member sees | A visitor sees | A second press | After a reload |
| --- | --- | --- | --- | --- |
| Reading or stopping the links | The album, its photos, "The cloud isn't answering." or the platform's answer | The photos, until the link stops | Reads the links again and goes on | The same album, and the press works |
| Listing the photos, or writing the row | The album, its photos, "The album couldn't be deleted." | No link | Finishes | The same album without a link, and the press works |
| A batch of labels | The same message, and the album with every photo, although the row says deleted | No link | Lists the photos that are left and finishes | The album is gone. The labels stay for good (D1) |

Each step may run twice: the row patch names the state, and the list of photos names only the ones still labelled.

### A `PATCH` that matches no row (rows T1, T18)

No concerns. Both data servers answer 404 for a missing or a removed row, and 409 when the row carries a newer stamp, such as one from a device whose clock runs ahead. Photos treats both as a failure and claims nothing. Releases of starkeep-core before 2026-11-12 (5b57fa3c) answered 200 in both cases, which Photos cannot tell apart. The album list comes from the same rows, so only a stale page can reach the case. The review adds a test of the 404.

A rename of an album that another device deleted answers 200, because the deletion is a column, not a removed row. PHOTOS-SHARE-095 states that outcome.

### The repeats on 429 and 503 (rows T8, T12, T13)

No concerns. The callers are the list and the creation of albums, the patch, the list of photos of an album, and the label writes. The creation repeats with the same album id. The label writes set or clear one value.

- One change waits at most 1.2 seconds in pauses, and the refused requests themselves answer at once.
- A deletion sends one list request per 500 photos, one patch and one label request per 1,000 photos. An album of up to 500 photos pauses for at most 3.6 seconds.
- Photos' function and the gateway stop after 30 seconds. The pauses alone reach that limit at about 8,000 photos, and only when the cloud refuses every single request twice. The page then says "The cloud isn't answering.", and a second press goes on with the photos that are left.
- A waiting request keeps one of the account's 10 function slots for up to 1.2 seconds per step. The page asks for links with the same pauses, so the cost is accepted already.

### The message of a selection (row T18)

Finding 1, a defect. `SelectionLayer` in `photos/src/photos-ui/components/albums/selection-layer.tsx` let Escape end a selection during a change, although "Clear" is disabled then. The failure arrived with no bar to show it, which breaks R4. The next selection then showed the old message. See section "Fixed".

## 4. Tests

- The new tests fail on the old route. With `photos/src/routes/albums.ts` of the base branch, all 15 album tests of `album-changes.test.tsx` fail, 3 tests of `album-routes.test.ts` fail, and 7 tests of `albums-on-a-computer.test.tsx` fail, with `NOT NULL constraint failed` in the refused writes.
- `photos-tables.ts` builds the tables with `registerAppSyncableNamespace` from the manifest. The local installer runs the same functions in two steps, and both data servers answer through the same factory and `rowWriteResponse`. The stand-in therefore refuses what SQLite refuses. Postgres runs only in the cloud journey, as the file says.
- Finding 3: the last check of the new journey step asked the cloud once. See section "Fixed".
- "The album couldn't be saved." and "The album couldn't be changed." have no test of their words. PHOTOS-SHARE-007, 016 and 017 will pin the final words with STA-264, STA-265 and the open questions, so a test now would pin a provisional text.

## 5. Simplicity

No concerns. `ask`, `send` and `patchAlbumRow` each carry one rule, and the four development dependencies replace a hand-written rule.

## 6. Scenarios

`pnpm check:scenarios` reports 459 scenarios and 0 errors. Every requirement has a scenario or, for R5 and R6, a test. PHOTOS-SHARE-093 states in a note that a reload loses the album, and D1 proposes the missing scenario.

## Strings

| String | Words | Rule |
| --- | --- | --- |
| The albums couldn't be read. | 5 | One short sentence for an error |
| The album couldn't be saved. | 5 | The same |
| The album couldn't be renamed. | 5 | The same |
| The cover couldn't be set. | 5 | The same |
| The album couldn't be deleted. | 5 | The same |
| The album couldn't be changed. | 5 | The same |

No album answer carries the data server's text any more. The text goes to the log.

## Fixed

| # | Finding | Fix and why | Commit | Test |
| --- | --- | --- | --- | --- |
| 1 | A failed change stayed silent after Escape, and its message showed on the next selection (T18). | Escape waits for the change, as "Clear" does, and a new selection starts without a message. Clearing the message alone would leave the failure silent. | bfd0a8a | `album-changes.test.tsx`, "still says so when the member presses Escape …" and "keeps a failure out of the next selection"; both failed before the fix |
| 3 | The last check of the journey's album step failed on a single 503 (T13). | The check runs through `steady`, like the rest of the step. | f290ec0 | No cloud run yet; the type check of `tsconfig.e2e.json` passes |

Commit bfd0a8a also adds "never claims a rename of an album whose row is not there", which passed before and after the fix.

## Declined

- **A deletion that fails at its last step says "The album couldn't be deleted." although the row says deleted.** Reporting success instead would hide the labels that are left, and the member would have no reason to press again. The message leads to the press that finishes the work.
- **Putting the album back after a failure at the labels.** After a first batch has left, the album would come back with fewer photos, which is problem 2 of the ticket.
- **A time budget for the repeats.** Only an album of thousands of photos on a cloud that refuses every request twice reaches the limit, and a second press resumes.

## For the user

### D1. Design finding: finish a deletion that stopped at its last step

- Where: `DELETE` in `photos/src/routes/albums.ts`, and `remove` in `photos/src/lib/use-albums.ts`. Rows T9, T22 and T23.
- Problem 1, shown by a probe: a deletion fails at the labels, and the member reloads. The album is gone and its three photos keep its label. Nothing in web Photos or on the phone lists a deleted album, so nothing ever removes the labels. Each one counts toward the 32 albums of a photo.
- Problem 2, shown by the same probe: the page still shows the album after the failure. The member presses "Public link…" and "Create link" instead of "Delete album", and then reloads. The cloud holds a live link to the three photos, the album is gone, and Photos has no button to stop the link. Question F110 set out to prevent such a link. `pipeline/sta-366/review-1.md`, section "Declined", accepts a late link because the deletion removes the labels, and that reason does not hold here.
- Likelihood: low. The cloud must refuse the label request three times within about 1.2 seconds, after it took the row. Problem 2 also needs a member who shares an album that they just tried to delete.
- Other ways to the same labels: a phone that was offline, or a second browser, adds photos to an album after another device deleted it.
- Recommendation: let the page finish the work. `GET /api/albums` also returns the ids of albums whose row says deleted. Once the library has loaded, the page runs its own `remove` for each such id that a photo still carries. `remove` already stops the links, writes the row and takes the photos out, and each step may run twice. The change is small, costs no request in the normal case, and acts only on a row that says deleted, never on a missing row. It covers every way above.
- Alternative: refuse a link to a deleted album in `POST /api/public-links`. That closes problem 2 only, and costs one more request for each link.
- Effect on this PR: the branch leaves the product better than its base, where no deletion worked. The finding need not hold the merge if a ticket carries it.
- The review leaves the code as it is, because the change adds a background deletion on page load.

A scenario for the fix:

```gherkin
@cloud
Scenario: A member who reloads after a deletion stopped halfway finds the album gone, its link stopped and its photos free of it
  Given the member pressed "Delete album" for "Beach" in cloud Photos
  And the cloud became too busy to take the photos out of the album
  When the cloud answers again, and the member reloads Photos
  Then the Albums tab does not list "Beach"
  And no public link to "Beach" opens
  And the photos of "Beach" count one album fewer toward the 32 albums that a photo may join
```

## Test runs

- `pnpm scenario-marks unit --workers 2` on bfd0a8a: 2407 passed, 0 failed, 5 skipped.
- `pnpm scenario-marks integration --workers 2` on bfd0a8a: 74 passed, 0 failed, 15 skipped.
- f290ec0 changes only `photos/e2e-aws/photos-journey.test.ts`, which neither tier runs. The type checks of `pnpm typecheck` and of `photos/tsconfig.e2e.json` passed with that change.
- This review ran no tier 2 and no cloud test. Tier 2 last ran on b0e8018, before the change to the selection bar, so step 7 runs it again.
