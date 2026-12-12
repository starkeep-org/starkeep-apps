# STA-366 decisions

### sta-366 · step 2 · 2026-12-11 20:27 — Which new scenarios count as confirmed

- Question: Which new scenarios have an earlier scenario, an answered question or a done criterion behind them?
- Alternatives: mark each scenario confirmed that follows from a ticket's problem text; mark only those with such a source.
- Choice: the second. STA-366's done criteria cover PHOTOS-MOB-134, 136, 137, 141 and 142, and STA-368's cover PHOTOS-MOBSYNC-070. PHOTOS-SHARE-020 covers PHOTOS-SHARE-072 and 073, and PHOTOS-MOB-131 covers PHOTOS-MOB-144. Every other new scenario cites F110 to F113 or Q94.
- Cost to reverse: low, one intent line each.
- Tags: process

### sta-366 · step 3 · 2026-12-11 20:27 — How the link screen names a busy cloud

- Question: What does the link screen say when the cloud answers with an error or not at all?
- Alternatives: keep "Links need a connection."; add "The cloud isn't answering."
- Choice: the new sentence, because the old one sends a member on a working connection to look for a fault in the phone.
- Cost to reverse: low, one string.
- Tags: ui

### sta-366 · step 3 · 2026-12-11 20:27 — Which timers the removal's retries use

- Question: How does a failed removal try again after the member left Photos?
- Alternatives: React Native's timers, which stop in the background; the app's native timers; a new background service.
- Choice: the native timers that the app already ships. A service would need a new native module and a permanent notification.
- Cost to reverse: low, one option of the node.
- Tags: device

### sta-366 · step 4 · 2026-12-11 20:28 — Rebase onto main after #92

- Question: Where does the branch start now that #92 merged?
- Alternatives: stay on #92's old head; rebase onto main.
- Choice: main at b8f4b18, with `git rebase --onto origin/main 8554ef7`. The coordinator directed it, and the rebase changed no file, because both commits have the same tree.
- Cost to reverse: low.
- Tags: process

### sta-366 · step 4 · 2026-12-11 20:42 — Limits on link requests and on the grid's reload

- Question: How long may a link request take, how often does a busy cloud get asked again, and how much may a reload read?
- Alternatives: no limits, as before; the limits below.
- Choice: 20 seconds for one request on the phone, two retries of a read or a stop within about two seconds, and none for a new link; 3 seconds before "Delete album" asks its question; 10 pages for a reload, the limit the grid already had. A new link gets no retry, because a request that lost its answer may have made one.
- Cost to reverse: low, constants.
- Tags: device

### sta-366 · step 4 · 2026-12-11 20:42 — A failed change keeps the links on screen

- Question: What does the link screen show when a change fails and the links cannot be read again?
- Alternatives: clear the links, as a failed read on opening does; keep the links as last read.
- Choice: keep them, so a failed stop shows the address beside "Sharing may still be on.", and a photo's failure does not disturb an album's screen. A change that landed clears them when the next read fails, so no stopped link stays on screen.
- Cost to reverse: low, one argument in `use-links.ts`.
- Tags: ui

### sta-366 · step 5 · 2026-12-11 21:00 — What a late message claims about a lost answer

- Question: What does Photos tell a member who closed the link screen, when a new link or a changed one lost its answer?
- Alternatives: "The link wasn't created." and "The link didn't change."; the same sentences with "may not have".
- Choice: the second, because the cloud can have made the link before the answer got lost, and the first claims a link is absent that visitors can open. F113 still decides whether Photos says anything.
- Cost to reverse: low, two strings on the phone and two in web Photos.
- Tags: ui

### sta-366 · step 5 · 2026-12-11 21:00 — The grid's length after a read that passed waiting photos

- Question: How many photos does a reload restore when the first read found more than one page?
- Alternatives: the photos the member loaded by scrolling; the photos the grid shows.
- Choice: the photos the grid shows, up to the limit of 10 pages, because the member can look at any of them. The grid can then grow by a page when the number of waiting photos changes, and a reload never reads more than its limit.
- Cost to reverse: low, one expression in `use-library.ts`.
- Tags: device
