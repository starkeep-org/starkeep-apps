Reviewed head: 47a054a141e483b26f8a30043fc056592944f231

# STA-295 Photos mobile, release 2: review A

Reviewer: `revA-295r2`, step 5, 2026-12-12. Scope: main c8d3772 to 9a5e97e, PR #96, and the reviewer's own four commits up to 47a054a. Each result names its source: **observed** in a run on this machine, or **code reading**. No device and no emulator ran.

Findings:

1. The mover could delete the only whole copy of a file when both folders held its key. Fixed.
2. The mover could delete files that it never saw, when Android failed to read a folder. Fixed.
3. The mover listed every file of the library inside the upgrade's transaction, only to log a count. Fixed.
4. The fixture of release 1 held no deletion and lacked four forms of file key. Fixed in the tests.
5. Question Q111 recommended another answer than F100. Fixed. The code still holds neither answer's final form; see section "For the user".

## 1. Are these the right problems, framed sensibly?

No concerns. The four problems of `plan.md`, section "Problems that release 2 solves on the phone", match core's merged migration `0002_common_data`.

## 2. Are these functional changes the right solution to them?

No concerns beyond finding 5. No decision entry of 2026-12-12 09:20 meets a condition for an owner question: each one keeps what a member observes.

## 3. Is the design sound, and does it implement the intended behaviour?

### The mover inside core's transaction

Core's runner copies the database, opens the transaction, calls the mover, changes the tables, and commits. A failure rolls the database back and leaves the files moved.

| What happens | State it leaves | Next launch | Source |
| --- | --- | --- | --- |
| A stop or a full disk during the copy | Part of a copy, and the library as it was | Deletes the part and starts again | Observed |
| A stop right before or right after the rename | Old keys, with the files in either folder | Finishes both | Observed |
| A stop at any later write of `0002_common_data` | As after the rename | Finishes both | Observed, at every write |
| A stop between the two migrations | New platform tables, old phone tables, and no open library | Runs `photos-mobile/0001` alone, without a second copy | Observed |
| A power cut that keeps the commit and loses the rename | New keys, with the files in the old folder | Renames the folder right after the database opens | Observed on the fake file system |
| A rename that fails, or that does nothing on Android 7 | Both folders | Moves the files one by one, and goes on there after a stop | Observed on the fake file system |
| Release 1 opens the upgraded library | Nothing changes | Release 1 refuses the library, because its ledger check does not know the breaking upgrade | Code reading of release 1's `storage-sqlite` 0.11.0 |
| Release 1 opens a library whose upgrade stopped after the rename | Release 1 misses its previews and makes new ones in the old folder, so both folders hold files | The update merges them, under finding 1's rule | Code reading |

The last two rows need a downgrade, which Android refuses without a debug connection.

### Two programs at once

- The screen and the background task share one node per process (`src/work/node-handle.ts`), and Expo delivers a task to the running process. Two launches together upgrade the library once (observed).
- Android ends the processes of an app before it replaces the app, so no task of the old build runs beside the new one. This is knowledge of the platform and no run showed it.

### The look for old files at every launch

- A launch with no old folder pays for one check of a folder that does not exist, whatever the size of the library (code reading).
- The look cannot replace a good file: a file under the new name stays unless the old one is longer.

### The version gate

- Core's gate now rejects until the cloud has answered. The phone catches that rejection in its one shared check, and `allows()` throws the same `CloudUnansweredError` as in release 1. No caller changed, so no screen gains an error (code reading, with the tests of `sync-version.test.ts` observed).
- Import does not ask the gate. A fresh library that cannot reach the cloud waits for its first pull, and its screen offers the import without it (`src/media/import-gate.ts`), both as in release 1.
- A photo that somebody opens before the first answer is still fetched. The fetch changes nothing in the cloud.

### Keys outside the platform's tables

- `device_media_aliases`, `motion_photo_index` and the three sweep positions are the only tables of the phone that hold a key. `photos-mobile/0001` rewrites all five.
- The list of unfinished uploads drops its old entries. The clips for playback sit in a cache that each launch empties. The viewer takes each URL from the record's key and stores none.
- The sync watermarks hold clock values and node names, and no key.

### A phone that skips release 1, and a library that never signed in

Both upgrade whole in the tests (observed), and the second signs in afterwards, also in the same launch.

### The rename in `photos`

The change touches names of types, comments, and the tables that two repair scripts read. No behaviour changes.

## 4. Is the test coverage strong enough?

Strong after finding 4. The upgrade tests compare every row of every table, and stop the upgrade at each write.

- The fake file system is stricter than a phone in one way and looser in another: its rename is whole or fails, as on Android 8 and later, and it loses nothing at a power cut.
- No test shows the time of the upgrade on a phone.

## 5. Is it as simple as it can be?

Finding 3 removed the count. No other concern.

## 6. Do the scenarios hold up?

Both checkers pass. PHOTOS-MOBSYNC-064 is new, for a deletion that waits during the update. PHOTOS-MOBSYNC-052 now names the test of the power cut.

## Fixed

Each test of findings 1 to 3 failed before its fix.

- **Finding 1, f38e46c.** A preview is written in place, so a stop leaves the start of a file under its final name. The merge kept any file under the new name and deleted the old one. The longer file now stays, because one key names one content.
  - Considered: compare the hashes, which reads each file twice; keep both files, which leaves the wrong one in use.
- **Finding 2, a6cdafa.** `expo-file-system` answers an empty list on Android when a folder cannot be read (`JavaFile.listFilesAsUnified`). The mover then deleted the old folder with everything in it. The mover now looks once more before the delete, and stops with an error when a file is left. The next launch goes on.
- **Finding 3, 419fa43.** A library of 40,000 photos holds about 240,000 files, because each photo of the fixture has three previews with one description each. The mover listed all of them on the JavaScript thread before the rename. The mover now answers whether anything moved. The two log lines lose their count.
- **Finding 4, 47a054a.** The test that compares every row now adds an archived file, a finished upload, a file that the phone waits for, and a file known by its key alone. A new test carries a deletion through the update to the computer.
- **Finding 5, 47a054a.** Q111 now gives F100's recommendation.

## Declined

- **Move the folder with `moveSync` instead of `rename`.** `moveSync` also renames a folder in one step on Android 7. When that fails, it copies the whole folder, which needs the space twice and can stop halfway. The walk is slower there and never holds two copies.
- **`photos-mobile/0001` accepts a copy that an earlier launch made.** The copy could be older than the library only if a later release adds an app upgrade without a platform upgrade, and the member installs it before the second launch of this one. This release cannot meet the case. The next author of an app upgrade should read `copiedBefore` in `src/db/upgrade-copy.ts`.

## For the user

- **F100 and Q111, Provisional.** The recommendation is option 3, "Continue without a copy". The code, PHOTOS-MOBSYNC-057 and its tests hold option 1. Option 3 needs a button, a path without the copy, and a second scenario. The PR cannot merge before the answer.

## For the next reviewer

- `movePrefix` in `src/storage/expo-object-storage.ts` as it stands now, because findings 1 to 3 changed it after the implementer's tests.

## For the device session

`plan.md`, section "Checks on a device before the release", gains E4 to E6 from this review.

## Runs

All on 47a054a, with the packages of starkeep-core 1737bedb through uncommitted overrides.

| Command | Result |
| --- | --- |
| `pnpm scenario-marks unit --workers 2` | 2528 passed or failing as expected, 0 failed, 5 skipped |
| `pnpm --filter photos-web build`, `pnpm --filter photos-web derive:build-worker`, `pnpm scenario-marks integration --workers 2` | 74 passed, 0 failed, 15 skipped |
| `pnpm typecheck`, `pnpm check:links`, `pnpm check:icons` | Pass |
| `pnpm check:scenarios`, `pnpm check:scenarios:strict` (with this review's marks) | 468 scenarios, 0 errors |

`pnpm install --frozen-lockfile` did not run. It fails until core's packages are on npm, and hosted CI with it.
