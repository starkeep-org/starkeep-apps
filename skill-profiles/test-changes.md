# Test changes: project profile

This profile holds starkeep-apps' values for the `test-changes` skill.

## Tiers

- Tier 1: `pnpm check:links`, `pnpm typecheck` and `pnpm test`. Runs on every change, needs no approval, and leaves nothing to tear down. CI runs it on every PR.
- Integration: `pnpm test:integration`. Runs on every change to an app with integration tests, and needs no approval. CI runs it on every PR.
- Tier 2: `pnpm --filter photos-web test:e2e`, the local end-to-end suite. Runs on every change to Photos web code or its data flow, and needs no approval. CI does not run it.
- Tier 3: `STARKEEP_AWS_TESTS=1 STARKEEP_AWS_TEARDOWN=none pnpm --filter photos-web test:aws`, with `STARKEEP_AWS_E2E_REGION` set. Runs on every change to Photos' cloud behaviour, and needs no approval. The stack stays up after a green run and after a red run.

## Environments

- `STARKEEP_AWS_STACK_PREFIX` selects a cloud test stack. A stack whose prefix starts with `sktest` is a disposable test stack, and every other stack counts as live.
- Parallel runs use separate prefixes, such as `sktest` and `sktest95`. A prefix holds at most 16 characters.
- A prefix is in use while an e2e-aws or Playwright cloud process names it.

## Live deployment

- The live deployment uses the prefix `starkeep`, with its IDs in `~/.starkeep/config.json`. Each developer has their own AWS account, which holds that developer's live deployment and test stacks. Tests run in a region no live deployment uses.

## Other values

- `<expected-failure marker>`: `it.fails`, over the correct assertion, with the defect's ticket in a comment.
- `<transient errors>`: 429 and 503, mostly from the account's Lambda concurrency cap of 10. A review checks that every new server-side platform call and page polling loop survives a throttle.

## Development environments

- Tier 1 and integration run in-process or in temporary folders. Any number of sessions may run them at once.
- Tier 2 runs on the core e2e harness, which boots its own platform stack on ephemeral ports in throwaway temporary folders. Any number of sessions may run it at once.
- Tier 3 deploys a stack under the run's prefix in the shared AWS account, with the run's state in the harness's run-state folder instead of `~/.starkeep`. Within one account, two sessions keep apart only through separate prefixes. Each operator lists their prefixes, the AWS profile and the region as `<my environments>` in `~/.claude/skill-profiles/development-process.md`, and every prefix starts with `sktest`.
