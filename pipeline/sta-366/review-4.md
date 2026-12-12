Reviewed head: be7148793b84769451d5a107df851576eff87bed

# Review 4 of STA-366, STA-367 and STA-368 (reviewer D, step 6)

The review covers the code of `fe729a7..2cc2860` and the callers it changes. Rows such as T17 name the trigger row of `review-properties.md` that led to a finding.

## Problems found

1. On a computer, a member made a link, the read after it failed, and the computer lost the cloud. "Delete album" then deleted the album without a word about the link, and the link stayed live. Fixed.
2. The same happened on the phone. Fixed.
3. In web Photos, a list of links that broke off after "Create link" left the dialog offering "Create link" beside the text "Cannot read properties of null", while the new link was live. Fixed.
4. In web Photos, a list with the link that arrived after a newer read had failed got lost. "Delete album" on a computer that lost the cloud then left the link live. Fixed.
5. The web link dialog offered "Create link" while a newer read had overtaken its own, although the dialog's own read had brought a link. The state lasted until the newer read answered. Fixed.
6. Cloud Photos still gives up after 10 seconds. The manifest value alone does not solve D3 (section "D3: the limit of 10 seconds").

## Merge as it is, or wait for D2?

**The PR should merge without D2**, once the owner questions, the device checks and the cloud checks are done. Reviewer D changed logic again, and no later reviewer has read `2808a19`, `50fa4d7` and `b62fb5d`.

- Each cell that remains needs a slow cloud or a lost connection at one exact moment. The next opening of the link screen shows the link, unless its album is gone.
- Main leaves links live in far more common cases, such as two links or a link from another device.
- D2 removes the cause of this kind of defect, and it belongs to starkeep-core.

## Question 1: did the four fixes open a new way to a live link that Photos denies?

**Yes, two, both from commit 3234513.** That commit made web Photos depend on the read after a change. Problem 1 and problem 3 are the two ways that this read can fail. At fe729a7 the page added a created link to its own list, so the test of problem 1 passed there.

- Problem 2 is the phone's counterpart of problem 1, and this PR had it from the start.
- Problem 4 exists at fe729a7 too.
- Problem 5 is a wrong offer for a moment. A press on "Create link" makes no second link, because the change reads the links first.

The fix of the phone's broken list (9f7573f) and the fix of the overtaken read (460d4a5) opened nothing. The platform answers every successful link request with JSON, the deletion included, so no complete answer counts as broken off.

### The table of review 3

The cells match the code, with these corrections:

- "Create; answer received" in web Photos held only while the next read also succeeded or failed cleanly (problem 3).
- "Delete album; no connection" names STA-266 as the owner. Requirement R7 keeps the album when Photos knows of a link, and problems 1, 2 and 4 broke R7.
- The note on cells that remain gains **d**: the answer to a creation gets lost, the read after it fails too, and the member then deletes the album without a connection. Photos said "The link may not have been created." and knows of no link, so it deletes the album. STA-266 covers the case. This comes from code reading.

## Question 2: web Photos reads, changes and reads again

The results come from code reading, except where a test is named.

| Case | Result |
|---|---|
| Two quick changes to one album or photo | They run in turn, and the second one reads the links after the first. |
| A change while the first read of the page runs | The change reads for itself. A late first read no longer counts once a newer read answered. |
| The dialog closes or switches album midway | The change goes on, and a failure names its own album. The new dialog reads for itself. Problem 5 was the exception: **fixed**, PHOTOS-SHARE-081. |
| The second read fails after a change that worked | The dialog says that Photos cannot reach the cloud, and "Try again" shows the link. Problems 1 and 3 were the exceptions: **fixed**. |
| The cost for many albums | One request returns all links of the member, so the number of albums does not matter. |

A change now sends two reads instead of one, one after the other. An opening of the dialog sends one, and "Delete album" sends two, or three when it stopped a link. A busy cloud adds up to two repeats to each read. The dialog's buttons stay inactive until the second read ends, which takes 20 seconds at most.

## D3: the limit of 10 seconds

**This review did not raise the limit, because the install check depends on it.** `measureColdStart` in starkeep-core's `packages/admin-installer/src/post-install-probe.ts` times the first request to the handler `static` against `timeoutSeconds`. The installer warns above half of the value and fails the install above four fifths.

- With 10 seconds, a start of 8 seconds fails the install. With 30, the check stays silent up to 15 seconds and fails at 24.
- The handler `static` serves every route of cloud Photos. A hanging request would hold one of the account's shared concurrent executions, 10 in a new account, three times as long.

D3 needs one of these:

- Option 1: starkeep-core gives the install check a limit in seconds of its own, and the manifest then says 30.
- Option 2: the manifest gives `/api/public-links` a handler of its own with 30 seconds. The install check and the other routes stay as they are, and Photos gets one more Lambda function with its own cold start.
- Recommendation: Option 1, because option 2 adds a cold start to the first link request of a visit.

Neither option closes the gap fully. The gateway ends a request after 30 seconds, and the cloud starts its own 30 seconds later than Photos does. D2's key on a creation closes it.

## The six questions

1. **Problems:** no concerns.
2. **Solutions:** no concerns beyond the problems above. The three decision entries of review 3 settle no owner question.
3. **Design:** the read after each change is the right rule for what the screen shows. What Photos knows about links for a deletion without a connection is a separate fact, and both clients now keep it apart from the screen.
4. **Tests:** review 3 tested no read that fails after a change that worked. Five new tests cover it. Each failed before its fix, and the removal of each part of the fix in `use-albums.ts` failed one of them.
5. **Simplicity:** on the phone, the remembered links moved into the client's own closure, which removed two refs and one reset. The closure also keeps a late answer of an earlier sign-in out of the next one.
6. **Scenarios:** PHOTOS-SHARE-081 cites the test of problem 5. The tests of problems 1, 2 and 4 name no scenario. They follow R7, as the older test "keeps the album when the connection drops and Photos knows of a link" does, and PHOTOS-SHARE-021 states another outcome for the same case under Q78. STA-266 settles both.

## Visible strings

No new string. "The cloud isn't answering." (4 words) replaces "Cannot read properties of null" where a list of links breaks off.

## Fixed

| # | Finding and row | Fix, and why it won | Commit | Test that failed first |
|---|---|---|---|---|
| 1 | `lastLinks` in `use-albums.ts` came from reads only (P1, T2). | The page remembers each link it made. An edit of the list on screen would bring back the guards that review 3 removed. | 2808a19 | "keeps the album when the page made the link and could not read the links since" |
| 2 | `knownLinks` in `use-links.ts` came from reads only (P2, T2). | The same on the phone. | 50fa4d7 | "keeps the album when the connection drops right after Photos made the link" |
| 3 | `listPublicLinks` returned null for a list that broke off, and `readLinks` then threw (T17). | The list counts as a busy cloud, as on the phone, and Photos reads again. A check in `call` would give album requests, which need no cloud, the same words. | b62fb5d | "shows in the dialog after the list that follows its creation broke off" |
| 4, 5 | `readLinks` dropped every read that was not the newest (T10, T17). | A read counts until a newer one answered, as on the phone. For the links that Photos knows, the newest read that succeeded counts. | 2808a19 | "keeps the album when the list with the link arrived after a newer read had failed", and PHOTOS-SHARE-081 "while a newer read still runs" |

## Declined

- **Photos still knows a link that the member stopped when the read after the stop failed.** "Delete album" without a connection then keeps the album until the next read. No link stays live, and the member can delete the album once connected.
- **"Replace link" in web Photos acts on the link that the page showed.** When another device replaced that link meanwhile, the change stops the newer link and fails with "Not found". Sharing ends, and the dialog says so by offering "Create link".

## For the user

- D3 needs a decision between its two options. D2 and U1 of `review-3.md` stay with the coordinator.
- F110 to F113 and Q94 stay open.

## Test runs

- `pnpm scenario-marks unit --workers 2`, the full unit tier, on b62fb5d: 2387 passed, 0 failed, 5 skipped. The count of passed tests includes tests that fail as expected, 67 of them in Vitest.
- The same command on 50fa4d7, before the last fix: 2386 passed, 0 failed, 5 skipped. The run log does not list this run.
- CI failed on 2cc2860 and on 50fa4d7, and passed on be71487 and on b62fb5d. Both failures came from `album-delete-offline.test.tsx`: the first test, which fails as expected, ran past Jest's 5 seconds, counted as the expected failure, and rendered a second screen into the next test. A run with `--testTimeout=300` showed the same error. The test now has 30 seconds, and the same run passes. This commit follows the full unit run and changes one test file.
- `pnpm typecheck` on the files of b62fb5d, and `pnpm check:links` and `pnpm check:scenarios` on b62fb5d: no error, 452 scenarios.
- The apps repository has no lint script.
- Later commits change only that test's time limit, `scenarios/` and `pipeline/`.
- This review ran no tier 2, device or cloud test.
