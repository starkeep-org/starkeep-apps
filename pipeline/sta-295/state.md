# STA-295 Photos mobile, release 1 (PR A-apps)

- ID: STA-295
- Short name: Photos mobile release 1 (PR A-apps)
- Operator: amkoller
- Ticket: STA-295
- Size: normal
- Order: 1
- Step: 6 Review C is done (`review-3.md`), with no change of code
- Next: 7
- Blocked by: starkeep-apps #93 (the branch stacks on its head 4624966)
- PR: starkeep-org/starkeep-apps#95, draft
- IDs: PHOTOS-MOBSYNC-050…069 (050…059 used), F100…109 (F100 used), A100…109 (A100…A103 used), apps Q111…115 (Q111 used)
- Updated: 2026-12-12 06:33

## Request

The owner's request and the requirements of STA-295 live in starkeep-core, `pipeline/sta-295/` on `feat/sta-295-release-2`. This branch carries the slice "PR A-apps" of `requirements.md`, section "Slices": "Photos mobile adopts the phone ledger and runner, the baseline stamp, the `Starkeep-Sync-Version` header, the `/health` check and the "Update required" banner (R14, R21, R22). The change follows core's release 1, because committed app code uses published core."

Core's release 1 is on npm since 2026-12-10: `@starkeep/storage-adapter` 0.12.0, `@starkeep/storage-sqlite` 0.11.0, `@starkeep/sync-engine` 0.15.0 and `@starkeep/protocol-primitives` 0.15.0. Release 2 goes live only after this change reaches phones.

## Runs of step 4

The code head is 1233c03. Commit 26d963c adds only result marks, and the checks after the unit tier ran on it.

- `pnpm scenario-marks unit --workers 2` at 1233c03: 2474 passed or failing as expected, 0 failed, 5 skipped. Nine scenarios changed to passing.
- `pnpm test` at 26d963c: exit 0. Photos mobile counts 952 passed and 12 expected failures in Vitest, and 137 passed in Jest.
- `pnpm test:integration` at 26d963c: 74 passed, 15 skipped. An earlier run failed 6 tests because Photos web's client and derivation worker were not built yet; CI builds both first.
- `pnpm install --frozen-lockfile`, `pnpm check:links` and `pnpm typecheck` at 1233c03, and `pnpm check:scenarios`, `pnpm check:scenarios:strict`, `pnpm --filter photos-web build` and `pnpm --filter photos-web derive:build-worker` at 26d963c: all pass.
- The device session (D1 to D5) has not run. `plan.md`, section "For the device session", lists what it needs.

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
