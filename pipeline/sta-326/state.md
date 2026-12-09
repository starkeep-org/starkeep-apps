# STA-326 state

- Step: 7 done (shipper), fast track. Three reviews: ~/projects/starkeep/2026-12-08-sta-326-review-1.md to -3.md.
- Next: the coordinator's merge gate. Core #277 has merged, and core #279 sits on main; this PR merges after #279.
- Branch: `fix/sta-326-apps-test-tooling` on `main` at `1b8afd9`.
- PR: starkeep-org/starkeep-apps#87 (draft).
- Companion changes: starkeep-org/starkeep-core#279 (draft, on main) for the app cloud run's lock and core's copy of the link script; commit `b12b5fe` on apps PR #78's branch for the maestro README and `push-media.sh`, after a device-flow run on `starkeep-a17` (5 of 6 flows passed in the full run; albums failed when Maestro's device server died, then passed alone); a draft PR in the private app repository for its copy of the link script.

## Test runs

- Run 1, 2026-12-09: `STARKEEP_CORE_DIR=~/projects/starkeep/starkeep-core-fix-326 STARKEEP_AWS_TESTS=1 STARKEEP_AWS_TEARDOWN=none STARKEEP_AWS_STACK_PREFIX=sktest95 STARKEEP_AWS_E2E_REGION=us-west-2 pnpm --filter photos-web test:aws` at apps `97d627d`, core `af860946`. Red: 34 passed, 1 failed, 1 skipped, 18 not run. The route sweep failed on `mayPublish` (`true !== false`), which commit `e351bbf` on #78 fixes.
- Run 2, 2026-12-09: the same command with `e351bbf`'s change applied without a commit. Red: 38 passed, 1 failed, 1 skipped, 14 not run. "the cloud grid paints a synced rendition, not the original" failed with STA-317, which commit `559f4d1` on #78 addresses.
- Both runs printed the core checkout and commit. Before run 1, the shipper set the cache marker to name `~/projects/starkeep/starkeep-core`; run 1 deleted that cache, and run 2 kept the cache it filled. Both took `run.lock` in `~/.local/state/starkeep-e2e/sktest95/` under their own pid and released it, and neither wrote `photos/e2e-aws/.run/`. The log listed every step with its status.
- Logs: ~/projects/starkeep/coord/evidence-ship-326/photos-tier3-sktest95-run1.log and ~/projects/starkeep/coord/evidence-ship-326/photos-tier3-sktest95-run2.log.
