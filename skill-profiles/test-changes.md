# Test changes: project profile

This profile holds starkeep-apps' values for the `test-changes` skill.

## Tiers

- Tier 1: `pnpm check:links`, `pnpm typecheck` and `pnpm test`. Runs on every change, needs no approval, and leaves nothing to tear down. CI runs it on every PR.
- Integration: `pnpm test:integration`. Runs on every change to an app with integration tests, and needs no approval. CI runs it on every PR.
- Tier 2: `pnpm --filter photos-web test:e2e`, the local end-to-end suite. Runs on every change to Photos web code or its data flow, and needs no approval. CI does not run it.
- Tier 3: `STARKEEP_AWS_TESTS=1 STARKEEP_AWS_TEARDOWN=none pnpm --filter photos-web test:aws`, with `STARKEEP_AWS_E2E_REGION` set. Runs on every change to Photos' cloud behaviour, and needs no approval. The stack stays up after a green run and after a red run.
- Marks: run each tier through `pnpm scenario-marks <tier>`, so the run-log row holds the command that ran. The tool exits 0 after a passing run, 1 after a failing run, 2 when it stops before any test runs, as on a refused argument or a failed build or setup step, 3 after an inconclusive run, and 130 or 143 when SIGINT or SIGTERM stopped it; its last line states the verdict. `pnpm scenario-marks <tier> --markers-off` checks that each known failure still fails for its recorded reason, and changes no mark.
- Device flows: `pnpm --filter photos-mobile test:device`, the Maestro flows in `photos-mobile/maestro/`, on the Android emulator under the device lock, after the setup in `photos-mobile/maestro/README.md`, section "Running them". Runs on every change under `photos-mobile/maestro/`, and needs no approval. A change under `photos-mobile/maestro/` gets one device-flow run before its commit, because a broken flow script or library fails every flow and no other tier runs the flows.

## Environments

- The cloud test stacks are personal. Each developer deploys them into their own AWS account, and the operator's `<my environments>` lists the prefixes the operator may use. Starkeep has no shared test environment.
- The local tiers and the device flows are personal, because each run uses the developer's own machine, emulator and servers (section "Development environments").
- `STARKEEP_AWS_STACK_PREFIX` selects a cloud test stack. A stack whose prefix starts with `sktest` is a disposable test stack, and every other stack counts as live.
- Parallel runs use separate prefixes from `<my environments>`. A prefix holds at most 16 characters.
- A prefix is in use while an e2e-aws or Playwright cloud process names it.

## Live deployment

- The live deployment uses the prefix `starkeep`, with its IDs in `~/.starkeep/config.json`. Each developer has their own AWS account, which holds that developer's live deployment and test stacks. Tests run in a region no live deployment uses.

## Other values

- `<expected-failure marker>`: `it.fails`, over the correct assertion, with the defect's ticket in a comment.
- `<transient errors>`: 429 and 503, mostly from the account's Lambda concurrency cap of 10. A review checks that every new server-side platform call and page polling loop survives a throttle.

## Development environments

- Tier 1 and integration run in-process or in temporary folders. Any number of sessions may run them at once.
- Tier 2 runs on the core e2e harness, which boots its own platform stack on ephemeral ports in throwaway temporary folders. Any number of sessions may run it at once.
- Tier 3 deploys a stack under the run's prefix in the operator's own AWS account. The run's state lives in core's run-state folder `~/.local/state/starkeep-e2e/<prefix>/` (`STARKEEP_E2E_STATE_DIR` replaces the root), outside every checkout and shared with core's journeys, so any worktree of either repository can continue a kept-up stack. The journey holds the prefix with core's run lock `run.lock` in that folder, and a second run on the prefix refuses to start. Within one account, two sessions keep apart only through separate prefixes. Each operator lists their prefixes, the AWS profile and the region as `<my environments>` in `~/.claude/skill-profiles/development-process.md`, and every prefix starts with `sktest`.

## Known pitfalls

- `pnpm test:e2e` and `pnpm test:aws` link the core harness first, and their first line names the core checkout and commit. The script deletes Vitest's module cache when the cache's marker names another checkout or none, because the cache would otherwise keep the old checkout's harness (STA-315). A run that skips the script, such as a bare `vitest run -c e2e-aws/vitest.config.ts`, needs `node scripts/link-core-harness.mjs` from the workspace root first.
- The Android emulator loses files that `push-media.sh` pushed when it stops on a signal before its storage syncs: after a cold boot, the files are empty while the media store still lists their sizes. Stop the emulator with `adb shell sync && adb emu kill`.
