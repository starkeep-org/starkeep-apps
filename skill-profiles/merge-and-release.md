# Merge and release: project profile

This profile holds Starkeep's values for the `merge-and-release` skill.

## Values

- `<branch format>`: `<type>/sta-nnn-slug`, with the type `fix`, `feat`, `chore`, `docs`, `test` or `refactor`. Work under a GitHub fallback ticket uses `<type>/gh-nnn-slug`.
- `<commit format>`: every subject starts with `STA-nnn: `, or with `#nnn: ` under a GitHub fallback ticket.
- `<merge method>`: rebase only, so every commit lands on main and must stand alone. The owner merges.
- `<CI workflows>`: `CI` (`.github/workflows/ci.yml`), every job green on the PR's head commit.
- `<hosted CI trigger>`: a draft is free; `gh pr ready` starts the run. The `CI` workflow skips every job while a PR is a draft and runs on the `ready_for_review` event and on each later push. Source: the owner's answer to Q2 of the process triage of 2026-12-16 (amkoller/skills#126, #127).
- `<upgrade policy>`: none yet. Other people run Starkeep, so a change that breaks existing deployments names its upgrade path in the plan, and the owner approves it.
- `<live deployment check>`: before a cloud install or update of an app, run `starkeep cloud status`, which shows the commit the cloud runs for each app against the app's folder. `starkeep apps install --cloud` refuses a folder that lacks commits the cloud already runs. Never pass `--force` before naming the commits the deploy would drop, and never deploy a folder with uncommitted changes as a release.
- `<release process>`: the apps consume released core packages; core releases by its own profile. An agent never releases.
- `<package sources>`: committed app code uses published core, and `pnpm check:links` forbids committed links, except in the private e2e harnesses. During development, a temporary `pnpm.overrides` link, never committed, lets a developer try an app against unreleased core. The e2e harnesses build from the core checkout, so tier-2 and tier-3 runs test platform-side core changes with no release and no link. Only changes to `@starkeep/app-client` and `@starkeep/admin-manifest` need a release or a temporary link.
