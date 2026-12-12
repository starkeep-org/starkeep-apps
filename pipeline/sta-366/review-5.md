Reviewed head: 8e17a78730de656479330538b8badae10c8b3910

# Review 5 of STA-366: "Delete anyway?" (reviewer E, step 8)

The review read commit de81404, which builds the owner's answer to F110, at head f438b22. Earlier reviews cover the rest of the PR. The first line names the last commit with code, which holds this review's own fix.

## Problems found

1. Web Photos asked "Delete anyway?" twice when a member deleted an album again while the first deletion asked its question. After a yes to the first question, the second one still asked about the album that was gone. Fixed in 8e17a78.
2. The phone asks "Delete anyway?" for an expired link that the cloud fails to stop. Web Photos asks nothing there. Declined (section "Declined").

## What each state does

The results come from code reading, except where a test is named. "Asks" means that the album stays until the member presses "Delete album" in "Delete anyway?".

| State | Phone | Web Photos |
|---|---|---|
| The cloud is busy | Asks (test) | Asks (test) |
| The cloud gives no answer in time | Asks; each request has a limit of 20 or 35 seconds | Asks; 20 seconds for an earlier change, 20 for the list, 20 for the stops (tests) |
| The cloud refuses the list, such as after a removed permission | Asks (test) | Asks (test) |
| A stop fails | Asks (test) | Asks (test) |
| Offline or signed out, and Photos knows of a live link | Asks (offline test) | Asks (offline test) |
| Offline or signed out, and Photos knows of no link | Deletes without the question, STA-266 | The same |
| Every link stopped | Deletes without the question (test) | The same (test) |
| The deletion itself fails | The album stays, and Photos says so | The same, also after the member left the album (test) |

No state leaves the member unable to delete the album, except a deletion that fails itself.

## The six questions

1. **Are these the right problems?** Yes. The change builds the option that the owner chose.
2. **Are these the right solutions?** Yes. Only the button "Delete album" deletes after the question, and the deletion then waits for no answer about links. No decision entry of 2026-12-12 settles a question that belongs to the owner.
3. **Is the design sound?** Yes, after the fix of problem 1. On Android a new dialog replaces the one on screen (`dismissExisting` in React Native's `DialogModule.kt`), so the phone never shows two questions, and a question that gets replaced keeps the album.
4. **Is the test coverage strong enough?** Yes. The two tests that had never failed now have: section "Tests broken on purpose".
5. **Is it as simple as it can be?** Yes. The fix moves the guard against a second press from `use-albums.ts` to the hook that asks the question, so one guard covers both.
6. **Do the scenarios hold up?** Yes. PHOTOS-MOB-138, PHOTOS-SHARE-074 and PHOTOS-SHARE-083 state what the code does and carry a `# Suboptimal:` line that names STA-266. No other scenario says that Photos keeps an album because of its link. The recommendation under Q116 in `scenarios/questions.md` still says so, as the record of what the owner did not choose.

## Visible strings

"Delete anyway?", "A public link to "Beach" may stay live.", "Keep album" and "Delete album" follow the copy rules. Both platforms read them from `DELETE_ANYWAY`.

## Tests broken on purpose

Both tests are in `photos/__tests__/albums-on-a-computer.test.tsx`. Each one passed again after the code came back.

| Test | Broken code | Failure |
|---|---|---|
| "asks when an earlier Create link never gets its answer, and stops that link after a yes" | No limit on the wait for an earlier link change | expected 'still waiting' to be 'link-may-stay' |
| The same test | The tries after a yes no longer wait for the creation | expected [] to have a length of 1 |
| "says that the album stayed when its deletion fails after the member left it" | No message after the member left the album | expected "vi.fn()" to be called 1 times, but got 0 times |

## Fixed

- **Web Photos asks once for each deletion** (problem 1, 8e17a78). The guard against a second press ended with the first try, before the question. Alternatives: ignore a second question for the same album; let one guard cover the deletion and its question. The second won, because the first drops the member's yes while the second try runs. The test "asks once, and takes the yes, when the member deletes the album again while the question opens" failed before the fix.

## Declined

- **The phone's question about an expired link** (problem 2). It needs an expired link, a list that works and three failed stops in a row. The member loses one extra press, and no link stays live. A fix would change what the phone's link changes report, and STA-266 removes the question.
- **A link that the member creates on the phone while a deletion of the same album runs.** The member would have to confirm the deletion, open the album again and press "Create link" before the question shows. After a yes, the phone does not wait for that creation, as web Photos does. The member has read that a link may stay live.
- **Questions for two albums at once on the phone.** The second question replaces the first one, and the first album stays. Nothing gets lost, and the Albums tab still lists the album.

## For the user

Nothing.

## Test runs

All runs used 8e17a78, the last commit with code.

| Command | Passed | Failed | Skipped or not run |
|---|---|---|---|
| `pnpm scenario-marks unit --workers 2` | 2399 | 0 | 5 |
| `pnpm scenario-marks integration --workers 2` | 74 | 0 | 15 |
| `pnpm scenario-marks e2e` | 21 | 1 (STA-362) | 2 |

- The failed end-to-end test is "uninstall: app data is gone, shared records survive in Drive", which waits for an "Install" button. The run on e10b4fb had the same counts.
- `pnpm check:links`, `pnpm check:scenarios`, `pnpm check:scenarios:strict`, `pnpm check:icons`, `pnpm typecheck` and Photos' build pass.
- The first start of the unit tier ran without the limit of two workers. The reviewer stopped it after a few seconds, and it changed no mark.
- Tier 3 and the device flows did not run on 8e17a78.
