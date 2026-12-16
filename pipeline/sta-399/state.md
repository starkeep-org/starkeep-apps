# STA-399 Apps fakes and device setup checks

- ID: STA-399
- Short name: Apps fakes and device setup checks
- Operator: amkoller
- Ticket: STA-399
- Size: normal
- Order: 3
- Step: 7 done. On e81f0dd the unit tier passed (2631/0/5) and wrote PHOTOS-MOB-138's mark, integration passed (74/0/15), and tier 2 against core main 9388948f passed 29 with the 7 conformance cases, failed only the known uninstall test (STA-401) and skipped its 2 serial followers; a first tier-2 run with two workers was inconclusive. The device script's round trip passed on `starkeep-a17`
- Next: 8 Ready to merge
- Blocked by: —
- PR: #97 (draft)
- IDs: 380…389, F140…149, A140…149, apps Q127…131 (Q116…120 were taken on main; reassigned by the coordinator)
- Updated: 2026-12-16 01:55

## Request

The owner (2026-12-14): "implement the revised proposals in ~/projects/starkeep/starkeep-internal/plans/2026-12-14-friction-triage.md, section “Proposed changes”." Group by collision; check for already-satisfied criteria before changing code; no live changes or releases; do not publish private review contents; run the coordinator through merge-ready PRs.

This feature takes items H1, H2 and H3 of that section. The ticket STA-399 holds the items' text.
