# Photos tier-3 — the cloud journey, against the real app

Photos' run of the platform's cloud journey, plus the assertions that need
Photos to be true.

```bash
echo 'STARKEEP_AWS_E2E_REGION=us-west-2' >> ../.env.local   # once, from photos/
STARKEEP_AWS_TESTS=1 pnpm test:aws
```

Inert without `STARKEEP_AWS_TESTS=1`, like core's. An enabled run also needs
`STARKEEP_AWS_E2E_REGION`, the region of the test stack, and fails before any
AWS call without it. Choose a region that none of your live deployments use.
The suite reads `.env.local` at the root of this repository, so set the region
there once. Core's `e2e-aws/README.md` explains the choice.

Needs a `starkeep-core` checkout set up (`pnpm install` there), beside this
repository or named by `STARKEEP_CORE_DIR`, Playwright's Chromium
(`pnpm exec playwright install chromium`), and AWS credentials in the ambient
profile.

**Stop any Photos server of your own first.** The ladder step boots Photos out
of this checkout and drives it, and a second server sharing the same `dist/`,
the same worker bundles and the same sweep state races it. The suite claims the
build directory in `.e2e-photos.lock` and checks that claim before its first AWS
call, rather than failing fifteen minutes and one Pulumi stack later. The lock
records a pid and is probed with signal 0, so one left behind by a crash does
not block a run — but it only knows about servers this suite started, so a
`pnpm start` of your own is yours to stop.

## How the split works

The journey comes from `@starkeep/e2e-aws`, which `scripts/link-core-harness.mjs`
links from the starkeep-core checkout before the run — the same arrangement
`@starkeep/e2e` uses at tier 2.
`defineCloudJourney` registers the platform steps (bootstrap,
cloud-data-server, Drive, install, sync, labels, the data plane, the session
gate, the browser upload, CloudFront, uninstall), and this file supplies:

- a `JourneyApp` describing Photos — its label keys, `image_enriched`,
  `/api/resize`, and the control that proves sign-in landed;
- a `preflight` that refuses to start against a running dev server;
- `extraSteps`, the three assertions that are about Photos: the app derives its
  full rendition ladder locally, every rung reaches the cloud carrying its label
  *and* its dimensions, and the cloud grid paints a rung rather than the
  original.

Core runs the identical platform journey against its own Probe fixture, so those
platform properties hold in a deployment that has no Photos. What lives here is
what needs Photos.

## Why the ladder assertions are here

They import `applicableStillClasses`, `RENDITION_LABEL_REF` and
`renditionFileName` as ordinary modules. That is the point of the split: the
expectation moves with a respec because it *is* the app's own definition, and
core never has to know what a rung is called.

Core used to read these out of this checkout by absolute path. The suite had
already spent a run discovering that `photos/thumbnail` had become
`photos/rendition`, and reaching across a repository boundary was the workaround
for a test that lived in the wrong repository.

## Run state

The journey keeps its run state where core's journey does, in
`~/.local/state/starkeep-e2e/<prefix>/` (`STARKEEP_E2E_STATE_DIR` replaces the
root). The folder lies outside every checkout, so every worktree of either
repository that runs the prefix reads the one stack's state. It holds the run's
Cognito admin password and registry database. Core's `e2e-aws/README.md`,
section "Run state", describes the folder and its run lock: a second run on the
prefix refuses to start and names the run that holds it.

Until STA-326, the state lived in `photos/e2e-aws/.run/<prefix>/` of the
worktree that last ran the prefix. To keep a kept-up stack's admin password,
copy the two files that outlive a run, and leave the old folder alone. The
command copies nothing and names the file when the new folder already holds
either file, because a later run wrote newer state there:

```bash
PREFIX=sktest95
FROM="<worktree>/photos/e2e-aws/.run/$PREFIX"
TO=${STARKEEP_E2E_STATE_DIR:-$HOME/.local/state/starkeep-e2e}/$PREFIX
(
  for f in config.json admin.json; do
    if [ -e "$TO/$f" ]; then echo "Not copying: $TO/$f exists" >&2; exit 1; fi
  done
  mkdir -p "$TO" && cp -p "$FROM/config.json" "$FROM/admin.json" "$TO/"
)
```

A run without the copy still works: it re-seeds `config.json` from the stack
and sets a new admin password.

## Reading the log

The suite uses Vitest's verbose reporter, so the log lists every step with its
status: `✓` passed, `×` failed, `↓` skipped with its reason in brackets, and `·`
not run because the journey stopped at an earlier failure. The first line of
`pnpm test:aws` names the core checkout and commit the harness came from.
