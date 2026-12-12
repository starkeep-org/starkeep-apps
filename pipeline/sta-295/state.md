# STA-295 Photos mobile, release 2 (PR C-apps)

- ID: STA-295
- Short name: Photos mobile release 2 (PR C-apps)
- Operator: amkoller
- Ticket: STA-295
- Size: normal
- Order: 1
- Step: 7 The device checks on Android 12 and on Android 17 passed with 9bb7407 (`plan.md`, section "The fix of problem 1")
- Next: the coordinator's merge check, then mark #96 ready
- Blocked by: none
- Branch: feat/sta-295-photos-mobile-release-2
- PR: #96 (draft)
- IDs: PHOTOS-MOBSYNC-060…069, F101…109, A104…109, apps Q112…115
- Updated: 2026-12-12 12:25

## Request

The requirements and the plan of release 2 live on starkeep-core's main: `pipeline/sta-295/requirements.md` and `pipeline/sta-295/plan-release-2.md`, sections "PR C-apps (starkeep-apps)" and "Steps" (A-1 to A-3). The owner approved the start of this slice on 2026-12-12, after starkeep-apps #95 merged.

A phone with release 1 of Photos installs this build. At the first launch, its library moves to the common data layout, every photo, album, caption and pending upload stays, and the phone then syncs with a cloud on sync version 2.

## Runs of step 4, release 2

The code head is b90cb35. Later commits hold result marks and this folder only. Every run used uncommitted overrides onto packages packed from starkeep-core 1737bedb, with the versions of starkeep-core #290.

- `pnpm typecheck`: pass.
- `pnpm scenario-marks unit --workers 2`: 2525 passed or failing as expected, 0 failed, 5 skipped. PHOTOS-MOBSYNC-060 to 063 changed to passing.
- `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker`, then `pnpm scenario-marks integration --workers 2`: 74 passed, 0 failed, 15 skipped. No mark changed.
- `expo export --platform android` bundles the app. No device ran it.
- Without the overrides, `pnpm check:links`, `pnpm check:scenarios` and `pnpm check:scenarios:strict`: all pass.

After option 3 of F100, the code head is 8842327, with the same overrides:

- `pnpm scenario-marks unit --workers 2`: 2542 passed or failing as expected, 0 failed, 5 skipped. PHOTOS-MOBSYNC-065 and 066 changed to passing.
- `pnpm typecheck`, and without the overrides `pnpm check:links`, `pnpm check:scenarios`, `pnpm check:scenarios:strict` and `pnpm check:icons`: all pass.
- The integration tier did not run again, because it covers Photos web only and the change touches only `photos-mobile`.

After review B, the code head is bfdc3bd, with the same overrides:

- `pnpm scenario-marks unit --workers 2`: 2545 passed or failing as expected, 0 failed, 5 skipped. PHOTOS-MOBSYNC-067 changed to passing.
- `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker`, then `pnpm scenario-marks integration --workers 2`: 74 passed, 0 failed, 15 skipped. No mark changed.
- `pnpm typecheck`, `pnpm check:links`, `pnpm check:icons`, `pnpm check:scenarios` and `pnpm check:scenarios:strict`: all pass.

After review C, the code head is 4255574, on main a5932ae, with core's packages from npm and no override:

- `pnpm install --frozen-lockfile`: pass. The lockfile change holds only core's five packages.
- `pnpm scenario-marks unit --workers 2`: 2577 passed or failing as expected, 0 failed, 5 skipped. PHOTOS-MOBSYNC-068 changed to passing.
- `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker`, then `pnpm scenario-marks integration --workers 2`: 74 passed, 0 failed, 15 skipped. No mark changed.
- `pnpm typecheck`, `pnpm check:links`, `pnpm check:icons`, `pnpm check:scenarios` and `pnpm check:scenarios:strict`: all pass.
- `expo export --platform android` bundles the app. No device ran it.

The device session of step 7 ran on 80371fd, whose app code is that of 4255574. E1, E2, E4, E5, E7 and a file that cannot move passed on Android 17. E6 failed on Android 7. `plan.md`, section "Results of the device session for release 2", gives the details.

After the fix of problem 1 of that section, the code head is 397fa25:

- `pnpm scenario-marks unit --workers 2`: 2580 passed or failing as expected, 0 failed, 5 skipped. PHOTOS-MOBSYNC-069 changed to passing.
- `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker`, then `pnpm scenario-marks integration --workers 2`: 74 passed, 0 failed, 15 skipped. No mark changed.
- `pnpm install --frozen-lockfile`, `pnpm check:links`, `pnpm typecheck` and `pnpm check:icons`, and on the result marks `pnpm check:scenarios` and `pnpm check:scenarios:strict`: all pass.
- Without the fix, the new test of PHOTOS-MOBSYNC-069 and two new driver tests fail.

After the owner's minimum of Android 12, the code head is 1e492b5:

- `pnpm scenario-marks unit --workers 2`: 2581 passed or failing as expected, 0 failed, 5 skipped. No mark changed.
- `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker`, then `pnpm scenario-marks integration --workers 2`: 74 passed, 0 failed, 15 skipped. No mark changed.
- `pnpm install --frozen-lockfile`, `pnpm check:links`, `pnpm typecheck`, `pnpm check:icons`, `pnpm check:scenarios` and `pnpm check:scenarios:strict`: all pass.
- `expo prebuild` in a scratch copy of c112de6's files wrote `android.minSdkVersion=31`, and Gradle's configuration gave 31 for the app and for every module, the six local ones included. Nothing was built.

The device session on 9bb7407, whose app code is that of 1e492b5, passed on Android 12 and on Android 17. `plan.md`, section "The fix of problem 1", gives the results.

Left before the merge:

- The coordinator's merge check.
- E3 before the phone release, on a real phone (STA-385).

# Release 1 (PR A-apps, merged as #95)

## Runs of step 4

The code head is 1233c03. Commit 26d963c adds only result marks, and the checks after the unit tier ran on it.

- `pnpm scenario-marks unit --workers 2` at 1233c03: 2474 passed or failing as expected, 0 failed, 5 skipped. Nine scenarios changed to passing.
- `pnpm test` at 26d963c: exit 0. Photos mobile counts 952 passed and 12 expected failures in Vitest, and 137 passed in Jest.
- `pnpm test:integration` at 26d963c: 74 passed, 15 skipped. An earlier run failed 6 tests because Photos web's client and derivation worker were not built yet; CI builds both first.
- `pnpm install --frozen-lockfile`, `pnpm check:links` and `pnpm typecheck` at 1233c03, and `pnpm check:scenarios`, `pnpm check:scenarios:strict`, `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker` at 26d963c: all pass.
- The device session ran at step 7.

## Runs of step 5, review A

Review A changed logic, so both tiers ran again on the final code head, edd2b00. Later commits hold the run log and this folder only.

- `pnpm check:links` and `pnpm typecheck`: pass.
- `pnpm scenario-marks unit --workers 2`: 2483 passed or failing as expected, 0 failed, 5 skipped. No mark changed.
- `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker`, then `pnpm scenario-marks integration --workers 2`: 74 passed, 0 failed, 15 skipped. No mark changed.

## Runs after the findings of review A

The code head is 3626502. Later commits hold result marks and this folder only.

- `pnpm scenario-marks unit --workers 2`: 2487 passed or failing as expected, 0 failed, 5 skipped. PHOTOS-MOBSYNC-059 changed to passing.
- `pnpm check:links`, `pnpm typecheck`, `pnpm check:scenarios` and `pnpm check:scenarios:strict`: all pass.
- `expo export --platform android` bundles the new import from `expo-file-system/legacy`. No device has called it.
- The integration tier did not run again, because it covers Photos web only and the change touches only `photos-mobile`.

## Runs of step 6, review B

The code head is d10eac4. Later commits hold the run log and this folder only.

- `pnpm scenario-marks unit --workers 2`: 2490 passed or failing as expected, 0 failed, 5 skipped. No mark changed.
- `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker`, then `pnpm scenario-marks integration --workers 2`: 74 passed, 0 failed, 15 skipped. No mark changed.
- `pnpm check:links`, `pnpm typecheck`, `pnpm check:scenarios` and `pnpm check:scenarios:strict`: all pass.

## Runs of step 6, review C

The code head is still d10eac4, so the full tiers did not run again.

- `npx jest --maxWorkers=2 __ui_tests__/upgrade-space.test.tsx __ui_tests__/library-problem.test.tsx` at 981b248: 8 passed. With `platform.ts` from before d10eac4: 2 failed, 6 passed, as expected.
- `pnpm check:scenarios` at 981b248: 462 scenarios, 0 errors.

## Runs of step 7

The app's code is still that of d10eac4. Commit 2c0c12f raises the time limit of Photos mobile's component tests, because the hosted runner compiles the screens inside the first test.

- Device session D1 to D5 at 95b6de4 on `starkeep-a17`: D1, D2, D4, D5 and D3's copy step passed, and D3's stamp step passed in part. It found STA-382 and STA-383, which #93's build shows too. `plan.md`, section "Results of the device session", gives the details.
- `pnpm --filter photos-mobile test:device` at 95b6de4: 6 of 6 flows passed.
- `npx jest --maxWorkers=2 --no-cache` in `photos-mobile` at 2c0c12f: 142 passed. `pnpm check:scenarios` and `pnpm check:scenarios:strict` on the records: 462 scenarios, 0 errors.
- Before the phone release, one signed-in phone must sync once with a real cloud. An emulator cannot sign in.
