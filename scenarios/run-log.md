# Run log

One line per test run, newest last. A run that changed no mark still gets a line. `pnpm scenario-marks` appends the lines. The result column counts passed, failed and skipped tests.

| Date | Commit | Tier | Command | Conclusive | Result |
| --- | --- | --- | --- | --- | --- |
| 2026-12-11 | df32e8b | unit | `pnpm --filter photos-web exec vitest run --project unit --maxWorkers=2; pnpm --filter @starkeep/photos-mobile exec vitest run --maxWorkers=2; pnpm --filter @starkeep/photos-mobile exec jest --maxWorkers=2; pnpm --filter @starkeep/photos-albums exec vitest run --maxWorkers=2; pnpm --filter @starkeep/photos-info exec vitest run --maxWorkers=2; pnpm --filter @starkeep/photos-ladder exec vitest run --maxWorkers=2` | yes | 2306/0/5 |
| 2026-12-11 | df32e8b | integration | `pnpm --filter photos-web exec vitest run --project integration --maxWorkers=2` | yes | 74/0/15 |
| 2026-12-11 | df32e8b | android | `cd photos-mobile/android && ./gradlew :starkeep-media-trigger:testDebugUnitTest :starkeep-media-hash:testDebugUnitTest :starkeep-share:testDebugUnitTest --continue` | yes | 41/0/0 |
| 2026-12-11 | d97b16d | e2e | `pnpm --filter photos-web exec node ../scripts/link-core-harness.mjs; pnpm --filter photos-web exec playwright test -c e2e/playwright.config.ts` | yes | 21/1/2 |
| 2026-12-11 | 5d64659 | aws | `STARKEEP_AWS_TESTS=1 STARKEEP_AWS_STACK_PREFIX=sktest STARKEEP_AWS_E2E_REGION=us-west-2 STARKEEP_AWS_TEARDOWN=all pnpm --filter photos-web exec node ../scripts/link-core-harness.mjs; pnpm --filter photos-web exec vitest run -c e2e-aws/vitest.config.ts` | yes | 63/0/1 |
| 2026-12-11 | 0fa3b28 | unit | `pnpm --filter photos-web exec vitest run --project unit --maxWorkers=2; pnpm --filter @starkeep/photos-mobile exec vitest run --maxWorkers=2; pnpm --filter @starkeep/photos-mobile exec jest --maxWorkers=2; pnpm --filter @starkeep/photos-albums exec vitest run --maxWorkers=2; pnpm --filter @starkeep/photos-info exec vitest run --maxWorkers=2; pnpm --filter @starkeep/photos-ladder exec vitest run --maxWorkers=2` | yes | 2356/0/5 |
| 2026-12-11 | fb7796a | unit | `pnpm --filter photos-web exec vitest run --project unit; pnpm --filter @starkeep/photos-mobile exec vitest run; pnpm --filter @starkeep/photos-mobile exec jest; pnpm --filter @starkeep/photos-albums exec vitest run; pnpm --filter @starkeep/photos-info exec vitest run; pnpm --filter @starkeep/photos-ladder exec vitest run` | yes | 2369/0/5 |
