# STA-399 Apps fakes and device setup checks

- ID: STA-399
- Short name: Apps fakes and device setup checks
- Operator: amkoller
- Ticket: STA-399
- Size: normal
- Order: 3
- Step: 5 fixes committed. Review A found 5 problems and fixed each (`review-1.md`); the unit tier passed on eaea1c4; tier 2 is owed for fix 0da04fa
- Next: 5 tier-2 run of `data-plane-conformance.spec.ts` (`pnpm --filter photos-web test:e2e data-plane-conformance`), then 6 Second review
- Blocked by: —
- PR: #97 (draft)
- IDs: 380…389, F140…149, A140…149, apps Q127…131 (Q116…120 were taken on main; reassigned by the coordinator)
- Updated: 2026-12-15 23:58

## Request

The owner (2026-12-14): "implement the revised proposals in ~/projects/starkeep/starkeep-internal/plans/2026-12-14-friction-triage.md, section “Proposed changes”." Group by collision; check for already-satisfied criteria before changing code; no live changes or releases; do not publish private review contents; run the coordinator through merge-ready PRs.

This feature takes items H1, H2 and H3 of that section. The ticket STA-399 holds the items' text.
