# STA-295 plan: Photos mobile's half of release 1 (PR A-apps)

Planner: `plan-295a`, step 3, 2026-12-11. Corrected at step 4 on 2026-12-12 for the new base and the coordinator's rulings (`decisions.md`). Branch `feat/sta-295-photos-mobile-release-1`, stacked on #93's head 4624966. Inputs, all on starkeep-core `origin/feat/sta-295-release-2`: `pipeline/sta-295/requirements.md` (R9, R12, R14, R15, R21, R22, R58), `plan.md` (D4 to D6, D13, C6) and `plan-release-2.md` (C11, "PR C-apps", "Collisions").

**The published packages hold every export this change needs, so no further core release blocks it** (section "Published packages").

## Problems

Numbers follow core's `requirements.md`, section "Problems":

1. The phone's database records no schema version, so neither the member nor the code can tell whether the database is behind the Photos that reads it.
2. Photos mobile cannot ship a breaking change to the phone's data.
3. A mismatch between Photos and its database surfaces as a raw error. Observed in code: `useNode` sets `status: "failed"` (`photos-mobile/src/ui/use-library.ts`), no screen reads that status, and the grid says "Loading…" without end.
4. The phone and the cloud agree on no sync version, so a migrated cloud and an older phone would mix old and new object keys.

This plan found two more problems, in core's released packages:

9. The runner keeps a damaged copy from a stopped upgrade as if it were the good one. Observed in probe P3.
10. The version gate lets a second caller sync before the cloud's first answer. Observed in probe P4.

## Published packages

Read from npm on 2026-12-11, not from core's main:

| Need | Export | Package |
| --- | --- | --- |
| Runner and baseline stamp | `SqliteDatabaseAdapter` with `migrate: LocalMigrateOptions`, `migrationResult`, `migrateLocalStore`, `readLocalLedger`, `LOCAL_MIGRATIONS` | storage-sqlite 0.11.0 |
| App migrations and errors | `defineMigration`, `MigrationError` with `code`, `StoreLabel` | storage-adapter 0.12.0 |
| Version header | Sent by `createHttpSyncTransport` and `HttpObjectStorageAdapter`; both take `syncVersion` for tests | sync-engine 0.15.0 |
| `/health` check | `createSyncVersionGate`, `SyncVersionMismatchError`, `SyncVersionGateState` | sync-engine 0.15.0 |
| Version number | `SYNC_PROTOCOL_VERSION` (1), `readSyncVersion` | protocol-primitives 0.15.0 |

Two facts follow from release 1's values. The header is absent at version 1 (`syncVersionHeader`), because a missing header counts as 1. `LOCAL_MIGRATIONS` holds only `0001_baseline`, so this release copies nothing and runs no breaking upgrade on any phone. The backup and the gate's closed state first act in release 2, and the tests reach them through injected migrations and versions.

## Probes

All ran on 2026-12-11 on the published npm packages with Node 24's SQLite (3.53), in the planner's scratch folder, on made-up data.

| Probe | Result | Decides |
| --- | --- | --- |
| P1. Open with 0.11.0 a database that each storage-sqlite version used by Photos mobile created (0.4.0 to 0.10.2) | 0.5.0 and later (Photos mobile since 2026-10-20) answer `recorded`, directly and after a 0.10.2 open. 0.4.0 answers `UNKNOWN_LAYOUT`; 0.10.2, today's version, refuses that database too. | The stamp strands no phone that works today. |
| P2. `VACUUM INTO` under a file-size limit, a stand-in for a full disk | The statement fails, the source still reads whole, and a partial copy of 10 MB of 27 MB stayed behind in one layout, an empty file in another. | The phone checks free space first, and removes a stale copy. |
| P3. An injected breaking migration with a truncated copy already at the backup path | The runner reports `upgraded`, and the copy stays "database disk image is malformed". With the path cleared inside `backupPath`, the copy holds all 40,000 rows. | Design A3. |
| P4. Two `allows()` calls on a version-2 gate against a cloud that names no version | The second call answers `true` before `/health` answers; the first then answers `false`. | Design A5. |

### Contingency C6: `VACUUM INTO` on op-sqlite

Source reading of op-sqlite 17.1.3 (`node_modules/@op-engineering/op-sqlite`) says that it works:

- `cpp/sqlite3.c` is SQLite 3.51.3 with `sqlite3RunVacuum` compiled in. `android/build.gradle` sets no `SQLITE_OMIT_VACUUM` or `SQLITE_OMIT_ATTACH`, and `package.json` selects neither SQLCipher nor libsql.
- `executeSync` calls `opsqlite_execute` (`cpp/bridge.cpp`), which prepares, steps and finalizes on the caller's thread, with no transaction around it. `VACUUM` needs exactly that.
- A failure throws `sqlite3_errmsg`, so the runner's "already exists" test still matches.

One trap remains. `DATABASE_PATH` is a `file://` URI, and `VACUUM INTO` gets a plain path, so `backupPath` strips the scheme as the driver does. Device check D2 settled the rest on 2026-12-12: the copy works on Android, so core's fallback, a `backup(id)` callback, is not needed (section "Results of the device session").

## What a phone does at its first launch after the update

1. `bringUpNode` opens the database through `SqliteDatabaseAdapter.init`, before any screen reads the library. The first open can also come from a background window, which shares the one node of the process (`work/node-handle.ts`).
2. The runner finds tables and no ledger. It checks the layout, adds the columns a phone that skipped releases may lack, and writes `0001_baseline`, in one transaction. No row of a photo, a label, the sync state or the upload queue changes, so unsynced photos stay queued.
3. The runner makes no copy, because the stamp only adds.
4. A launch that stops in the middle rolls back, so the next launch finds no ledger and stamps again. SQLite's WAL gives this; nothing on the phone has to repair it.
5. A disk with no free page fails the stamp, and the transaction rolls back. The library stays as it was, but Photos does not open it until there is room for a few pages. Photos says so and offers "Try again" (design A4). Today's launch fails as well on a disk with no free page or one free page, so only a phone with a few free pages is new in this case (`review-1.md`, section "For the user", item 1, gives the runs and the messages).

At a later breaking upgrade, the phone first checks for free space, then copies the database, then migrates in one transaction. A stop during the copy leaves the original untouched; a stop during the migration rolls back. The camera roll's own files are never part of either.

## Design

### A1. The stamp

`createMobileNode` passes `migrate` to the adapter. `MobileNodeOptions.migrate` carries what the platform decides (`build`, `backupPath`) and what tests inject (`migrations`, `appMigrations`). The store label is `{ subject: "The phone's library", prefix: "local.sqlite" }`, and `onEvent` writes each line to the device log, which is how the device session reads the outcome. The build is `photos-mobile <version from app.json>`. That version reads 0.0.1 in every build today, so the ledger's time, not its build, tells two releases apart.

- Alternative: call `migrateLocalStore` in `platform.ts` before the node. The adapter's `init` would run it again, and the Node tests would miss the wiring.

### A2. App migrations

This release registers none. PR C-apps registers `photos-mobile/0001` through the same option. `backupPath` turns the slash of such an ID into a dash, because a slash would name a missing folder.

- Alternative: stamp an app baseline now. `compareLedger` runs a first app migration on a store without one, so the stamp would add a row with no reader.

### A3. The copy before a breaking upgrade

New module `photos-mobile/src/db/upgrade-copy.ts`, over the `ExpoFileSystem` port, so it runs in Node:

- `backupPath(id)` names `local.sqlite.before-<id>` beside the database. It deletes an earlier file at that path, then checks free space, then returns the plain path. Deleting is safe: the runner asks only for a migration that has not committed, so the database still holds everything the old copy held. This covers problem 9 on the phone.
- The space check needs twice the size of the database and its WAL, plus 50 MB: one size for the copy and one for the WAL that the migration writes. The free space leaves out the blocks that Android keeps for itself. Too little throws `PhoneFullError`. The runner calls `backupPath` outside its own `try`, so the error arrives with its type, before any change.
- `removeUpgradeCopies()` deletes the copies of earlier processes. The screen calls it after the first page of the library loads, and the module remembers the copies this process made and keeps them. A background window never deletes one.

Alternatives for the removal: at every node open, which would delete the copy at a sign-in or in a background window minutes after the upgrade, before the member saw the library; by age, which keeps a second copy of the database on a phone for no reader.

### A4. A library that does not open

- A pure function maps the error to one of three problems: `full` (`PhoneFullError`, or SQLite's "database or disk is full"), `update` (`AHEAD_BREAKING`), and `other`.
- An error that names no cause makes the function ask for the space that Photos may still use. Below 10 MB the problem is `full`, and otherwise, or when the phone cannot answer, it is `other`. SQLite words a disk without a free byte as "unable to open database file" or "disk I/O error" (`review-1.md`, section "For the user", item 1). PHOTOS-MOBSYNC-059 covers it.
- `HomeScreen` shows the problem in place of the grid and the tabs, as the sign-in screen does: "Free up space on this phone.", "Update Photos." or "Photos cannot open your library." `full` and `other` carry a "Try again" button, which calls `reopen()`, so freeing space needs no restart. The error's text goes to the device log.
- `update` and `other` get no scenario, because no action of a member leads there: Android refuses an older version over a newer one, and P1 found no shipped layout that stops opening. F8 and D4 cover them.
- Alternative: an alert over "Loading…". A dismissed alert leaves the endless "Loading…".

### A5. The version gate

`createMobileNode` builds one gate per node, for both channels, from a new required option `cloud.health: { url, fetch, version? }`. `platform.ts` passes `<cloud>/health` and the window-bounded fetch. The route is public and CloudFront does not cache it (core's `cloud-data-server-program.ts`, `route-root-health` and `defaultCacheBehavior`), and the local data server asks the same one. The option is required, so production cannot leave it out silently; seven test files pass a small helper.

- Every path that syncs asks the gate first: `sync`, `syncPhotos`, `exchange`, `verify`, `acquireQueued`, `uploads.start` and `uploads.drain`. A closed gate answers as a node with no cloud does today (`null`, or the uploader's current stats), so no caller reports an error.
- `fetchBlob` reads the gate's state and never waits for `/health`, so a photo that somebody opens loads as fast as today. A closed gate answers `false`, because the cloud would refuse the file or hold it under another key.
- Until the cloud has answered `/health` once since the node opened, the paths above run no round and fail with an error that says so. "Sync now" shows the error as it shows any failed sync. Each call asks `/health` again, so the first answer starts the sync. Once the cloud has answered, a later check with no answer keeps the last state.
- All callers share one check in flight, which closes problem 10 on the phone. Without it, a phone on version 2 could upload to a cloud from before release 1, which refuses nothing.
- A 426 in a round closes the gate through `block`. The sync trace records the reason.
- When the gate closes, the node stops the uploader. Files in the queue stay there.
- "Sync now" uses `refresh()`, which skips the minute's wait.
- A 503 or no network says nothing about versions, so it shows no banner (PHOTOS-MOBSYNC-056).
- The node exposes `syncVersion: { state(), onChange(listener), check() }`, or `null` without a cloud.

**Resuming without a restart.** The foreground loop already asks for a sync every 30 seconds. While the gate is closed, that call reaches `/health` at most once a minute, and the call that finds equal versions opens the gate and runs its sync. The loop's next pass restarts the uploader. A member with Photos open sees the banner leave within about 90 seconds of the update. A background window does the same with the app closed.

Alternatives: the gate in the engine, which needs a core release; the gate in `use-foreground-work.ts`, which would leave background windows ungated.

### A6. The banner

- A strip under the app bar, over both tabs, in portrait and landscape: "Update required" in bold, then "The cloud needs an update." or "Update Photos." No button and no dismissal, because nothing on the phone can end the state.
- `useForegroundWork` calls `syncVersion.check()` when Photos enters the foreground, before the catch-up's import. The first sync waits for that import, which can take tens of seconds.
- Settings covers the home screen, so its Sync section shows the same sentence under "Sync now" while the gate is closed (PHOTOS-MOBSYNC-058).
- The state is not stored. A phone that opens offline shows no banner until it reaches the cloud, and it could not sync meanwhile anyway.

Alternatives: the header of the grid's list, which scrolls away and misses the Albums tab; Settings alone, which PHOTOS-MOBSYNC-053 rules out.

## Dependencies

| Package | Now | Then |
| --- | --- | --- |
| `@starkeep/protocol-primitives` | ^0.14.0 | ^0.15.0 |
| `@starkeep/storage-adapter` | ^0.11.2 | ^0.12.0 |
| `@starkeep/storage-sqlite` | ^0.10.2 | ^0.11.0 |
| `@starkeep/sync-engine` | ^0.14.0 | ^0.15.0 |
| `@starkeep/shared-space-api` | ^0.10.2 | ^0.11.0 |

The five move together, because each pins the others exactly. `photos/` stays on app-client 0.12.0. The source diff between the two sets of tags shows four other changes:

- `collectStream` and `MockObjectStorageAdapter.get` return `Uint8Array` instead of `Buffer`. `photos-mobile/src` calls neither; `mobile-import-sync.test.ts` already normalises.
- `signRequest` may answer with a promise. The phone's signer stays synchronous.
- shared-space-api gains the shared-record routes, and storage-sqlite a browser entry. Neither is imported, and the main entry of each package imports no Node or WebAssembly module.
- sync-engine now exports `createChannelSyncStateStore`. The phone's own version adds `pulled()`, so it stays.

The sync engine's rounds, uploader, queue and state tables did not change.

## Modules touched

| File under `photos-mobile/` | Change |
| --- | --- |
| `package.json`, `pnpm-lock.yaml` (root) | The five versions |
| `src/db/upgrade-copy.ts` (new) | A3 |
| `src/work/version-gate.ts` (new) | The shared check and the listeners of A5 |
| `src/library-problem.ts` (new) | A4's mapping |
| `src/node.ts` | `migrate`, `cloud.health`, the gate on each path, `syncVersion` |
| `src/platform.ts` | `backupPath`, the build, the health URL |
| `src/work/tick.ts` | The report says "versions differ" instead of "no cloud" |
| `src/ui/use-library.ts`, `HomeScreen.tsx`, `SettingsScreen.tsx`, `use-foreground-work.ts` | A4, A6, the removal of old copies |
| `src/ui/UpdateBanner.tsx` (new) | A6 |

## Test plan

### Scenario tests

The six core scenarios move here (decision "The phone's scenarios live in starkeep-apps"). Every one has a test in the `unit` tier, which runs Vitest and Jest; the repository has no integration tier for the phone.

| Scenario | From core | Unit test | Device |
| --- | --- | --- | --- |
| PHOTOS-MOBSYNC-050 | MIGRATE-003 | Vitest: fixtures of a library from before the ledger open through `createMobileNode`; every record stays, and an unsynced photo reaches the fake cloud | D1 |
| PHOTOS-MOBSYNC-051 | MIGRATE-015 | Vitest: the same fixture with an injected breaking migration; library, copy, and a new photo's sync | D2 |
| PHOTOS-MOBSYNC-052 | MIGRATE-016 | Vitest: the migration throws at its last step, the node reopens, each record shows once | D2 |
| PHOTOS-MOBSYNC-053 | SYNC-078 | Vitest: device version 2 against `/health` 1. Jest: the banner over the grid | none |
| PHOTOS-MOBSYNC-054 | SYNC-079 | Vitest: device 1 against `/health` 2 and a 426. Jest: the banner | none |
| PHOTOS-MOBSYNC-055 | SYNC-080 | Vitest: photos imported while closed, then equal versions, then a desktop node that syncs with the same fake cloud. Jest: the banner leaves | none |
| PHOTOS-MOBSYNC-056 | SYNC-086, the phone's half | Vitest: 503 everywhere but `/health`; no closed gate; the photo arrives afterwards | none |
| PHOTOS-MOBSYNC-057 | new, F100 | Vitest: too little space. Jest: the message and "Try again" | D3 |
| PHOTOS-MOBSYNC-058 | new | Jest: the sentence in Settings | none |
| PHOTOS-MOBSYNC-059 | new, review A | Vitest: the error and the free space. Jest: the message and "Try again" | D3 |

No test here reaches a real cloud with another sync version, because none exists before release 2. Core's SYNC-082 tests the cloud's 426, and release 2's upgrade journey on sktest95 observes both sides together. Step A-5 gives scenarios 053 to 055 a `# Coverage: partial.` line for that gap.

### Further tests (Vitest unless noted)

- F1. Fixtures: one library from storage-sqlite 0.10.2 with the phone's own tables, aliases, queue and unsynced photos, and one empty 0.5.0 schema, the oldest that adopts. Both are SQL text. Step A-0 writes the first from today's code, before the update. PR C-apps reuses both.
- F2. The stamp: ledger row, build, label, unchanged rows in `sync_state` and the upload queue; a second open answers `current`.
- F3. `upgrade-copy`: scheme stripped, quote in a path, slash in an ID, a stale file replaced, the space limit on both sides, the WAL counted, copies of this process kept, earlier ones removed.
- F4. The runner over the op-sqlite-shaped driver on a real file, `VACUUM INTO` included.
- F5. Gate: concurrent callers share one check and none passes early; the health call times out with the background window; `refresh` on the button; both channels; each path of A5 held; no request leaves while closed.
- F6. Uploader: stops on close, keeps its queue, starts again from the next foreground pass.
- F7. The version header survives `withUserToken` and `withMobileKeySignature`, on `/sync/exchange` and on `/files/`, at version 2.
- F8. `library-problem`: each error code, SQLite's full message as op-sqlite words it, an unknown error with and without free space, and a phone that cannot say.
- F9. Jest: banner on both tabs and in landscape, beside the first-pull notice; failed node shows no "Loading…"; "Try again" reopens.
- F10. Tick report wording while closed.

### Device session

One session on the Android emulator `starkeep-a17`, under the device lock, about the size of STA-326's. No personal phone, and only `push-media.sh`'s library.

- D1. Install a release build of #93's head, load the test library, import without signing in. Install this branch's build over it with `adb install -r`. Expect `local.sqlite: recorded at 0001_baseline.` in the log and the same photos in the grid.
- D2. Settles C6. Build with an uncommitted patch that injects a breaking migration and 40,000 rows. Expect `upgraded`, a copy that op-sqlite opens with every row, and the same photos. Repeat with `adb shell am force-stop` during the upgrade, then open again.
- D3. Fill the emulator's storage, open the patched build, read the message, free the space, press "Try again". Then repeat it for the stamp, with no patch: install #93's build, load the library, fill the storage to the last byte, install this branch's build over it with `adb install -r`, and open Photos. Note the message, the log lines and the free bytes. If the full storage refuses the install, install first and fill the storage before the first launch.
- D4. Install this branch's build over D2's database, which now holds an upgrade the build does not know. Expect "Update Photos."
- D5. Run `pnpm --filter photos-mobile test:device` once, as a regression run of the launch.

### For the device session

Section "Results of the device session" holds what the runs showed. Step 4 ran none of D1 to D5. The shipper needed these facts, which the implementation settled or changed:

- D1 starts from #93's head, because the branch stacks on #93 and no longer on #91.
- The first launch after the update writes `[library] local.sqlite: upgrading to 0001_baseline.` and `[library] local.sqlite: recorded at 0001_baseline.` to the device log. Each later launch writes `[library] local.sqlite: current, 0001_baseline.`
- Every upgrade writes such an `upgrading to <id>.` line before it starts. A library that does not open writes `[library] the library did not open: <error>`.
- D2's injected migration goes into the option `migrate.migrations` of `createMobileNode`, which `photos-mobile/src/platform.ts` passes. `photos-mobile/__tests__/library-upgrade.test.ts` holds a breaking migration to copy.
- The copy lies beside the database as `local.sqlite.before-<id>`, with the slash in an app's upgrade ID replaced. The launch that upgraded keeps it. The next launch deletes it once the grid has loaded, so D2 must read the copy before it opens Photos again.
- D3 needs free space below twice the size of `local.sqlite` and its WAL, plus 50 MB. The message is "Free up space on this phone." with "Try again".
- D3's second part fills the storage before the first launch after the update, with this branch's build over #93's. Fill it from an `adb shell` without root, because root can also use the blocks that Android keeps for itself. Expect "Free up space on this phone.", the log line `[library] the library did not open: <error>`, and for an error that names no cause the line `[library] the phone has <bytes> bytes free`. Note all three. Then free the space, press "Try again", and expect every photo.
- That run confirms two points that no test reaches: how op-sqlite on Android words a full disk, and the limit of 10 MB (`FULL_PHONE_BYTES` in `photos-mobile/src/library-problem.ts`). If the log shows more free bytes than the limit beside such an error, raise the limit.
- D4 shows "Update Photos." with no button, because trying again cannot help.
- D1 to D5 run signed out, so no step reaches `/health` through the address that a phone signs in to (A102). One signed-in phone must sync once with a real cloud before this release ships: every sync now waits for that answer. Expect a photo to arrive, no "Update required", and no "Photos cannot reach the cloud." in Settings.

### Results of the device session

`ship-295a` ran D1 to D5 on 2026-12-12, on the emulator `starkeep-a17` (Android 17), with release builds of #93's head (4624966) and of this branch (95b6de4), signed out. The screenshots, the logs and D2's patch lie on the operator's machine, in `coord/evidence-ship-295a/`.

| Step | Result |
| --- | --- |
| D1 | Passed. The log says `upgrading to 0001_baseline.` and `recorded at 0001_baseline.`, the next launch says `current, 0001_baseline.`, and the grid shows the same 12 items. |
| D3, the stamp on a full phone | Partly passed. Photos showed the message once, and "Try again" then opened the library. Two defects appeared, and neither comes from this branch. Details follow. |
| D2 | Passed. C6 is settled: `VACUUM INTO` works on op-sqlite. |
| D3, the copy on a full phone | Passed in 3 of 3 runs. |
| D4 | Passed. Photos shows "Update Photos." with no button. The newer build then opens the library again, with every row. |
| D5 | Passed. `pnpm --filter photos-mobile test:device`: 6 of 6 flows. |

**D2.**

- The patch added 40,000 rows, which made a library of 55 MB, and an upgrade that rewrites them, renames the files and renames a table.
- The copy and the upgrade took 0.3 s together on the emulator, so K3 does not apply. A phone with slower storage takes longer.
- The copy passed `integrity_check` and held all 40,000 rows and every photo's old name. The library held the new names, and the grid showed the same 12 items.
- The launch after the upgrade removed the copy once the grid had loaded.
- `force-stop` hit the copy twice and the open transaction twice. A partial copy of 34 MB and one of 9 MB stayed behind, and the next launch replaced each. The library passed `integrity_check` after each stop, with no row changed. The last launch finished the upgrade and showed each photo once.

**D3, the copy on a full phone.**

- The log says `PhoneFullError: The library's upgrade needs 162136320 bytes, and the phone has 121741312 free.` The screen shows "Free up space on this phone." and "Try again". Pressing it on the full phone shows the same message again.
- After the filler file was gone, "Try again" upgraded the library and showed every photo.
- `Paths.availableDiskSpace` read 267,419,648 bytes when an app could use 121,794,560. The subtraction of Android's reserve works. Without it, the check would have let this upgrade start.
- With 189,984,768 usable bytes, above the limit, the upgrade went through.

**D3, the stamp on a full phone.**

- A full storage leaves `adb install -r` hanging, so the build went on first and the storage filled up before the first launch.
- With no free byte for apps, one launch showed "Free up space on this phone." and "Try again". The log says `[library] the library did not open: MigrationError: Upgrade 0001_baseline failed: Exception in HostFunction: [op-sqlite] statement execution error: database or disk is full.` A retry on the full phone logged the same error.
- After the space was free, "Try again" logged `recorded at 0001_baseline.` Photos then closed, because it ran out of memory while the grid loaded (STA-383). The next launch showed the grid with its photos.
- Android itself frees and takes a few pages all the time, so most launches on a full phone found the few pages that the stamp needs, and opened.
- With the storage held at no free byte during the launch, Photos closed before it opened the library, because Android's WorkManager could not write its own database (STA-382). #93's build does the same.
- No launch produced an error without a cause, so no log line gave the free bytes, and the limit of 10 MB stays unconfirmed. Nothing contradicts it.

**Still open.** No emulator can sign in to a cloud, because the cloud refuses its key. A signed-in phone must sync once with a real cloud before the phone release (the last point of section "For the device session").

### Tiers before the PR is ready

Tier 1 (`pnpm check:links`, `pnpm typecheck`, `pnpm test`), `pnpm test:integration`, the checker, and the device session. Tier 2 and tier 3 cover `photos/`, which does not change.

## Removed or narrowed behaviour

Sync now stops where it used to try. No scenario in `scenarios/` asserts a sync across versions, and no test in `photos-mobile/__tests__` or `__ui_tests__` names a 426. Two behaviours change for a reader of the tests:

- "Loading…" no longer covers a library that failed to open. PHOTOS-MOB-019's note speaks of the first read only and stays true. `home-first-run.test.tsx` uses the state "starting" and stays.
- `createMobileNode` with a cloud needs `cloud.health`. Seven test files change their setup: `mobile-storage`, `mobile-node-sync`, `mobile-residency`, `albums`, `photos-channel`, `import-gate` and `mobile-import-sync`.

## Steps

Each is one commit, and each leaves the suite green.

- A-0. The fixtures of F1, from today's dependencies.
- A-1. The five versions, the stamp and its log lines (A1, A2); F2, F4; PHOTOS-MOBSYNC-050.
- A-2. `upgrade-copy` and the removal (A3); F3; PHOTOS-MOBSYNC-051 and 052.
- A-3. The library that does not open (A4); F8, part of F9; PHOTOS-MOBSYNC-057.
- A-4. The gate in the node and the platform (A5); F5 to F7, F10; PHOTOS-MOBSYNC-056.
- A-5. The banner and Settings (A6); the rest of F9; PHOTOS-MOBSYNC-053, 054, 055 and 058.
- A-6. Test lines and marks. An unanswered F100 moves into `scenarios/questions.md` as Q111, and PHOTOS-MOBSYNC-057 cites it. The draft PR opens at A-1's push, the first with working code.

## Invariants

Neither repository has a system constraints document yet, so the plan names them here:

- A member never loses a photo or a record. Every change to the database runs in one transaction; a breaking one has a checked copy first; a refusal changes nothing; a closed gate only waits.
- Apps are local-first. The gate never holds an import, the grid, albums, captions or the viewer, and a signed-out phone has no gate.
- One node per process. The gate, the copy and the stamp all sit inside its one open.

## Assumptions

- A100. `VACUUM INTO` works through op-sqlite's `executeSync`. Confirmed by D2 on 2026-12-12.
- A101. An existing phone library adopts. Confirmed for storage-sqlite 0.5.0 to 0.10.2 (P1), and for #93's library on op-sqlite (D1).
- A102. `<cloud>/health` answers through the address a phone signs in to. Source reading of core's routes. No run from a phone yet. A wrong address now stops every sync of a signed-in phone, because the phone syncs only after the cloud answered `/health`, so a signed-in phone must sync once before this release ships (section "For the device session").
- A103. A release build writes `console` lines to the device log. Confirmed by D1.

## Corner conditions

- A launch that stops during the stamp, the copy or the upgrade: PHOTOS-MOBSYNC-052, F3, D2.
- A background window that opens the updated Photos first: same node and same path; F2 runs without a screen.
- Two operations at once: F5.
- A 426 that arrives in the middle of a sync: F5. Rounds persist their own watermarks.
- Signing in or out while the gate is closed: the node reopens with a new gate, and a signed-out node has none; F9.
- A phone that skipped releases: F1's 0.5.0 fixture.
- Mobile data: rows-only syncs ask the gate as well, so the banner does not wait for Wi-Fi; F5.
- A throttled `/health` (429 or 503): reads as no answer, and the gate keeps its last state; F5.
- A copy of a large library on the JavaScript thread: the screen stays on "Loading…" for its length. D2 reports the seconds for PR C-apps, the first release where a member waits.

## Contingencies

- K1. Trigger: D2 shows `VACUUM INTO` failing on op-sqlite. Action: core's C6, a `backup(id)` callback, in release 2. This PR can still ship, because release 1 copies nothing.
- K2. Trigger: #93 changes after review. Action: rebase; this branch shares `node.ts`, `platform.ts`, `HomeScreen.tsx`, `use-library.ts` and the scenario files with it.
- K3. Trigger: D2's copy takes long enough to read as a hang. Action: PR C-apps shows a text before the upgrade starts. Its own scenario comes first.

## Collisions

- **#93** (`fix/sta-366-phone-public-links`) is this branch's base. Merge it first. #91 and #92 (STA-356, STA-359) are on main, and #92 brought the marks tool.
- **`feat/sta-295-common-data-package`** sets the same five lines of `package.json` to versions that npm does not hold yet (storage-sqlite ^0.12.0, sync-engine ^0.16.0, `common-data-api` ^0.12.0), and renames one import and one option in `node.ts` and one import in `library-binding.ts`. It can only land after core's next release, so this PR goes first. Whoever rebases it takes its versions and keeps this branch's code.
- **PR C-apps** stacks on this branch. It adds `objects` and `appMigrations` to A1's option, and the files' move to A3's space check.

## Changes wanted in starkeep-core

None blocks this PR. `feat/sta-295-release-2` has its own writer, so the report passes these on:

1. The runner accepts any file at the backup path (`backUp` in `packages/storage-sqlite/src/migrations/runner.ts`, problem 9). A computer that stopped during its copy keeps a damaged one. Release 2 holds the first breaking migration, so the fix belongs in it.
2. `createSyncVersionGate().allows()` answers from the old state while the first check runs (problem 10). The local data server asks it once per engine and starts each uploader on the gate's initial open state (`sync-supervisor.ts`). From release 2, a computer updated before a cloud from before release 1 could send new keys to it. One shared check in the gate fixes both.
3. After this PR merges: delete MIGRATE-003, MIGRATE-015, MIGRATE-016, SYNC-078, SYNC-079 and SYNC-080, link to PHOTOS-MOBSYNC-050 to 055, and limit SYNC-086 to the computer with a link to PHOTOS-MOBSYNC-056.

## Architecture questions

None. The change adds no package, table of its own, framework or protocol; the ledger table came with core's F44 to F51.

## Owner questions

F100 (Merge-safe) in `owner-questions.md`: what a phone too full for the copy does. The owner answered option 3 on 2026-12-12.

# Release 2 (PR C-apps)

Written at step 4 on 2026-12-12 from starkeep-core's `pipeline/sta-295/plan-release-2.md` and from core's merged code (1737bedb). Where the two differ, the code holds, and `decisions.md` logs the difference.

## Problems that release 2 solves on the phone

1. The phone's library names its tables, keys and folders `shared`, and the cloud of release 2 refuses those keys.
2. The phone's own tables and its file of unfinished uploads hold such keys too, and core's migration cannot know them.
3. The safety copy's interface changed in core, and this is the first release that makes the copy.
4. The space check can refuse a phone whose first try stopped after the copy, because the copy itself takes the room that the check asks for again.

## What a phone does at its first launch

| # | Action | A stop here leaves | The next launch |
| --- | --- | --- | --- |
| 1 | Checks the space, then copies the database to `local.sqlite.before-0002_common_data` | Part of a copy under another name; nothing else changed | Deletes the part and starts again |
| 2 | Opens the transaction and renames the folder `objects/shared` to `objects/common-data` | The files in the new folder, the keys old | Finds no old folder and goes on with 3 |
| 3 | Renames the tables and rewrites the keys, in the same transaction | As 2, because the transaction rolls back | As 2 |
| 4 | Rewrites the phone's own tables in `photos-mobile/0001`, a transaction of its own | The platform's tables new, the phone's own old; no screen reads between the two | Runs `photos-mobile/0001` alone, without a second copy |
| 5 | Moves what still sits under `objects/shared`, also a file that step 2 could not move | As 4 | Moves it at any later launch |

- No screen, background window or sync reads the library before step 5 ends, because all of them wait for the one node of the process (`src/work/node-handle.ts`).
- A phone from before release 1 stamps `0001_baseline` first and then runs the same steps.
- The camera roll's files are no part of any step.

## Design of release 2

- **The mover.** `ExpoObjectStorageAdapter.movePrefix` renames the whole folder when the target does not exist, and merges file by file when it does. Of two files under one key, the longer one stays. A file that cannot move stays in the old folder, and the upgrade finishes without it. One rename cannot stop halfway, and its time does not grow with the library.
- **Step 5** covers a power cut that keeps the database's commit and loses the folder's new name, because Android flushes the two apart.
- **The phone's own migration** rewrites `device_media_aliases`, `motion_photo_index` and the three sweep positions.
- **The copies.** `createUpgradeCopies` implements core's `StoreCopies`. The room that an earlier copy of the same upgrade holds counts as free, and the copy that replaces it deletes it first. `photos-mobile/0001` makes no copy while one from the platform's upgrade exists, because that one holds the library from before both.
- **Unfinished uploads.** The session file drops entries under `shared/`, and the upload starts again under the new key.

## Checks on a device before the release

No emulator ran for this PR's step 4. Section "Results of the device session for release 2" holds what the session of step 7 showed. A device session must see these:

- E1. Install release 1 (c8d3772), load the test library, let the previews build, then install this build over it. Expect `upgraded 0001_baseline → 0002_common_data` in the log, no folder `objects/shared`, every preview, and a motion photo that plays. Note how long the launch takes.
- E2. The same with `adb shell am force-stop` during the upgrade.
- E3. One signed-in phone syncs once with a cloud on sync version 2 (STA-385).
- E4. E1 on a library of several thousand photos with their previews. Note the time between `upgrading to 0002_common_data` and `upgraded` in the log.
- E5. Cut the emulator's power (`adb emu kill` without `adb shell sync`) right after the `upgraded` line. Expect every preview at the next launch, and either no line or `moved the files that an upgrade left behind`.
- E6. Out of scope. It was E1 on an emulator with Android 7. The owner decided on 2026-12-12: "I think we should establish a minimum supported Android version, which I think should be Android 12. Android 7 is extremely old and we don't need to support it." Section "The minimum Android version" holds what follows.
- E7. Fill the phone until Photos shows "Free up space on this phone.", with the largest font size and with TalkBack on. Expect both buttons whole and read as buttons. Press "Continue without a copy", and expect the library, or the same screen when the upgrade itself has no room.

### Results of the device session for release 2

Problems found:

1. **Blocking, fixed on this branch: most libraries on Android 12 and older stay shut after the update.** Photos shows "Photos cannot open your library." at every launch, and "Try again" does not help. An Android 7 emulator showed it with 44, 69, 119, 319 and 4,019 photos; only the library of 19 photos opened. An Android 12 emulator showed it with 44 and 64 photos. Section "The fix of problem 1" holds the fix and its run on Android 12.
2. **Low: the move of single files holds about 2 KB of memory for each file until it ends.** A phone with little memory closes Photos during the move. Each launch goes on from there, and no file is lost. Android 12 renames the folder instead, so it moves single files only when both folders hold files or the phone refuses the rename.
3. **Low: on Android 12 the keyboard covers "Create" and "Cancel" of the sheet "New album".** The check key of the keyboard creates the album, and the Back key uncovers the buttons. Release 1 does the same, so this PR did not cause it.

`ship-295r2` ran the session on 2026-12-12 with release builds of release 1 (c8d3772) and of this branch (80371fd), signed out, on `starkeep-a17` (Android 17) and on a throwaway Android 7 emulator (API 24). The screenshots, logs, scripts and test libraries lie on the operator's machine, in `coord/evidence-ship-295r2/`.

| Check | Result |
| --- | --- |
| E1 | Passed. 19 photos and videos, 52 previews, 1 album with 2 photos, 2 captions and 2 pending uploads, all the same before and after. The upgrade took 0.2 s. |
| E2 | Passed on Android 17, with 10 stops. |
| E3 | Not run. It needs a real phone and a cloud on release 2 (STA-385). |
| E4 | Passed on Android 17. With 4,019 photos and 12,052 previews, the upgrade took 0.6 s to 0.7 s, and the grid showed 3 s to 3.5 s after the start. In one more run, Photos' background task did the upgrade before anyone opened the app. |
| E5 | Passed, twice. The folder kept its new name through both power cuts, so `moved the files that an upgrade left behind` never ran after one. |
| E6 | **Failed** for every library above 19 photos. Out of scope since the owner's decision. |
| E7 | Passed, with the largest font and TalkBack. |
| A file that cannot move | Passed on Android 17 and on Android 7. |

**How the session counted.**

- A script compared every row of every table and the hash of every file before and after, with the old names mapped to the new ones. "The same" means no row and no file lost or changed, no old key left, and `integrity_check` without a finding. Rows that Photos writes after it opens, such as the place of a sweep, count apart.
- The builds under test were plain release builds. The script read the files through a second build that differs only in Android's debuggable flag. The stops by `kill -9` ran on that second build.
- A signed-out phone makes no caption and no pending upload, so the session wrote these into release 1's library by SQL, with a photo that is in no camera roll and whose only copy is Photos' own file. The large library holds copies of the test photos, and each preview has bytes and a hash of its own.
- Two counts first showed damage that the tools had made: a snapshot during Photos' background task, and a restore into a read-only folder. Both passed once the tools were right.

**Problem 1, the library that stays shut.**

- The log says `Upgrade 0002_common_data failed: Exception in HostFunction: [op-sqlite] statement execution error: disk I/O error`, with 5.6 GB free.
- The cause: SQLite writes a temporary file when the upgrade changes more than a few keys. `strace` shows that it looks for `/var/tmp`, `/usr/tmp` and `/tmp`, and Android 7 has none of them. Android names a folder in `TMPDIR` for every app only since Android 13 (`ActivityThread.java` of `android12-release` and `android13-release`).
- The statement about Android 12 came from Android's source at first. The later run on Android 12 confirmed it: the folders `/tmp`, `/var/tmp` and `/usr/tmp` do not exist there, and 80371fd failed with the same log line. Android 8 to 11 did not run.
- A `/tmp` on the emulator, with no other change, let the same stuck library upgrade whole.
- A probe build with `PRAGMA temp_store = MEMORY` in `applyConcurrencyPragmas` (`photos-mobile/src/db/op-sqlite-driver.ts`) opened the stuck libraries of 44, 119 and 4,019 photos, with nothing lost. The probe is not on this branch.
- Nothing is lost while the library is shut. The database stays as release 1 left it, and the files sit in the new folder.

**Problem 2, the memory of the move.**

- Android 7 moves the files one by one. 24,106 files took 22 s, the screen said "Loading…", and the Java memory grew from 14 MB to 60 MB.
- With the emulator's limit of 48 MB for an app, Android closed Photos after 22 s. The next try moved the rest. With 192 MB, the limit on `starkeep-a17`, the move finished.

**E2, the stops.**

| Stop | What it left |
| --- | --- |
| `force-stop` before the `upgrading` line | Release 1's library, untouched |
| `kill -9` during the copy | Release 1's library and an empty partial copy |
| `kill -9` between the copy and the rename | Release 1's library |
| `kill -9` right after the folder's rename | The files in the new folder, the keys old |
| Five times `force-stop` at the `upgrading` line or later, with 19 and with 4,019 photos | The upgraded library, because `force-stop` takes longer than the rest of the upgrade |
| `kill -9` at the first write to SQLite's log | The upgraded library, because Android started Photos again at once and it finished |

Each next launch held everything that E1 counts. On Android 7, a stop in the middle of the move left 8,405 files in the new folder and 15,701 in the old one, and the next launch finished with nothing lost. The emulator had a `/tmp` for that run.

**E7, the full phone.**

- Both buttons are whole at a font size of 200 %. TalkBack reads "Free up space on this phone.", "Try again. Button" and "Continue without a copy. Button", and a double tap presses them.
- "Continue without a copy" with room for the upgrade opened the library with everything. Without that room, the same screen came back with both buttons, and a later try lost nothing. Android 7 with a `/tmp` did the same.
- With no free byte at all, SQLite says only `disk I/O error`. Photos then read 0 free bytes and showed "Free up space on this phone." with "Try again", which confirms the check behind `FULL_PHONE_BYTES`.

**The file system's words for a full phone.** `NO_ROOM` matches both, and the upgrade stopped with nothing lost.

- Android 17: `Call to function 'FileSystemFile.moveSync' has been rejected. → Caused by: java.nio.file.FileSystemException: <old path> -> <new path>: No space left on device`
- Android 7: `Call to function 'FileSystemFile.moveSync' has been rejected. → Caused by: java.io.IOException: write failed: ENOSPC (No space left on device)`. It left 12.9 MB of a 35 MB file at the new path. The next try replaced that part with the whole file.
- A folder that cannot be made says `directory already exists or could not be created`, without a word about space (code reading). No run reached it, because SQLite fails first on a phone without a free block.

**A file that cannot move.** A preview's folder without write permission, next to an existing `objects/common-data`, stood in for a damaged file. The library opened, the log said `shared/ still holds 2 file(s) that cannot move`, and the file moved at the first launch after the folder took writes again. When Android copied the file but could not delete the old one, both stayed, and the later launch removed the old one.

**Known problems, counted apart.** STA-383 closed Photos once on Android 17, after a cleared cache, and at several launches on Android 7, with release 1 too. STA-386 left a few empty tiles.

### The fix of problem 1

Problems it solves:

1. **The library stays shut on Android 12 and older after the update.** This is problem 1 above.
2. **The first sign-in fails on the same phones, with release 1 and the version before it.** The sign-in rewrites every file key in one statement, and SQLite wants a temporary file for it. The phone then never syncs. The sign-in moves the files before it rewrites the keys, so previews can also stop opening. The session of 2026-12-12 could not see this, because an emulator cannot sign in.

`keepTemporaryFilesInMemory` in `photos-mobile/src/db/op-sqlite-driver.ts` sets `PRAGMA temp_store = MEMORY` when the driver opens a connection. `platform.ts` holds the only driver, so the app, the background task and the safety copy all get it. A phone that refuses the setting still opens the library, and the log says why.

A C program replayed the statements of the upgrade on op-sqlite's own SQLite (3.51.3, from 17.1.3), with the folders `/var/tmp`, `/usr/tmp` and `/tmp` renamed to ones that do not exist. The large library has 40,019 photos, 160,073 records and a database of 199 MB, grown from the emulator's library. The peak is SQLite's own count (`sqlite3_memory_highwater`), on a Mac.

| Setting | 4,019 photos | 40,019 photos |
| --- | --- | --- |
| None, no folder | `disk I/O error` at the first large `CREATE INDEX` | the same |
| None, with `/tmp` | 5 MB | 5 MB, 3.3 s |
| Temporary files in memory | 11 MB | 71 MB, 3.1 s |
| Temporary files in a folder of the app's own | not run | 5 MB, 3.2 s |

- The peak of 71 MB lasts for one statement, the new keys of the records. The next largest is 43 MB, and the safety copy needs 5 MB with every setting. SQLite's memory is native, so Android's limit on the Java heap does not count it.
- With memory, the first sign-in peaks at 69 MB for 40,019 photos.
- Without a folder, the first sign-in of release 1's `@starkeep/storage-sqlite` 0.11.0 passed with 29 photos and failed with 44, 69, 119, 4,019 and 40,019. Release 1's `VACUUM INTO` passed with 40,019.

**What a device showed.** `ship-295r2` ran release builds of 9bb7407 on 2026-12-12, signed out, on a throwaway Android 12 emulator (API 31, 3 GB of memory) and on `starkeep-a17`. Every check passed. No run lost or changed a file, and no log holds the line `SQLite cannot keep its temporary files in memory`.

| Check | Result |
| --- | --- |
| The defect, with 80371fd on Android 12 | Shown with 44 and with 64 photos: `disk I/O error`, and the library stays shut. |
| This build over those two stuck libraries | Both opened whole. |
| E1 on Android 12, from release 1 | Passed with 64 and with 4,019 photos. The upgrade of 4,019 photos took 0.6 s. |
| The camera-roll links | All 63 links of a library that release 1 built on the same emulator stayed the same. |
| `kill -9` in the middle of the upgrade, that library with copies up to 4,019 photos | The files were in the new folder and the keys old. The next launch finished with nothing lost. |
| Nearly full phone, the same large library | "Free up space on this phone." came without room for the copy. "Continue without a copy" showed it again without room for the upgrade, and opened the library whole with room. |
| Memory, 4,019 photos | 195 MB before the upgrade and 226 MB at its end, the highest value until then, as Linux counts the app's resident memory (`VmHWM`). |
| E1 on Android 17 | Passed with 19 photos, 52 previews, 1 album, 2 captions and 2 pending uploads. All 18 camera-roll links stayed the same. |

- A library from another emulator changes some camera-roll links after the upgrade: 17 in the libraries of 44 and of 4,019 photos. Photos imports the camera roll after it opens, finds the same photos under the numbers of this emulator, and points the links there. The libraries built on the emulator itself show no such change.
- After the upgrade, the app's memory rose to 507 MB while Photos took in 43 camera-roll photos that the library did not hold. The next launch, without an upgrade, stayed at 262 MB.
- Android 12 does not let the app's own user stop the app with `kill`, so the stop ran as root on the second build of the session above.

**What a device must still check.** The first sign-in on a phone with Android 12, with E3, because only a real phone can sign in (STA-385).

### The minimum Android version

Photos installs on Android 12 (API 31) and later, by the owner's decision of 2026-12-12 (check E6 above). The fix of problem 1 stays, because Android 12 also names no folder for temporary files.

- `photos-mobile/app.json` holds the value, as `minSdkVersion` of the plugin `expo-build-properties`. `expo prebuild` writes it to `android/gradle.properties`, and the app and every local module read it from the root project.
- `photos-mobile/__tests__/android-minimum.test.ts` runs the prebuild's plugins and fails when the value is not 31.
- A phone below Android 12 refuses the install and keeps the version it has. Once its cloud runs release 2, that version shows "Update required" and cannot update.

Code that serves only versions below Android 12, or that they alone are known to need:

| Code | What happens to it |
| --- | --- |
| The look in `movePrefix` (`photos-mobile/src/storage/expo-object-storage.ts`) whether the rename took place. Only Android 7 is known to report success and move nothing. | Stays. It costs one call, it proves that the files moved before the database points at their new names, and the files can be a member's only copy. |
| `SDK_INT < R` in `trashMediaUris` (`photos-mobile/modules/starkeep-media-hash/`, the Kotlin module and the note in `index.ts`). Android 10 and older have no trash. | Stays for a ticket, because no test covers the function |

The move of single files stays, because it also merges two folders that both hold files. The share sheet's checks for Android 13, 14 and 15 stay, because Android 12 lacks what they guard.
