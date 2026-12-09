# STA-326 state

- Step: 4 (implementation), fast track.
- Branch: `fix/sta-326-apps-test-tooling` on `main` at `1b8afd9`.
- Depends on: core PR #277 (`fix/sta-324-e2e-harness-handover`), which moves the run state and adds the run lock. This PR merges after #277.
- Companion changes: a core draft PR stacked on #277 for the app cloud run's lock and core's copy of the link script; one commit on apps PR #78's branch for the maestro README and `push-media.sh`; one branch in the private app repository for its copy of the link script.
- Tests not yet run: Photos tier 3, which runs later for apps #78 on `sktest95`.
