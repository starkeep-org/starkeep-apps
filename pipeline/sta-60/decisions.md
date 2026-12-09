# STA-60 and STA-92 decisions (apps PR #78)

Earlier decisions of this PR live in the plan ~/projects/starkeep/plan-sta-60-no-fileless-blur-2026-12-02.md, section "Display-only design (F41, 2026-12-07)", and in the five reviews ~/projects/starkeep/2026-12-07-sta-60-review-1.md to -5.md.

### STA-60 · step 8 · 2026-12-09

- Question: Should a web tab that shows again ask about waiting photos at once, even when the retry timer's due time has not passed (review 5, item 4)?
- Alternatives: accept the round on every show, as the PHOTOS-SHARE-065 note promises ("asks again as soon as a hidden tab shows"); ask at once only when the due time passed while the tab was hidden, and otherwise re-arm the timer for the time left.
- Choice: accept. The cost is one batch per show while photos wait, bounded by how often the member switches tabs, and the scenario's promise stays simple. The coordinator decided.
- Cost to reverse: low, one branch in `setHidden` in `photos/src/lib/rendition-resolution-client.ts`.
- Tags: photos, web

### STA-60 · step 8 · 2026-12-09

- Question: Should an album card pick its cover only after asking about all of the album's members in one batch, instead of walking through members that lack a file one round at a time (review 5, item 5)?
- Alternatives: accept the cascade; have the card ask about all members in one batch before it picks a cover.
- Choice: accept. The batch is a list-level request, which F41 ruled out for the grid, and albums made on a phone on mobile data hold few photos at first. The coordinator decided.
- Cost to reverse: medium, a list-level request for `AlbumsView` and its cover choice.
- Tags: photos, web
