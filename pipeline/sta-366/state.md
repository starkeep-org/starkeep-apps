# STA-366 Photos on the phone: public links, removals and the shrinking grid

- ID: STA-366
- Short name: phone-public-links
- Operator: amkoller
- Ticket: STA-366, STA-367, STA-368
- Size: normal, as a fast track with one combined document for steps 1 to 3
- Order: before the next phone release
- Step: 8: the owner answered F110 to F113 on 2026-12-12. de81404 builds option 2 of F110, and review 5 read it and fixed one defect in 8e17a78. Unit, integration and tier 2 ran on 8e17a78, the last commit with code; tier 2 fails one test, STA-362
- Next: the coordinator's merge check, then #93 leaves draft. #94 (STA-377) and #95 rebase onto the new head. Tier 3 and the device flows have not run on 8e17a78
- Blocked by: nothing; #92 merged, and the branch starts on main at b8f4b18
- PR: starkeep-org/starkeep-apps#93, draft
- IDs: PHOTOS-SHARE-071…089, PHOTOS-MOB-134…149, PHOTOS-LIB-077…084, PHOTOS-MOBSYNC-070…079, F110…119, A110…119; repository questions apps Q116…120
- Updated: 2026-12-12 08:55

## Request

The coordinator filed three tickets from a read-only review of the phone's sharing code (merged as #78) and batches them. The ticket titles are the request:

- STA-366 (Urgent): Photos on the phone can leave a public link live after the member stops sharing or deletes the album.
- STA-367 (High): A photo removed from a shared album on the phone stays public until a later sync.
- STA-368 (High): The phone's photo grid shrinks to "No photos yet." while many new photos wait for their files.

Done when, from the tickets:

- A failed "Stop sharing" retries the stop, a deleted album has no live link while the phone can reach the cloud, and each case has a test.
- A scenario states how fast a removal reaches visitors, and a test shows that a removal reaches the cloud without waiting for the next full sync.
- The grid keeps every photo that has a file, however many new ones wait, and an album whose photos wait does not read as empty.
