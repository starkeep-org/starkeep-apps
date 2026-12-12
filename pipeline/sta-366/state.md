# STA-366 Photos on the phone: public links, removals and the shrinking grid

- ID: STA-366
- Short name: phone-public-links
- Operator: amkoller
- Ticket: STA-366, STA-367, STA-368
- Size: normal, as a fast track with one combined document for steps 1 to 3
- Order: before the next phone release
- Step: 6 done; reviewers A, B, C and D are done (review-1.md to review-4.md)
- Next: the coordinator files D2, D3 and U1 (D3 as review-4.md describes it); then the device and cloud checks in fast-track.md, section "For the shipper". No reviewer has read the logic of 2808a19, 50fa4d7 and b62fb5d, and no fifth review is planned
- Blocked by: nothing; #92 merged, and the branch starts on main at b8f4b18
- PR: starkeep-org/starkeep-apps#93, draft
- IDs: PHOTOS-SHARE-071…089, PHOTOS-MOB-134…149, PHOTOS-LIB-077…084, PHOTOS-MOBSYNC-070…079, F110…119, A110…119; repository questions apps Q116…120
- Updated: 2026-12-11 21:43

## Request

The coordinator filed three tickets from a read-only review of the phone's sharing code (merged as #78) and batches them. The ticket titles are the request:

- STA-366 (Urgent): Photos on the phone can leave a public link live after the member stops sharing or deletes the album.
- STA-367 (High): A photo removed from a shared album on the phone stays public until a later sync.
- STA-368 (High): The phone's photo grid shrinks to "No photos yet." while many new photos wait for their files.

Done when, from the tickets:

- A failed "Stop sharing" retries the stop, a deleted album has no live link while the phone can reach the cloud, and each case has a test.
- A scenario states how fast a removal reaches visitors, and a test shows that a removal reaches the cloud without waiting for the next full sync.
- The grid keeps every photo that has a file, however many new ones wait, and an album whose photos wait does not read as empty.
