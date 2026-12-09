# Development process: project profile

This profile holds Starkeep's values for the `development-process` skill and the values that several skills share. The skills live in https://github.com/amkoller/skills, and section "Profiles" of `development-process` explains the scheme.

## Values

- `<main branch>`: main
- `<scenario folder>`: `scenarios/`. The folder's `README.md` names the defect home and the marks tool.
- `<working documents>`: `../starkeep-internal/plans/`, the checkout of `starkeep-org/starkeep-internal` beside the Starkeep repositories. The repository is private.
- `<ticket tracker>`: Linear team STA, IDs like STA-123. When Linear refuses a ticket because the workspace hit its free issue limit, file a GitHub issue in `starkeep-org/starkeep-apps` instead, with IDs like `#123`, and name the fallback in the report. The fallback holds until the issue limit gets a lasting fix.
- `<duplicate search>`: no; file a ticket directly
- `<prose style>`: complete sentences, active voice, no teaser phrases, few pronouns and relative clauses
- `<operator channel>`: flag the step to the owner in chat; the owner picks the channel
- `<worktree setup>`: `pnpm install --frozen-lockfile`; copy `.env.local` from the main worktree, because git ignores the file; install the Playwright browser for tier 2 with `pnpm --filter photos-web exec playwright install chromium`.

## Permission levels

### Never, unless the operator explicitly directs the action

- Modify the live stack. Test stacks are excluded.
- Release a package.

### The owner approves before the agent acts

### The agent decides and reports afterwards

### The agent decides and flags a grey area
