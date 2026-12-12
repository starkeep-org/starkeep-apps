# STA-377 Web Photos: rename, cover and deletion of an album

- ID: STA-377
- Short name: album-changes
- Operator: amkoller
- Ticket: STA-377
- Size: tiny, as a fast track with one combined document for steps 1 to 3
- Order: right after #93
- Step: 5 done: review A read 56656ee and fixed two findings, bfd0a8a and f290ec0 (`review-1.md`)
- Next: the coordinator decides on design finding D1 (`review-1.md`, section "For the user"), then tier 2 again and the cloud run of step 7 (`fast-track.md`, section "For the cloud run of step 7")
- Blocked by: #93, which this branch starts on
- PR: #94, a draft on top of #93
- IDs: PHOTOS-SHARE-090…099, F120…129; repository questions apps Q121…125
- Updated: 2026-12-11 23:57

## Request

The coordinator filed STA-377 (Urgent) from the cloud run of STA-366 (`pipeline/sta-366/fast-track.md`, section "Step 7 results", problem 1):

> Web Photos cannot delete or rename an album, or set its cover (STA-377). The database refuses the change, because `photos/src/routes/albums.ts` sends only the changed columns. A refused deletion has already stopped the links and taken every photo out of the album. The album routes have had this code since 2026-11-05, and this branch does not change them. Photos on the phone writes the whole row and is not affected.

The brief's goals: the three changes work in the cloud and on a computer; a failed deletion leaves the album with its photos, and a second press finishes it; two devices do not undo each other's change without need; every other partial write is fixed or cleared; the member never reads the database's raw answer; a test runs the changes against a real database, and the stand-in refuses what the database refuses.
