# STA-366 Photos on the phone: public links, removals and the shrinking grid

- ID: STA-366
- Short name: phone-public-links
- Operator: amkoller
- Ticket: STA-366, STA-367, STA-368
- Size: normal, as a fast track with one combined document for steps 1 to 3
- Order: before the next phone release
- Step: 6 in progress; reviewers A, B and C are done (review-1.md, review-2.md, review-3.md)
- Next: the coordinator decides whether the link logic that review 3 changed (fe729a7..2cc2860) gets one more reader, and takes D2 and D3 of review-3.md; then the device and cloud checks in fast-track.md, section "For the shipper"
- Blocked by: nothing; #92 merged, and the branch starts on main at b8f4b18
- PR: starkeep-org/starkeep-apps#93, draft
- IDs: PHOTOS-SHARE-071…089, PHOTOS-MOB-134…149, PHOTOS-LIB-077…084, PHOTOS-MOBSYNC-070…079, F110…119, A110…119; repository questions apps Q116…120
- Updated: 2026-12-11 21:29

## Request

The coordinator filed three tickets from a read-only review of the phone's sharing code (merged as #78) and batches them. The ticket titles are the request:

- STA-366 (Urgent): Photos on the phone can leave a public link live after the member stops sharing or deletes the album.
- STA-367 (High): A photo removed from a shared album on the phone stays public until a later sync.
- STA-368 (High): The phone's photo grid shrinks to "No photos yet." while many new photos wait for their files.

Done when, from the tickets:

- A failed "Stop sharing" retries the stop, a deleted album has no live link while the phone can reach the cloud, and each case has a test.
- A scenario states how fast a removal reaches visitors, and a test shows that a removal reaches the cloud without waiting for the next full sync.
- The grid keeps every photo that has a file, however many new ones wait, and an album whose photos wait does not read as empty.
