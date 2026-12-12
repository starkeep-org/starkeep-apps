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

### sta-366 · step 5 · 2026-12-11 21:15 — How long the phone waits for a link change

- Question: When does the phone give up on a link change that gets no answer?
- Alternatives: 20 seconds, as for a read; longer than the 30 seconds that the cloud works on a request.
- Choice: 35 seconds for a change, and 20 for a read. A change that the cloud makes after Photos gave up leaves a link that no screen shows. A member on a stalled connection waits 15 seconds longer, and can close the screen meanwhile. This entry replaces the 20 seconds of the entry "Limits on link requests and on the grid's reload" for changes.
- Cost to reverse: low, one constant.
- Tags: device

### sta-366 · step 5 · 2026-12-11 21:15 — What "Delete album" says when the cloud refuses to list the links

- Question: What does Photos say when the cloud answers, refuses to list the links, and the album therefore stays?
- Alternatives: "The cloud isn't answering." for every answer; the cloud's own words.
- Choice: the cloud's own words, as the link screen shows them, because the fixed sentence is false for a refusal such as a removed account. A busy cloud sends no words, and Photos still says "The cloud isn't answering." F110 still decides whether the album stays.
- Cost to reverse: low, one expression on each platform.
- Tags: ui

### sta-366 · step 6 · 2026-12-11 21:25 — Review 3 covers every path of a late or lost link answer

- Question: Does the third review read only the fixes of reviewer B?
- Alternatives: reviewer B's commits alone; also every path of a link change that answers late, breaks off or never answers, on the phone and in web Photos.
- Choice: the second. The coordinator chose it, because reviews 1 and 2 each found a live link on such a path, and the second corrected a fix of the first.
- Cost to reverse: low.
- Tags: process

### sta-366 · step 6 · 2026-12-11 21:25 — How web Photos learns what a link change did

- Question: What does web Photos show after a link change?
- Alternatives: edit the page's own list when a change succeeds, and read the links again after a failure only; read the links again after every change.
- Choice: the second, as on the phone. The first needs a rule that decides between a running read and an edit of the list, and that rule dropped reads that held a link. The second costs one more request per change. When that request fails after a change that worked, the dialog says that Photos cannot reach the cloud, and "Try again" shows the link.
- Cost to reverse: low, one function in `use-albums.ts`.
- Tags: ui

### sta-366 · step 6 · 2026-12-11 21:25 — What the web dialog shows while it reads the links

- Question: What does the link dialog show between its opening and the cloud's answer?
- Alternatives: the form with "Create link"; "Loading…"; a known link, and "Loading…" without one.
- Choice: the third. The form would deny a link that the answer can still bring, and a known link is ready to copy at once.
- Cost to reverse: low, one condition.
- Tags: ui

### sta-366 · step 6 · 2026-12-11 21:43 — Which links Photos knows when it loses the cloud

- Question: Which links count for "Delete album" when the cloud cannot be reached?
- Alternatives: the links of the last read that succeeded; those and each link that Photos made since.
- Choice: the second, on the phone and in web Photos. The cloud confirmed such a link, so R7 keeps its album. The first deleted the album and left the link live when the read after "Create link" failed.
- Cost to reverse: low, one assignment on each platform.
- Tags: data

### sta-366 · step 6 · 2026-12-11 21:43 — Cloud Photos keeps its limit of 10 seconds

- Question: Does this PR raise the limit of cloud Photos' handler to 30 seconds (D3)?
- Alternatives: raise the manifest value; keep it until starkeep-core's install check has a limit of its own.
- Choice: the second. The install check fails an install above four fifths of the same value, so 30 seconds would let a start of 23 seconds pass. Section "D3: the limit of 10 seconds" of review-4.md names what D3 needs.
- Cost to reverse: low, one value.
- Tags: process

### sta-366 · step 6 · 2026-12-11 22:08 — No fifth review

- Question: Does another reviewer read the commits that the fourth review added?
- Alternatives: a fifth review of those commits; the coordinator's own reading of them.
- Choice: No fifth review. The commits 2808a19, b62fb5d and 50fa4d7 came from the fourth review. Each fix has a test that failed first, the unit tier passed on b62fb5d, CI passed on e10b4fb, and the coordinator read the three diffs on 2026-12-11 and found no defect. a9c068e changes one test file.
- Review exemption: 2808a19c8bf31dd9 — a fix of the fourth review with a test that failed first; the coordinator read the diff
- Review exemption: b62fb5de4135824789 — a fix of the fourth review with a test that failed first; the coordinator read the diff
- Review exemption: 50fa4d7578405b1104 — a fix of the fourth review with a test that failed first; the coordinator read the diff
- Review exemption: a9c068ee2c37eb0801 — one test file, whose first test gets a longer time limit
- Open findings: U1 (the phone shows no progress for four link actions) is STA-372. D3 (the time limit of cloud Photos) is STA-373. D2 (the platform stops and creates links by their album or photo) is a comment on STA-266.
- Cost to reverse: low, one more review.
- Tags: process

### sta-366 · step 7 · 2026-12-11 22:58 — The album defect of web Photos gets its own change

- Question: Does #93 fix STA-377, which the real-link run found?
- Alternatives: a fix in #93; a separate PR after #93.
- Choice: the second, as a recommendation to the coordinator. The defect is older than this branch, the links of a deleted album stop without the fix, and a fix needs its own test against a real database. #93 waits in draft for the coordinator's word, because PHOTOS-SHARE-072, PHOTOS-SHARE-073, PHOTOS-SHARE-077 and PHOTOS-SHARE-080 are new in #93 and hold only once STA-377 is fixed.
- Cost to reverse: low, one route in `photos/src/routes/albums.ts`.
- Tags: process

### sta-366 · step 8 · 2026-12-11 23:10 — The commits of the two shippers need no review

- Question: Do the commits after the fourth review need another review?
- Alternatives: a review of three commits that record runs; an exemption for each.
- Choice: the exemptions. The three commits change only `scenarios/` and `pipeline/`, and the scenario checker passes on c54373d. The coordinator confirmed in the code that STA-377 is older than this branch, and its fix gets its own PR.
- Cost to reverse: none.
- Tags: process
- Review exemption: 479db57429fe — records of a run and copies of questions, no code
- Review exemption: ee539ec460f3 — records of a run and a handoff note, no code
- Review exemption: c54373d5d6d7 — records of a run, defect lines and the owner's phone checks, no code

### sta-366 · step 8 · 2026-12-12 08:40 — When "Delete album" asks "Delete anyway?"

- Question: Which failures put the choice of F110 to the member, and in which words?
- Alternatives: only a cloud that gives no list of links; every case in which a link may outlive the album.
- Choice: the second, by the owner's reason that Photos must not block a member because of a possible side effect. Photos asks when the cloud gives no list, refuses to list the links, or fails to stop a link, and when a signed-out or offline device knows of a link that still opens. A signed-out or offline device that knows of no link deletes the album without the question, as before. The words are "Delete anyway?", "A public link to "Beach" may stay live.", "Keep album" and "Delete album", from one constant, `DELETE_ANYWAY` in `packages/photos-albums`. This entry replaces "What 'Delete album' says when the cloud refuses to list the links" and, for such a known link, the kept album of "Which links Photos knows when it loses the cloud".
- Limits: cloud Photos keeps its albums in the cloud, so a cloud too busy to delete the album itself still keeps the album, and Photos says so.
- Cost to reverse: low, one function on each platform.
- Tags: ui, data

### sta-366 · step 8 · 2026-12-12 08:40 — What a no and a yes do to the links

- Question: What does the member find after "Keep album", and what does Photos still try after "Delete album"?
- Alternatives: a no and a yes each have their own, below.
- Alternatives for a no: Photos tries every link before it asks; Photos asks at the first link it cannot stop.
- Choice: the second alternative for each.
- Choice for a no: the second. Nothing stops when the cloud gives no list. When Photos stopped some links before one failed, the stopped ones stay stopped, because the platform cannot give a link its old address back. The failed link and the ones after it stay as they were. A request that the cloud carried out and whose answer got lost also stays done.
- Alternatives for a yes: Photos tries the links and then deletes the album; Photos deletes the album first.
- Choice for a yes: the second, so no answer of the cloud can hold or stop the deletion. Photos then tries each link it knows, reads the links once more, and tries what it finds. One failure leaves the others untouched. Photos says nothing about the result, and gives up when the member closes the page or the app. Option 3 (STA-266) removes this gap.
- Cost to reverse: low.
- Tags: data

### sta-366 · step 8 · 2026-12-12 08:40 — Late answers, double presses and closed screens

- Question: How does Photos ask once and delete only after a yes?
- Alternatives: hold the deletion open until the member answers; end the first try with the question, and let the yes start a second one.
- Choice: the second, because a question that the system closes without an answer then blocks nothing. A second press while a try runs joins it and asks nothing more, and in web Photos also while the question is open (review 5). The question names the album and also shows after the member left the album, because the album would otherwise stay without a word. Only the button "Delete album" counts as a yes. In web Photos, Escape and a press beside the dialog mean no. Web Photos waits at most 20 seconds for an earlier link change, 20 for the list and 20 for the stops, because the local data server sets no limit of its own.
- Cost to reverse: low.
- Tags: ui

### sta-366 · step 8 · 2026-12-12 08:40 — Removals already leave the phone at once (F112)

- Question: Does the code hold option 1 of F112, which the owner's answer requires?
- Alternatives: send each removal with the next regular sync, which is option 2 of F112; change the code.
- Choice: Keep the code, because it holds option 1.
- Finding: yes. `createAlbumStore` calls `onMembers` when photos join or leave an album (`photos-mobile/src/photos/albums.ts`), and `deleteLibraryRecord` calls `onDelete` (`photos-mobile/src/photos/delete-record.ts`). Both call `sendChanges` of `photos-mobile/src/node.ts`, which `createChangeSender` in `photos-mobile/src/work/send-changes.ts` builds. It starts a sync without file downloads at once, without a check of the network's kind, and tries twice more after a failure.
- Tests: in `photos-mobile/__tests__/albums.test.ts`, "takes a removed photo out of the cloud's album without waiting for the next sync (PHOTOS-MOB-145)", "takes a deleted photo out of the cloud without waiting for the next sync (PHOTOS-MOB-146)", "sends a large removal with a few syncs, not one per photo" and "tries a removal again when the cloud is busy"; both tests of `photos-mobile/__tests__/send-changes.test.ts`. All passed in the unit run on de81404. No test covers mobile data by name.
- Cost to reverse: none.
- Tags: process
