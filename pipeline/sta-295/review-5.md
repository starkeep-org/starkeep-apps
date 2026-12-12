Reviewed head: ae1eaeb4642e3a038a3a1f37a34d3f0c6f4e80fd

# STA-295 Photos mobile, release 2: review B

Reviewer: `revB-295r2`, step 5, 2026-12-12. Scope: main c8d3772 to 094495b, PR #96, and the reviewer's own two commits up to ae1eaeb. The reviewer opened the code and `review-4.md` in the same step, so this review is not fully independent of review A. The branch moved onto main a5932ae after this review, and this file names the commits by their IDs after the move. Each result names its source: **observed** in a run on this machine, or **code reading**. No device and no emulator ran.

Findings:

1. One file that could not move kept the member out of the whole library at every launch. Fixed.
2. No test covered a member's press while a background try is open, and a decision entry described that case wrongly. Fixed.

## 1. Are these the right problems, framed sensibly?

No concerns.

## 2. Are these functional changes the right solution to them?

No concerns beyond finding 1. "Continue without a copy" is the owner's answer to F100 (option 3, 2026-12-12).

## 3. Is the design sound, and does it implement the intended behaviour?

### "The longer file stays", by kind of file

| File | Why the rule holds |
| --- | --- |
| A preview, a poster or a download | The key holds the hash of the bytes (`dataRecordObjectKey`). A preview that a later version writes smaller has another hash, so it has another key. |
| A description (`.meta.json`) | The phone reads only the content type from it, and a key always has the same one. A description that cannot be read costs that type and no file. |
| The start of a stream (`.partial`) | Nothing opens it, so either copy may stay. |

Two files of the same length count as the same file, and the one under the new name stays. All of this is code reading; the merge's own tests are observed.

### The stop with an error

The mover threw when a file was left, core rolled the upgrade back, and the next launch met the same file (finding 1, observed). The stop itself is right, because the delete after it would take the file. The upgrade now goes on without the file.

### "Continue without a copy" (e77fcc4)

- The choice holds for one try. It is an argument of that try, and the hook clears it before the try starts (observed in the screen test).
- No other check is skipped. Only the copy's path changes, and a library of a newer Photos is still refused (observed).
- A finished copy from an earlier launch stays until a later launch shows the library (observed).
- The button shows only for an upgrade that copies the library first, when the failure names a full disk or the phone has under 10 MB free (observed). In the second case the cause can be another one, and the press then costs the copy alone.
- A press while a background try is open waits for that try and then starts its own (observed, in the new test). Only a background window that starts in the moment between the two could answer the press, and Android starts one every 15 minutes at most. A member cannot press without effect again and again.

### The order of the rename and the commit, with a power cut between them

| On the disk after the cut | Next launch | Source |
| --- | --- | --- |
| The new folder name, without the commit | The upgrade runs again, finds no old folder, and rewrites the keys | Observed |
| The commit, without the new folder name | The look at every launch renames the folder before any screen reads it | Observed |
| The commit, with a part of the files moved one by one | The same look merges the rest | Code reading, over the merge's tests |
| The same cuts while the library binds to its member | The first sync of every process repeats the move and the key changes | Code reading |

## 4. Is the test coverage strong enough?

Strong after finding 2. No test shows Android's own answers for a file that cannot move; the fake file system throws in its place.

## 5. Is it as simple as it can be?

No concerns. See section "Declined" for one simpler design.

## 6. Do the scenarios hold up?

Both checkers pass. PHOTOS-MOBSYNC-067 is new, for finding 1.

## The findings of `review-4.md`

| Finding | State |
| --- | --- |
| 1. The only whole copy could go | Resolved in 6e008d8 |
| 2. Files that the mover never saw could go | Resolved in 109d587, and finding 1 of this review removes its side effect |
| 3. The mover listed every file | Resolved in df12189 |
| 4. The fixture lacked a deletion and four key forms | Resolved in 8359153 |
| 5. Q111 and F100 differed, and the code held neither's final form | Resolved in 8359153 and e77fcc4 |

## Fixed

- **Finding 1, ba0e77b.** Both tests failed before the fix. The upgrade now logs the file and finishes. The merge goes on past the file, so that it holds back no other, and every later launch tries the file again.
  - Considered: leave the merge at its first failure, which would hide every file after the stuck one; offer a button, which asks a member about a file that the phone can make or download again.
- **Finding 2, ae1eaeb.** The new test passed at once, so the code was right. The entry of 2026-12-12 09:42 in `decisions.md` said that the screen joins the background's try, and now says that it waits.

## Declined

- **Move the files only after the commit, by the look at every launch.** One mover call would go, and only one order of a power cut would remain. Core's contract moves the files inside the upgrade, the computer does the same, and the present order is tested at every write. The gain does not justify a change this late.
- **Let binding finish without a file that cannot move.** Binding still stops, as in release 1, and sync waits with it. Binding now renames the folder in one step, so a single file matters only when both folders exist.

## For the user

Nothing is open. The owner answered F100 with option 3 on 2026-12-12, and the code holds it.

## Runs

All on bfdc3bd, which is ae1eaeb after the move onto main, with the packages of starkeep-core 1737bedb through uncommitted overrides, because `@starkeep/sync-engine` 0.16.0 was not on npm.

| Command | Result |
| --- | --- |
| `pnpm scenario-marks unit --workers 2` | 2545 passed or failing as expected, 0 failed, 5 skipped |
| `pnpm --filter photos-web build`, `pnpm --filter photos-web derive:build-worker`, `pnpm scenario-marks integration --workers 2` | 74 passed, 0 failed, 15 skipped |
| `pnpm typecheck`, `pnpm check:links`, `pnpm check:icons` | Pass |
| `pnpm check:scenarios`, `pnpm check:scenarios:strict` | 471 scenarios, 0 errors |

`pnpm install --frozen-lockfile` did not run. It fails until core's packages are on npm, and hosted CI with it.
