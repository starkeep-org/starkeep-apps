# STA-399 Apps fakes and device setup checks

- ID: STA-399
- Short name: Apps fakes and device setup checks
- Operator: amkoller
- Ticket: STA-399
- Size: normal
- Order: 3
- Step: 6 done. Review C found no problem in Review B's commits (`review-3.md`); the unit tier passed on 1e664bc (2631/0/5). Outside its scope, the skill checker's `--diff` reports PHOTOS-MOB-138's kept mark (section "Outside this review's scope")
- Next: 7 Test tiers and PR; first reset PHOTOS-MOB-138's mark to "not run yet" and let the unit run write it
- Blocked by: —
- PR: #97 (draft)
- IDs: 380…389, F140…149, A140…149, apps Q127…131 (Q116…120 were taken on main; reassigned by the coordinator)
- Updated: 2026-12-16 00:41

## Request

The owner (2026-12-14): "implement the revised proposals in ~/projects/starkeep/starkeep-internal/plans/2026-12-14-friction-triage.md, section “Proposed changes”." Group by collision; check for already-satisfied criteria before changing code; no live changes or releases; do not publish private review contents; run the coordinator through merge-ready PRs.

This feature takes items H1, H2 and H3 of that section. The ticket STA-399 holds the items' text.
