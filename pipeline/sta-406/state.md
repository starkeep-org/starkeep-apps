# STA-406 Album test meets its own broken-off answer (fast track)

- ID: STA-406
- Short name: Album test meets its own broken-off answer
- Operator: amkoller
- Ticket: STA-406
- Size: tiny (fast track)
- Order: 3
- Step: 3 done
- Next: 4 Implementation after apps #97 merges
- Blocked by: code waits for apps #97 (it changes the web Photos album tests and their fake plane)
- PR: —
- IDs: 400…409, F160…169, A160…169, apps Q132…136
- Updated: 2026-12-16 13:40

## Request

Defect ticket filed by the coordinator during the STA-399 work on 2026-12-16, scheduled as a fast track by section "Keeping capacity busy" of the coordinator skill.

## Ticket

STA-406, "Web Photos album test can pass without meeting its broken-off list answer" (verbatim): "In starkeep-apps web Photos, the album test "list that follows its creation broke off" sets the fake data plane's one-shot GET break. A stray background read from an earlier test can use up that break first, and the test then passes without its page ever meeting the broken-off answer. The test never fails falsely, but it can pass vacuously. STA-399's fourth review declined to fix it there, because the fake cannot tell which page sent a request (`pipeline/sta-399/review-4.md`, section "Declined", apps PR #97). Done when that test proves its own page met the break, for example by tying the break to the page that should meet it, or by asserting the break fired on that page's request." No comments.
