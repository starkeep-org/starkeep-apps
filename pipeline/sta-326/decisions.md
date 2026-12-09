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

### STA-326 · step 5 · 2026-12-08

- Question: How do worktrees that already hold a stale Vitest cache get rid of it (review 1, problem 5)?
- Alternatives: an operator step that deletes `node_modules/.vitest-cache` once in each worktree; a marker file in the cache that names the linked checkout, with the cache deleted when the marker is missing or names another checkout.
- Choice: the marker, because existing worktrees then clear themselves at their next e2e command with no operator step. The script writes the marker into `node_modules/.vitest-cache` of each folder from the app's folder up to the repository's root that holds `node_modules`, so the cache Vitest fills names its checkout. The coordinator decided. It replaces the earlier rule "delete when the link moves".
- Cost to reverse: low, one function in `scripts/link-core-harness.mjs` and its two copies.
- Tags: e2e, environment

### STA-326 · step 5 · 2026-12-08

- Question: Should `typecheck:e2e` without `STARKEEP_CORE_DIR` stop relinking the worktree's harness to the sibling `starkeep-core` (reviewer's friction note)?
- Alternatives: keep the default and print which checkout the script linked, why, and when the link moved; keep the link already in place when `STARKEEP_CORE_DIR` is unset.
- Choice: keep the default and print, because changing the default is more than a one-line fix: the script would need a rule for a link that points at a removed checkout. Each run now prints "which STARKEEP_CORE_DIR names", "the starkeep-core checkout that holds this app" or "the starkeep-core beside this repository, because STARKEEP_CORE_DIR is unset", and "The harness link moved from A to B". The coordinator decided.
- Cost to reverse: low, one function in `scripts/link-core-harness.mjs` and its two copies.
- Tags: e2e, environment

### STA-326 · step 5 · 2026-12-08

- Question: How long does the app cloud run hold the prefix's run lock (review 1, problem 4)?
- Alternatives: from `prepare` to `finish`, under the suite's own process that `prepare --holder-pid` names; each command only while it works, with the window documented.
- Choice: from `prepare` to `finish`, because a journey or a second app cloud run could otherwise redeploy or tear down the stack under the running browser suite. The example app's setup and finish reporter both run in Playwright's runner process, so its pid stays live for the whole suite. This reverses the step-4 decision "How long do the app cloud run's `prepare` and `finish` hold the prefix's run lock?" above, whose reason was wrong. starkeep-core's `pipeline/sta-326/decisions.md` on starkeep-org/starkeep-core#279 holds the full entry. No starkeep-apps code drives the app cloud run, so starkeep-apps passes nothing. The coordinator decided.
- Cost to reverse: low, one option and the lock calls in core's `e2e-aws/src/app-cloud-run.ts`.
- Tags: e2e, environment

### STA-326 · step 6 · 2026-12-08 — leave review 3's two remaining races

Decided by the coordinator. Review 3's problem 3 (a disabled cloud run started in the same folder as an enabled one replaces its run file without the lock) and problem 4 (two link runs that start together on a stale cache can make one fail at the rename) stay as they are: each needs two runs started by hand in one folder at the same moment, and each fails loudly rather than silently. Alternatives: take the lock for a disabled run; retry the rename. Cost to reverse: a small change each.

### STA-326 · step 7 · 2026-12-08 — tier 3 for this set

Decided by the coordinator. The set moves Photos' run state and holds the prefix lock through an app cloud run, so one Photos tier 3 on `sktest95` against core #279's harness runs before the merge gate. Alternatives: rely on the unit tests. Cost to reverse: one run.

### STA-326 · step 7 · 2026-12-09 — skip the run-state copy on `sktest95`

Decided by the shipper. The brief asked for the copy command in `photos/e2e-aws/README.md`, section "Run state", before the Photos run. Core's journey had already written newer `config.json` and `admin.json` files for `sktest95` into `~/.local/state/starkeep-e2e/sktest95/` (admin password set 2026-12-08 17:40, after the old Photos copy's 17:07), so the copy would have replaced the stack's current admin password with an older one. The run went ahead on the shared folder as it stood. Alternatives: copy as the README says; copy only the files the shared folder lacks. Cost to reverse: one copy command. The README's command overwrites without a check; review whether it should say to copy only into a folder that lacks the files.

### STA-326 · step 7 · 2026-12-09 — rerun Photos' tier 3 with #78's route-sweep fix applied

Decided by the shipper. The first Photos run on `sktest95` failed at "every app-facing data route answers through the cloud-served photos proxy" with `true !== false` on `mayPublish`, because Photos' journey on main does not tell core's route sweep that the manifest asks to publish public links. Commit `e351bbf` on starkeep-org/starkeep-apps#78 fixes that line, so the failure does not come from this set. A second run applied `e351bbf`'s four-line change to the worktree without a commit, to reach more of the journey against #279's core. That run passed the route sweep and failed at "the cloud grid paints a synced rendition, not the original", the known STA-317 failure that commit `559f4d1` on #78 addresses. The shipper reverted the change and stopped there, because the set's own checks (the link script's output, the cache deletion, the run lock and the shared run-state folder) had passed in both runs. Alternatives: stop at the first run; apply #78's STA-317 commit too and run a third time. Cost to reverse: one more run with #78's journey fixes.
