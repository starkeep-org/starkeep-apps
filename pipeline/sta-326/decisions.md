# STA-326 decisions

### STA-326 · step 4 · 2026-12-08

- Question: Where do the maestro edits of STA-326 land, given that `photos-mobile/maestro/` exists only on PR #78's branch?
- Alternatives: a commit on #78's branch; a branch stacked on #78 with its own PR; a hand-over to #78's shipper.
- Choice: one `STA-326:` commit on #78's branch after one device-flow run, because the coordinator gave the branch to this step and one PR carries the flows and their tooling. The coordinator decided.
- Cost to reverse: low, one commit that touches two files.
- Tags: device, process

### STA-326 · step 4 · 2026-12-08

- Question: Which Vitest caches does the link script delete when the harness link moves?
- Alternatives: `node_modules/.vitest-cache` in the app's folder only; every such folder from the app's folder up to the repository's root; the folder Vitest would compute through its own workspace-root search.
- Choice: every folder from the app's folder up to the repository's root, because Vitest keeps the cache at the workspace root, which is the app's folder in starkeep-apps and core's root for `example-app`, and the script must stay one file that every app copies unchanged. Deleting a cache costs only one cold transform.
- Cost to reverse: low, one function in `scripts/link-core-harness.mjs` and its copies.
- Tags: e2e, environment

### STA-326 · step 4 · 2026-12-08

- Question: How long do the app cloud run's `prepare` and `finish` hold the prefix's run lock?
- Alternatives: each command holds the lock for its own work and releases it at its end; `prepare` takes the lock under the browser suite's pid and `finish` releases it.
- Choice: each command for its own work, because `prepare` and `finish` run as separate child processes under `pnpm exec tsx`, so no stable pid of the suite reaches them. The browser suite between the two only reads the stack and never resets the local node state, the hazard the lock guards against.
- Cost to reverse: low, the calls in `e2e-aws/src/app-cloud-run.ts`.
- Tags: e2e, environment
