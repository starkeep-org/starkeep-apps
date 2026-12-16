# STA-406: the album broken-off test can pass without meeting its break

This document combines steps 1 to 3 of the fast track (section "Keeping capacity busy" of the coordinator skill's intake reference). The code waits for apps PR #97 (branch `chore/sta-399-apps-test-fakes`), which changes the same test files. Every file reference below reads the code as it stands on that branch at 4d1614d.

## Problems

1. The web Photos test "shows in the dialog after the list that follows its creation broke off" can pass without its page ever meeting the broken-off answer. A tester who reads a green run cannot tell whether the page's retry after a broken-off list ran at all. The person affected is the developer or reviewer who relies on the test. Evidence: code reading, cited below. No run has shown the vacuous pass; the label is "hypothesis" for its occurrence, and the gap itself is observed in the code.

Evidence for problem 1, all on `origin/chore/sta-399-apps-test-fakes`:

- The test arms a one-shot break with `plane.cutNextAnswer("GET", () => plane.linkTo(BEACH) !== undefined)` and then asserts `plane.pendingCuts` of 0 (`photos/__tests__/albums-on-a-computer.test.tsx`, describe "a link that the page has not seen yet").
- `FakePlane.breaksOff` in `photos/__tests__/album-fake-plane.tsx` spends the break on the first whole `GET /api/public-links` answer at which the condition holds, whoever sent the request.
- Every test installs a fresh global `fetch` stub in `beforeEach`, and Photos calls the global `fetch` at call time. A page from an earlier test keeps its background link work after unmount on purpose: `stopAfterDeletion` in `photos/src/lib/use-albums.ts` reads the links again with retries 300 ms and 900 ms apart. That read reaches the running test's plane.
- STA-399's fourth review names the gap and declines a guard, because the fake cannot tell which page sent a request (`pipeline/sta-399/review-4.md`, sections "Problems found", item 2, and "Declined").

## Goals and non-goals

- The goal is a test that fails unless the page under test meets the broken-off list answer itself.
- Photos' own code stays as it is. The background link work after an album's deletion is intended: an abort at unmount would let a deleted album's public link stay live (`pipeline/sta-399/review-4.md`, section "1. Are these the right problems, framed sensibly?").
- The other one-shot breaks stay as they are. The four other page tests break off a `POST`, a `DELETE` or a `PATCH`. A stray request from an earlier page reads links or stops a link of an album the running test never creates, and the fake keeps a break when it refuses a request (`FakePlane.breaksOff`, the `!ok` guard). No stray request can therefore take those breaks.

## Requirements

1. The broken-off list test passes only when a request that its own "Create link" click set off received the broken-off answer.
2. A public-link request from outside the test's own action, such as a stray read from an earlier test's page, never uses up a break tied to the action, and receives its answer whole.
3. The fake's tests cover requirement 2, so removing the tie makes a fake test fail.

| Requirement | Scenarios |
| --- | --- |
| 1 | None. The change alters a test's proof, and no actor sees a different behaviour. The test carries no scenario ID today. |
| 2 | None. The rule belongs to the test fake, which no user meets. |
| 3 | None. The requirement adds a test of the fake itself. |

No scenario changes. The checker run of step 4 confirms that the scenario files stay valid.

## Assumptions

1. Node's `AsyncLocalStorage` carries a store through `await`, through `.then` called inside the store's run on a promise made elsewhere, and through `setTimeout`. A request chain started in an earlier context keeps that context. Confirmed by a probe on Node v24.19.0 (see section "Evidence").
2. jsdom's `window.setTimeout` schedules its task with Node's own `setTimeout`, so a page's retry pause keeps the store. Confirmed by source reading: jsdom 29.1.1, `lib/jsdom/browser/Window.js`, `timerInitializationSteps`, line 573 (`const nodejsTimer = setTimeout(task, timeout);`).
3. React runs a click handler synchronously inside `fireEvent.click`, so the handler's `albums.createLink` call (`photos/app.tsx`, the link dialog's `actions.create`) starts inside the store's run. This assumption rests on React's documented dispatch of discrete events, not on a probe. Step 4 confirms it with its first run of the changed page test, and contingency C1 covers a failure.

## Corner conditions

starkeep-apps keeps no system constraints document, so no corner-condition list applies (the profile names no `<system constraints>` value, and STA-399's fourth review states the same).

## Design

The fake ties a one-shot break to the test action that should meet it, through an `AsyncLocalStorage` that marks every request the action sets off.

- `album-fake-plane.tsx` keeps one module-level `AsyncLocalStorage<object>`.
- A new method on `FakePlane`, `breakOffWithin(method, action, onlyWhen?)`, makes a fresh token, arms a one-shot break with that token beside the method and the condition, and runs `action` inside the store's run with the token.
- `breaksOff` spends a break with a token only on a request whose current store holds the same token. A break without a token behaves as today, so `cutNextAnswer` and its callers stay unchanged.
- The broken-off list test replaces its `cutNextAnswer` call and its click with `await plane.breakOffWithin("GET", () => click(createLink), () => plane.linkTo(BEACH) !== undefined)`. Its `pendingCuts` assertion of 0 then proves that the click's own read met the break.

The page's read after the creation runs inside the click's async context: the click handler calls `createLink`, `makeLink` calls `changeLinks`, `inTurn` calls `.then` inside the handler, and `readLinks` reaches the global `fetch` stub. The retry after the 300 ms pause keeps the context through the timer. A stray read from an earlier test runs in that test's context, carries no token, and receives its answer whole.

### Alternatives

| Option | What it changes | Proof | Cost and risk |
| --- | --- | --- | --- |
| A. Tie the break to the action through `AsyncLocalStorage` (chosen) | About 15 lines in `album-fake-plane.tsx`, one call in the test, one fake test | The break fires only on a request that the click set off | Relies on async-context propagation through React and jsdom; assumption 3 holds the residual risk, and C1 catches it |
| B. Move the test into its own file | A new test file with a copy of the page harness, or a shared harness helper that changes all three album test files | Vitest isolates each test file, so no other page exists in the file | No proof inside the test: a test added to the file later reopens the gap without notice. The copy duplicates about 25 lines of setup |
| C. Wait for stray work to end before arming the break | A fixed wait over the longest retry chain, more than 1.2 s | None: the wait guesses the stray's length | Slows the test, and a slower stray still takes the break |
| D. Count the page's reads after the creation | A request log in the fake and an assertion on its length | None: stray reads add to the same count | No attribution, so it cannot meet the done criterion |

Option A meets the ticket's first done example directly. It keeps the test beside its siblings and their shared setup, and it gives later tests a tie they can reuse. Option B is the contingency, because it needs no async-context behaviour.

## Test plan

### Scenario tests

None. No scenario covers the change (section "Requirements").

### Further tests

- The changed page test, "shows in the dialog after the list that follows its creation broke off", covers requirement 1.
- A new test in `photos/__tests__/fake-data-plane.test.ts`, describe "a public-link answer that breaks off", covers requirements 2 and 3. A stray `GET` starts outside the action and waits on a gate. Inside `breakOffWithin`, the action opens the gate and awaits the stray, which receives a whole answer while `pendingCuts` stays 1. The action's own `GET` then breaks off, and `pendingCuts` reads 0. With the token check removed, the stray takes the break and the test fails; step 4 records that mutation run.
- The existing tests of the fake's one-shot breaks stay unchanged and guard the untied form.

### Tiers

- Tier 1 from the workspace root: `pnpm check:links`, `pnpm typecheck` and `pnpm test`.
- `pnpm check:scenarios` with the unmerged-branch flags of section "Check scenarios" of the `write-scenarios` skill.
- No integration, tier 2 or tier 3 run: the change touches test code only, and no route, build or cloud path.

## Steps

1. Rebase `fix/sta-406-album-break-test` onto `main` after apps #97 merges, and check that `album-fake-plane.tsx` and the test still match this plan.
2. Add the fake test of section "Further tests" to `fake-data-plane.test.ts`, run it, and see it fail on the missing `breakOffWithin`. Commit with step 3 if the profile forbids a red commit.
3. Add the store and `breakOffWithin` to `album-fake-plane.tsx`, and the token check to `breaksOff`. Run the fake test and the mutation run without the token check, and record both.
4. Change the broken-off list test to `breakOffWithin`. Run the photos unit tests.
5. Run tier 1 and the scenario checker on the pushed head, and record the results in this document.

### Contingency

- C1. Trigger: the changed page test fails with `pendingCuts` of 1 in step 4, so the click's own read did not carry the token. Action: confirm the break in the context chain with one logged run, log a decision entry, and switch to option B, the test in its own file, keeping the fake test of step 2 for any later user of the tie.
- C2. Trigger: apps #97 changes `breaksOff`, `cutNextAnswer` or the test before it merges. Action: re-read the changed code and update this plan before step 2.

## Owner and architecture questions

None. The change touches test code only, adds no package and no service, and changes nothing a user sees (section "Owner questions" of the `development-process` skill). `node:async_hooks` ships with Node, so the design adds no dependency.

## Evidence

The `AsyncLocalStorage` probe ran as a plain Node script in the scratch folder, not as a test tier. A chain started in one context retried on a timer, and another context ran a `.then` on a promise from the first context, awaited and paused on a timer. It printed:

```
[["stray","earlier-test"],["page-first","this-test"],["page-retry","this-test"]]
```
