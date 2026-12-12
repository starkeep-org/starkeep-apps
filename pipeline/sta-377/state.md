# STA-377 Web Photos: rename, cover and deletion of an album

- ID: STA-377
- Short name: album-changes
- Operator: amkoller
- Ticket: STA-377
- Size: tiny, as a fast track with one combined document for steps 1 to 3
- Order: next; #93 merged on 2026-12-12
- Step: 7: the branch moved onto main at c8d3772, which holds the final #93 (`decisions.md`, "The branch moves onto the final version of #93, and then onto main"). Review D read the move (`review-4.md`). Unit, integration and tier 2 ran on 770b337, the last commit with code; tier 2 failed only the uninstall test of STA-362. The cloud run and the browser checks ran on 9d91b2f, before the move
- Next: the merge gate. The coordinator rules on question D4 of `review-4.md`, and decides whether tier 3 runs again and whether `sktest`, which still stood on 2026-12-12 at 01:37, comes down
- Blocked by: nothing; #93 merged
- PR: #94, a draft on main
- IDs: PHOTOS-SHARE-090…099, F120…129; repository questions apps Q121…125
- Updated: 2026-12-12 09:25

## Request

The coordinator filed STA-377 (Urgent) from the cloud run of STA-366 (`pipeline/sta-366/fast-track.md`, section "Step 7 results", problem 1):

> Web Photos cannot delete or rename an album, or set its cover (STA-377). The database refuses the change, because `photos/src/routes/albums.ts` sends only the changed columns. A refused deletion has already stopped the links and taken every photo out of the album. The album routes have had this code since 2026-11-05, and this branch does not change them. Photos on the phone writes the whole row and is not affected.

The brief's goals: the three changes work in the cloud and on a computer; a failed deletion leaves the album with its photos, and a second press finishes it; two devices do not undo each other's change without need; every other partial write is fixed or cleared; the member never reads the database's raw answer; a test runs the changes against a real database, and the stand-in refuses what the database refuses.
