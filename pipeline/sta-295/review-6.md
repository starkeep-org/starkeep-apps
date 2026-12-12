Reviewed head: 4255574447763b7315042fd06bcb0cbf1945d23d

# STA-295 Photos mobile, release 2: review C

Reviewer: `revC-295r2`, 2026-12-12. Scope: ba0e77b and ae1eaeb, the two commits of review B, and the code they touch, then the reviewer's own fix b88994f and the lockfile 4255574. Each result names its source: **observed** in a run on this machine, or **code reading**. No device and no emulator ran.

Findings:

1. The upgrade finished on a full phone, and on a phone that could not read the old folder, and left every file behind. Fixed.
2. No test showed that a preview which waited for the cloud still gets there after its file moves late. A test now shows it.
3. One file that cannot move under `common-data/local/` stops every sync. Review B declined a change. Open, as a design finding.

## 1. Are these the right problems, framed sensibly?

No concerns. One damaged preview must not keep the library shut.

## 2. Are these functional changes the right solution to them?

Finding 1. The fix of review B covered every failure of the mover, and not only a single file.

## 3. Is the design sound, and does it implement the intended behaviour?

### A file that stays in the old folder, through the app

| Part | What it does while the new path is empty | Source |
| --- | --- | --- |
| Library screens | Show the photo from the camera roll or a placeholder | Code reading |
| Upload queue | Passes over the file and sends the files after it. Once the file has moved, the next sync finds that the cloud lacks it and sends it. | Observed |
| Index of held files | Marks the file as not held, and never as freed by the member. The sweep then asks the cloud for it. | Code reading |
| Download from the cloud | Writes the same bytes at the new path, because the key holds their hash. The next launch finds two equal files and deletes the old one. | Code reading |
| Making previews | Asks the records which previews exist, so it makes no second one | Code reading |
| "Free up space" | Offers only files at the new path, and needs a confirmed cloud copy | Code reading |
| Deleting a photo | Writes the deletion to the records. The phone removes no stored bytes for it, stuck or not. | Code reading |
| First sign-in | Rewrites the key. The file moves to `common-data/local/` at a later launch, and the sign-in step of that launch moves it on. | Observed |

No part deletes a record, uploads a smaller stand-in, or writes other bytes at the new path.

### Which failures stop the upgrade

| Failure | ba0e77b | Now |
| --- | --- | --- |
| The phone refuses single files | Finishes | Finishes |
| No room for a folder or for a file's new name | Finished without any preview | Stops, and the screen says "Free up space on this phone." |
| The old folder cannot be read | Finished without any preview | Stops, and the next try starts again |
| A power cut after the commit | The next launch moves the files | The same |

### The member

No message names a file that stays behind. The member loses nothing by that, because the file stays on the phone and every launch tries it again.

### The cost at every launch

Each launch walks the old folder twice and tries each file that is left. Only files that the phone refuses one by one can be left after finding 1, so the number stays small. With no file left, the cost is one check of a folder.

## 4. Is the test coverage strong enough?

Strong after findings 1 and 2. The tests use a fake file system, so Android's own words for a full phone come from code reading of `expo-file-system`. The device checks E6 and E7 cover them.

## 5. Is it as simple as it can be?

No concerns. The merge now creates each folder once instead of once for each file.

## 6. Do the scenarios hold up?

PHOTOS-MOBSYNC-068 is new, for finding 1. PHOTOS-MOBSYNC-067 gains the test of finding 2. Both checkers pass.

## Fixed

- **Finding 1, b88994f.** Three tests failed before the fix. The mover throws `FilesLeftError` when single files are left, and the upgrade goes on past that error alone. A full phone and an unreadable folder stop it, as review A left them.
  - Considered: stop when no file moved at all, which would shut the library again at the second try with one stuck file; check the free space in the mover, which adds a dependency and misses the unreadable folder.

## Declined

- **Compare two files by hash instead of length.** Review A decided this, and nothing here contradicts it.

## For the user

- **Design finding: binding the library at sign-in.** A signed-in phone whose `common-data/local/` holds one file that cannot move never syncs. A run over the release 1 library of a member who never signed in refused the move of one file and the folder's rename. Four syncs over two launches all failed, and the cloud held no record.
  - Review B declined a change, because the folder moves in one rename and release 1 behaves the same.
  - Recommendation: let binding go on past `FilesLeftError`, as the upgrade does. Every process binds again before its first sync and moves what is left. The change is one call, and it can wait for a later release.

## Runs

All on 4255574, with core's packages from npm and no override.

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Pass |
| `pnpm scenario-marks unit --workers 2` | 2577 passed or failing as expected, 0 failed, 5 skipped |
| `pnpm --filter photos-web build`, `pnpm --filter photos-web derive:build-worker`, `pnpm scenario-marks integration --workers 2` | 74 passed, 0 failed, 15 skipped |
| `pnpm typecheck`, `pnpm check:links`, `pnpm check:icons` | Pass |
| `pnpm check:scenarios`, `pnpm check:scenarios:strict` | 479 scenarios, 0 errors |

`expo export --platform android` bundles the app at a124398, which adds only result marks.
