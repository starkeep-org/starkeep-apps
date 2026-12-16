Reviewed head: 2ea2b4e03415bff16836dc50fab04478496ac8d1

# STA-399 review D, step 8

Reviewer D (`rev-d-399`) reviewed commit bf4bdf0, "Keep an earlier album test's link work out of the next test", against its parent b953d7d, with the `write-self-code-review` skill in autonomous mode. The review read the commit's code, `photos/src/lib/use-albums.ts` and `photos/__tests__/album-fake-plane.tsx` whole, and the decision entry "STA-399 · step 8 · 2026-12-16 — Background link work from an earlier album test" last. The repository keeps no system constraints document, so no invariant list applied.

## Problems found

1. The conformance suite does not check the fake's changed cut rule. The commit makes a one-shot break skip an answer that refuses its request, and no test fails when the rule goes away. Fixed in 34fbebd.
2. A stray link read from an earlier test can still use up a one-shot `GET` break of the running test. The decision entry says that stray reads "change nothing" in the running test's plane, and that claim holds for the links but not for the breaks. Declined; see section "Declined".

## 1. Are these the right problems, framed sensibly?

No concerns. Hosted run 49737771765 failed PHOTOS-SHARE-381's Create link test, and the decision entry traces the failure to the previous test's "Delete album" tail. The review confirmed the path in the code: `remove` with `anyway` starts `stopAfterDeletion` without awaiting it, `readLinks` pauses 300 ms and 900 ms between busy retries, and `afterEach` only unmounts the page. The next test's `beforeEach` installs a new global `fetch` stub and a new `signedFetch` implementation over the new `plane`, so the old page's late requests reach the new plane. With one fixed album id per file, `linksTo(state.links, source)` in the stray tail matched the new test's link and stopped it.

The cause lies in the tests' shared global network, not in the hook. The hook keeps trying to stop a deleted album's links after the view goes away on purpose: an abort at unmount would let a public link of a deleted album stay live. Changing the hook would therefore trade a test-isolation problem for a privacy regression.

## 2. Are these functional changes the right solution to them?

No concerns. The fix touches test code only. Fresh album ids per test make the stray tail filter on an album id that the running test never creates, and `shareSeq` already gives every link a run-wide unique id, so a stray stop of a known link answers 404 in the new plane. The decision entry settles a test-design question that meets no condition of section "Owner questions" of the `development-process` skill.

The alternative of awaiting the background work in `afterEach` has no done signal to wait on: the retry pauses are timers between requests, so a count of requests in flight reads zero during a pause. A fixed wait of the longest retry chain would add over a second to each album test. The chosen fix costs nothing at run time.

## 3. Is the design sound, and does it implement the intended behaviour?

- A stray read from an earlier test can still use up a one-shot `GET` break (question, declined). Only "shows in the dialog after the list that follows its creation broke off" in `albums-on-a-computer.test.tsx` sets one, with the condition that the cloud holds a link to Beach. A stray read would have to arrive in the few in-process steps between the link's creation and the page's own read, and the test before it (PHOTOS-SHARE-082) leaves no retrying read. When it happens, the page's own read arrives whole and the test passes without meeting a break; `pendingCuts` reads 0 either way. See section "Declined".
- `freshAlbumId` builds ids that match `ALBUM_ID` in `packages/photos-albums/src/index.ts` (`/^[0-9a-f]{32}$/`) for the hex prefixes the three files pass. No test in the three files hard-codes an album id string any more.

## 4. Is the test coverage strong enough?

- The changed cut rule in `FakePlane.breaksOff` had no conformance test (defect, fixed). Each of the five page tests that set a one-shot break asserts `pendingCuts` of 0, so a break that never fires still fails its test. Nothing, however, checked that a refused answer leaves the break in place, which is the property that keeps a stray 404 from taking the running test's break. The new test in `fake-data-plane.test.ts`, section "a public-link answer that breaks off", sends a refused stop first and a real stop second. With the `!ok` guard removed it failed: the refused answer broke off. With the guard it passes.

## 5. Is it as simple as it can be?

No concerns. `freshAlbumId` is one line over a module counter, and the `!ok` guard is one line.

## 6. Do the scenarios hold up?

No concerns. The commit changes no scenario and no observable behaviour. The three album test files still assert the outcomes their scenarios name: each test seeds and reads its albums through the same `BEACH`, `TRIP` and `EXTRA` variables, now drawn per test. `pnpm check:scenarios` on 34fbebd reports 484 scenarios and 0 errors.

## Fixed

- Problem 1, in 34fbebd: a conformance test, "keeps a one-shot break for the change the test means when the cloud refuses a request first". The other option, a page-level test that replays the hosted failure with a held read, depends on timing and would test the same one-line rule more slowly.

## Declined

- Problem 2. A guard would need to tell a stray read from the running page's read, and the fake has no way to do that: both pages call the same global `fetch`, and the stray request carries nothing that names its page. A drain in `afterEach` would need a fixed wait over the longest retry chain in every album test. The failure window spans a few in-process steps after a link's creation, and its only effect is a vacuous pass of one test, never a false failure. The cost of the guard outweighs that risk.

## For the user

None.

## Runs

- On 34fbebd: `pnpm check:links`, `pnpm typecheck`, then `pnpm scenario-marks unit --filter photos-web --workers 2`: 1340 passed, 0 failed, 5 skipped, 0 marks changed. `pnpm check:scenarios`: 484 scenarios, 0 errors.
- Before the fix, with the `!ok` guard of `FakePlane.breaksOff` removed by hand: `npx vitest run __tests__/fake-data-plane.test.ts -t "one-shot"` in `photos/`: 1 failed (the new test), 1 passed.
