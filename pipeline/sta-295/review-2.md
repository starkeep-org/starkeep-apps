Reviewed head: b13b59f9930c72b7a62b51b0e09ffe069888910d

# STA-295 Photos mobile, release 1: review B

Reviewer: `revB-295a`, step 6, 2026-12-12. Range: `origin/fix/sta-366-phone-public-links..b13b59f`, PR #95. Each result below names its source: **observed** in a run, or **code reading**.

**One small change of logic is committed (d10eac4), so a review C follows.** The check before the safety copy now leaves out the space that Android keeps for itself. No path writes file keys or records past the version gate, and no path loses a photo. Section "For the user" is empty.

The main branch holds no `skill-profiles/write-self-code-review.md`, so no project checks or overrides applied. The property rows that matched are T2, T3, T4, T5, T6, T12, T13, T17, T18 and P1.

## 1. Are these the right problems, framed sensibly?

No concerns. The change matches R14, R21 and R22, and core's release 2 branch relies on what this build does.

## 2. Are these functional changes the right solution?

No open concerns. No decision entry meets a condition for an owner question beyond F100.

### Every path to the cloud

Code reading, unless the row says observed.

| Caller in `photos-mobile/src` | Request | Gate |
| --- | --- | --- |
| `node.ts`: `sync`, `syncPhotos`, `exchange`, `verify`, `acquireQueued` | Sync rounds and file downloads | Waits for the gate. |
| `node.ts`: `uploads.start`, `uploads.drain` | Upload batches and multipart uploads | Waits for the gate. A drain ends when the gate closes. |
| Captions, albums and `work/send-changes.ts` | The change just made | Covered, through `sync` and `syncPhotos`. |
| `work/tick.ts`: the three jobs of a background window | Records, uploads, downloads | Covered, through the same functions. |
| `node.ts`: `fetchBlob` | Download of one file | Reads the gate's state and does not wait. |
| `node.ts`: `readDeploymentSettings` | GET of the deployment settings | Not covered. It only reads. |
| `node.ts`: `freeUpSpace` | Asks whether the cloud holds a file | Not covered. A refusal or a missing key counts as "not proved", so nothing is removed. No screen calls it yet. |
| `photos/public-links.ts` (#93) | GET, POST, PATCH and DELETE of `public-shares` | Not covered. The route belongs to Photos' cloud app, and its payload holds no file key and no sync version. The sync before a new link is covered. |
| `auth/`: sign-in, sign-out, key registration | Cognito, `/auth/config`, the phone's key | Not covered. A phone must sign in under any version. |
| `work/version-gate.ts` | `/health` | The check itself. |

While the gate is closed, a photo that a member removes from a shared album stays visible to visitors, because the removal waits for the sync. The banner shows meanwhile, and "Stop sharing" works at once. An offline phone behaves the same way today.

### Release 2 meets this build

Core's branch `feat/sta-295-release-2-app-data`, code reading against this phone's published sync-engine 0.15.0.

| Moment | The cloud | This phone |
| --- | --- | --- |
| During the upgrade | `/health` answers 200 with version 2. Every other route answers 503 "upgrading", with a retry after 30 s. | The next check closes the gate. Until then a sync fails, and nothing leaves the queue. |
| After the upgrade | Sync and file routes answer 426 with version 2 in a header and in the body. | The gate closes and says "Update required" and "Update Photos." |
| A round in flight | 426 | Observed with a cloud that moves to version 2 between two rounds: `sync` ends with null, the gate names versions 1 and 2, and the queued photo stays queued. |
| An upload in flight | The batch gets 426. A signed upload that S3 already accepted finishes under the old key. | The uploader pauses for 30 s and counts no attempt. Release 2's catch-up copy moves the late file. |
| A photo taken meanwhile | No request | The photo shows in the grid and waits in the queue. |
| The later update of Photos | Versions match | Observed with a build that speaks version 2: the queued photo arrives. The rewrite of queued keys belongs to PR C-apps and has no test here. |

`POST /files/presign` without a version is the one route that release 2 does not refuse by version. This phone never calls it, because it uploads through `presign-batch`, and the route refuses an old key.

## 3. Is the design sound, and does it implement the intended behaviour?

1. **Defect, fixed (T5).** The safety copy's space check counted blocks that no app may write (section "Fixed", item 1).
2. **No undocumented departure from the plan's section "Design".** Review A's item 2 names two requests that A5 does not list, and the table above adds sign-in and public links.

### Lifecycle

I ran seven temporary probes over the whole node, and deleted the file afterwards.

| Event | Result | Source |
| --- | --- | --- |
| The library closes while `sync`, `syncPhotos`, `exchange`, `verify` or `acquireQueued` waits for `/health`, beside a waiting drain | Each call ends with "database is not open", and no sync or file request leaves the phone. The reopened library then delivers the waiting photo. | Observed |
| The app leaves the foreground while a sync waits | The sync ends with zero rounds and no request. | Observed |
| The library closes while uploads run, or while their start waits | The uploads stop. | Observed, tests of 5310a5b |
| Sign-out during a sync | Settings disables "Sign out" until the sync ends. | Code reading |
| The user pool ends the sign-in during a sync | Photos reopens the library without a cloud, and the old sync ends as in the first row (section "Declined", item 1). | Code reading |
| The app returns to the foreground | Photos checks the version at once. | Code reading |

### The safety copy

Code reading, with the tests of `library-upgrade.test.ts` and `upgrade-copy.test.ts`.

- A copy goes only after a later process has read the library and shows it. A failed upgrade or a failed read keeps the copy.
- "Try again" after a failed upgrade removes the unfinished copy and writes a new one. The database still holds everything the old copy held, because the runner asks only for an upgrade that has not finished.

### The two sources of free space

| Answer | Effect |
| --- | --- |
| No answer, or an error | The upgrade goes ahead, and SQLite refuses a full disk itself. Observed in the new test. |
| Too high | SQLite refuses the copy or the upgrade, every row stays, and Photos asks for space. |
| Too low | "Free up space on this phone." shows although there is room. "Try again" asks both sources again. A source that always answers too low would hold back the library at a breaking upgrade. This build contains none, and D3 exercises the check on Android. |

## 4. Is the test coverage strong enough?

- Each fix since the first review holds. I removed the clock fix, the stop on close and the free-space question one at a time, and each removal failed the test that names it. Observed.
- **The fixtures are what they claim.** I installed the published `@starkeep/storage-sqlite` 0.5.0 and 0.10.2 and compared their tables and indexes. `empty-storage-sqlite-0.5.0.sql` matches 0.5.0 in all 30 objects. `library-storage-sqlite-0.10.2.sql` holds all 32 objects of 0.10.2 unchanged, and its other 33 come from Photos, the phone and the sync engine. I did not compare those 33 with their packages. Observed.
- `platform.ts` had no test of what it tells the space check. The new file `photos-mobile/__ui_tests__/upgrade-space.test.tsx` covers it.
- The device session D1 to D5 has not run. No test shows how Android words a full disk.

## 5. Is it as simple as it can be?

No concerns. The fix adds one variable and one read when the library opens.

## 6. Do the scenarios hold up?

`pnpm check:scenarios` reports 462 scenarios and 0 errors. PHOTOS-MOBSYNC-057 already states what the fix delivers, so no scenario changed. PHOTOS-MOBSYNC-059 names its partial coverage.

Review A's table of user-visible strings is still complete. Commit 3626502 and this review add no string.

## Findings of review A

| Finding | State |
| --- | --- |
| Fixed 1, the phone's clock goes back | Resolved, and its test fails without the fix. |
| Fixed 2, uploads on a closed library | Resolved, and its tests fail without the fix. |
| Fixed 3 and 4, two defect lines and the plan's item 5 | Resolved, code reading. |
| For the user 1, a full phone names no reason | Resolved by 3626502, and its test fails without the fix. |
| For the user 2, D3 never fills the disk before the stamp | Resolved in `plan.md`, sections "Device session" and "For the device session". The run is pending. |
| Declined 1 to 4 | I agree with each. |

## Fixed

1. **The safety copy's check leaves out the space that Android keeps for itself** (d10eac4). `Paths.availableDiskSpace` counts reserved blocks, so the check could pass on a phone that is too full. SQLite then refused the copy without harm, so the fault cost only a late answer. Reading the usable space once before the library opens was the alternative. That figure misses the space that a removed copy gives back, and the space that an earlier upgrade of the same launch used. The fix keeps only the difference between the two sources and subtracts it from each later answer. Two of the three new tests failed first; the third guards a phone that gives no answer. `decisions.md` holds the entry.

## Declined

1. **A sync that outlives its library can leave an unhandled rejection.** After the close, `startSync` in `use-foreground-work.ts` asks the closed node for its import gate, which throws. The screen then counts that sync as running. It happens when the user pool ends a sign-in during a sync, because Photos reopens the library at once. The fault predates this change and does not last: the reopened library has no cloud to sync with, and signing in again builds a new home screen with a new count. Code reading.
2. **The viewer's fetch error blames the connection while the gate is closed.** It says "Check the connection and try again." for a file that only the cloud holds. The text predates this change, and the banner names the real reason outside the viewer. A second message would serve only the days between the cloud's update and the phone's.
3. **The background task still reads `Paths.availableDiskSpace`.** `work/background-task.ts` uses it to decide whether the phone's storage is low. The code predates this change, and no upgrade depends on it.

## For the user

None.
