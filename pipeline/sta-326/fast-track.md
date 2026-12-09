# STA-326 and STA-315: starkeep-apps test tooling

This fast-track document replaces steps 1 to 3 (requirements, scenarios, plan) for two starkeep-apps tooling tickets on `main` at `1b8afd9`. STA-326 carries themes B and E of `~/projects/starkeep/2026-12-08-friction-triage.md` for starkeep-apps, and STA-315 tracks the stale Vitest cache. Both change only test tooling, so one PR carries both. The run-state location and the run lock come from core PR #277 (STA-324), so this PR merges after #277.

## Problems

1. An e2e run after a change of `STARKEEP_CORE_DIR` can import the harness of the checkout linked before. Vitest's module cache in `node_modules/.vitest-cache` keeps each transformed test file with the resolved paths of its imports, so an unchanged `photos-journey.test.ts` imports the old checkout's `@starkeep/e2e-aws`. On 2026-12-08 a Photos tier-3 run deployed another checkout's code this way, and only a build path in the log showed it (STA-315).
2. Photos' tier-3 log uses Vitest's default reporter, which names only the failed step of a bailed journey. A reader cannot tell which steps passed or skipped, or why (STA-326).
3. Photos' journey keeps its run state in the worktree that last ran the prefix (`photos/e2e-aws/.run/<prefix>/`), while core's journey moves it to `~/.local/state/starkeep-e2e/<prefix>/` with #277 (STA-326).
4. Core's app cloud run (`e2e-aws/src/app-cloud-run.ts`) writes `config.json` in the shared run-state folder without the prefix's run lock (STA-326, comment of 2026-12-09).
5. The Android emulator's camera roll lost its files across a restart, because nothing synced storage before the emulator stopped (STA-326).
6. A change to `photos-mobile/maestro/` was committed without a device run and broke every flow (STA-326).

## Requirements

- R1. `scripts/link-core-harness.mjs` writes the linked checkout into a marker file in each `node_modules/.vitest-cache` from the app's folder up to its repository's root, and deletes a cache whose marker is missing or names another checkout (step-5 decision).
- R2. The script prints the resolved core checkout and its commit, with the branch and an uncommitted-changes note, before it links. `pnpm test:e2e` and `pnpm test:aws` run the script first, so the line opens each run's log.
- R3. A tier-1 test runs a throwaway app's tier-3 suite (Vitest) and tier-2 suite (Playwright) after two different links, and asserts that each run imports the harness from the checkout linked last. The test fails before R1.
- R4. Every copy of `link-core-harness.mjs` gets the same change: starkeep-apps, starkeep-core's `example-app`, and the private app repository's copy.
- R5. Photos' tier-3 runner uses the verbose reporter, which lists every step's status and each skip's reason.
- R6. Photos' journey keeps its run state in core's default folder, so it shares the folder and the run lock with core's journeys. `photos/e2e-aws/README.md` names the folder and the copy command for a kept-up stack's old state.
- R7. Core's app cloud run holds the prefix's run lock from `prepare` to `finish`, under the suite's own process that `prepare --holder-pid` names. `finish` gives back only a lock that names its run's holder, and a crash between the two leaves a lock that the next run takes over (step-5 decision).
- R8. The apps test profile requires one device-flow run before a commit that changes `photos-mobile/maestro/`, and names the emulator's stop command.
- R9. `photos-mobile/maestro/README.md` stops the emulator with `adb shell sync && adb emu kill`, and `push-media.sh` ends with `adb shell sync`. Both files exist only on PR #78's branch, so the change lands there as its own commit, after one device-flow run.

## Scenario changes

None. The change touches test tooling only, and no scenario names the link script, the reporter, the run-state folder or the device-flow scripts.

## Plan

### Fix 1: the link script (problems 1, R1 to R4)

- Chosen: before relinking, the script compares each link's real target with the new checkout. When either link moves, it deletes `node_modules/.vitest-cache` in the app's folder and in every folder above it up to the git top level, because Vitest keeps the cache at the workspace root, which is the app's folder in starkeep-apps and the repository root in core's `example-app`. The script prints `Linking the e2e harness from <core>, commit <sha> (<branch>)` first.
- Alternative A: give the cache key the core checkout, through a `fsModuleCachePath` per checkout in `photos/e2e-aws/vitest.config.ts`. Rejected, because the fix would live in each app's config rather than in the script every app copies, and the cache folders would pile up.
- Alternative B: turn `fsModuleCache` off for the tier-3 config. Rejected, because the ticket names the cache deletion, and a tier-3 run spends its time on AWS, not on transforms, so the cache matters little either way; the deletion keeps the copied script the single fix.
- Playwright's tier-2 runner keeps no resolved import paths in its cache, so tier 2 already loads the new checkout. The test covers tier 2 so that stays true.

### Fix 2: the verbose reporter (problem 2, R5)

- `photos/e2e-aws/vitest.config.ts` sets `reporters: ["verbose"]`. The verbose reporter prints `↓ <step> [<reason>]` for a skipped step and `·` for a step that bail cancelled.

### Fix 3: run state and lock (problems 3 and 4, R6 and R7)

- `photos-journey.test.ts` calls `defineCloudJourney(photosApp)` without `runStateDir`. Core's journey then keeps the state in `~/.local/state/starkeep-e2e/<prefix>/` and takes `run.lock` there.
- A core draft PR stacked on #277 adds the lock to `e2e-aws/src/app-cloud-run.ts` and carries core's copy of the link script (R4). `prepare` and `finish` run as short-lived children of the suite, so `prepare --holder-pid` names the suite's process in the lock until `finish`.

### Fix 4: device flows (problems 5 and 6, R8 and R9)

- `skill-profiles/test-changes.md` gains a "Device flows" tier with the rule, and a "Known pitfalls" section with the emulator's stop command and the link script's cache deletion.
- The maestro edits land on #78's branch as one `STA-326:` commit after one device-flow run on `starkeep-a17` (coordinator decision of 2026-12-08).

## Test plan

- Tier 1: `pnpm check:links`, `pnpm typecheck`, `pnpm test`, with the new `photos/__tests__/link-core-harness.test.ts`.
- `pnpm check:scenarios`.
- `pnpm --filter photos-web typecheck:e2e` and a disabled `pnpm --filter photos-web test:aws` (no `STARKEEP_AWS_TESTS`), both against a detached core worktree at #277's head, to see the commit line and the verbose step list.
- No tier 3 in this step: Photos' tier 3 runs later for apps #78 on `sktest95`.
- One device-flow run on #78's branch for R9.
