# STA-326 state

- Step: 6 done (three reviews: ~/projects/starkeep/2026-12-08-sta-326-review-1.md to -3.md), fast track.
- Next: after core #277 merges, rebase core #279 onto main; then one Photos tier 3 on `sktest95` against #279's core (with apps #78's run or before it) and the coordinator's merge gate.
- Branch: `fix/sta-326-apps-test-tooling` on `main` at `1b8afd9`.
- Depends on: core PR #277 (`fix/sta-324-e2e-harness-handover`), which moves the run state and adds the run lock. This PR merges after #277.
- PR: starkeep-org/starkeep-apps#87 (draft).
- Companion changes: starkeep-org/starkeep-core#279 (draft, stacked on #277, branch `fix/sta-326-app-cloud-run-lock`) for the app cloud run's lock and core's copy of the link script; commit `b12b5fe` on apps PR #78's branch for the maestro README and `push-media.sh`, after a device-flow run on `starkeep-a17` (5 of 6 flows passed in the full run; albums failed when Maestro's device server died, then passed alone); a draft PR in the private app repository for its copy of the link script.
- Tests not yet run: Photos tier 3, which runs later for apps #78 on `sktest95`.
