# STA-377 decisions

### sta-377 · step 3 · 2026-12-11 23:20 — The order of a deletion

- Question: In which order does "Delete album" write, so that a failure leaves the album with its photos?
- Alternatives: take the photos out, then mark the album deleted; mark the album deleted, then take the photos out; the same, and put the album back when the photos cannot leave it.
- Choice: the second, after the links stopped. An error at any step keeps the album on the page, and a second press finishes. Putting the album back is one more write that can fail.
- Cost to reverse: low, two calls in one route.
- Tags: data

### sta-377 · step 3 · 2026-12-11 23:20 — The phone keeps its order

- Question: Does Photos on the phone change its order too?
- Alternatives: the order of web Photos; photos first, as today.
- Choice: as today. Both writes go to the phone's own database, one right after the other, so only a stop of the app between them can part them. An emptied album then stays in sight, and the member can delete it again. With the other order the album would be gone, and its labels would stay with no button left to remove them.
- Cost to reverse: low, one function.
- Tags: data, device

### sta-377 · step 3 · 2026-12-11 23:25 — The stand-in runs on a real database

- Question: How do the unit tests refuse what the database refuses?
- Alternatives: add the rule about missing columns to the hand-written stand-in; run core's published code over SQLite in memory.
- Choice: the second, because a hand-written rule can drift from the database again. It adds four development dependencies that the repository already locks for the phone. Postgres itself runs only in tier 3.
- Cost to reverse: low, one test helper.
- Tags: process

### sta-377 · step 3 · 2026-12-11 23:30 — Words for a failed change

- Question: What does Photos say when an album change fails?
- Alternatives: one sentence for every change; one sentence per change, such as "The album couldn't be renamed."; the same with "Try again."
- Choice: one sentence per change, because the member may have pressed several buttons. The button stays in place, so "Try again." adds nothing. The words for an addition or a removal wait for questions Q76 and Q77, and say "The album couldn't be changed." until then.
- Cost to reverse: low, one string each.
- Tags: ui

### sta-377 · step 3 · 2026-12-11 23:30 — A busy cloud gets two repeats

- Question: Does an album change fail at the first answer of a busy cloud?
- Alternatives: fail at once; ask again after 0.3 and 0.9 seconds, as the page does for the links.
- Choice: ask again, because the account runs 10 functions at once and one page load uses more. A change that fails in the end answers about a second later than before.
- Cost to reverse: low, one function.
- Tags: data

### sta-377 · step 3 · 2026-12-11 23:35 — No repair of emptied albums

- Question: Does this branch restore the photos of albums that a failed deletion emptied?
- Alternatives: a repair in Photos; a script; the method in `fast-track.md` only.
- Choice: the method only. The member had confirmed each of those deletions, and "Delete album" now finishes them.
- Cost to reverse: low. The removed labels stay in the database, so a later repair still finds them.
- Tags: data

### sta-377 · step 5 · 2026-12-12 00:03 — Design finding D1 is fixed in this PR

- Question: Does this PR finish a deletion that stopped after the album's row, or does a ticket carry the work (`review-1.md`, design finding D1)?
- Alternatives: a ticket after the merge; the reviewer's cleanup on load alone, which leaves the album on the page and open to a new link until the reload; both halves here.
- Choice: both halves here, by the coordinator. A member can otherwise make a public link to an album whose row already says deleted, and after a reload nobody can stop that link.
- Cost to reverse: low, one hook, one field of an answer and the order of three calls.
- Tags: data, process

### sta-377 · step 5 · 2026-12-12 00:03 — The row alone decides a deletion

- Question: How does the page drop an album as soon as its row says deleted?
- Alternatives: keep the list of photos before the row and ignore only a failure of the labels; write the row first and treat the list and the labels as work that may wait; send the labels in a second request from the page.
- Choice: the row first. One write then decides the answer, and the time between the stop of the links and the row no longer includes reading the album's photos. This replaces the part of "The order of a deletion" that kept the album after a failure at the labels. The page also reads the albums again after a failed request, because the row can be written and the answer lost. A "Create link" pressed during the deletion makes no link: a test showed that it made one to the deleted album before.
- Cost to reverse: low, one route and one function of the page.
- Tags: data

### sta-377 · step 5 · 2026-12-12 00:03 — The next load removes the labels with "Remove from album"'s route

- Question: Which request takes away the labels that a deletion left?
- Alternatives: the page's own `remove`, as the review proposed; the server, while it answers the list of albums; the route for members, with the photos that the page holds.
- Choice: (reversed by "No cleanup on load" below) the route for members. `remove` would read the links and write the row again, which syncs to every device. The server would need one query for each album ever deleted, on every load. The page has the labels already, so it sends nothing when none are left. The route repeats a request that a busy cloud turns away, so one attempt of the page can be three requests to the data server.
- Cost to reverse: low, one hook.
- Tags: data

### sta-377 · step 5 · 2026-12-12 00:03 — A link made during the deletion

- Question: What covers a link that another tab or device makes between the stop of the links and the album's deleted row?
- Alternatives: STA-266 covers it; an existing scenario covers it; nothing covers it.
- Choice: nothing covers it fully, and this PR builds no fix, as the coordinator asked. STA-266 and PHOTOS-SHARE-021 describe the same result, a live link to a deleted album, but only for a cloud that Photos cannot reach. PHOTOS-SHARE-072 covers a link made before the check, and PHOTOS-SHARE-077 one made in the same tab. A tab that still shows an album deleted elsewhere can make the same link later. A fix for STA-266 that stops the links of deleted albums when Photos loads would cover every case, so the recommendation is to add the window to that ticket.
- Corrected 2026-12-12 00:32: such a link shows an empty page only when the deletion took every photo out. When labels stayed, the link shows the photos that kept them, and nobody can stop it in Photos. The cloud lists a shared album by its label alone and never reads the album's row (`loadMembership` in starkeep-core's `public-shares.ts` of the cloud data server, read in the code, not run). The case needs two rare events together: the cloud refuses the label request three times after it took the row, and another device shares the album during the deletion or from a page that still shows it. Review 1 of STA-366 accepted the window because the deletion removes the labels, and that reason does not hold here.
- Cost to reverse: low, nothing is built.
- Tags: data

### sta-377 · step 6 · 2026-12-12 00:30 — The cleanup on load asks again, one album at a time

- Question: How does the cleanup on load avoid an album that came back, and a busy cloud?
- Alternatives: one request per album at once, by the list of deleted albums that the page loaded with; one new read for all albums; a new read before each album, one after another.
- Choice: (reversed by "No cleanup on load" below) the last, and the first failure ends the attempt. A test showed the first one emptying an album that another device had brought back while the page waited for its photos. Each request holds two of the account's 10 functions. Section "For the user" of `review-2.md` describes the gap that is left (D2).
- Cost to reverse: low, one hook.
- Tags: data

### sta-377 · step 6 · 2026-12-12 00:30 — The selection bar outlives its selection

- Question: Where does a failed change say so when the member took the last photo out of the selection meanwhile?
- Alternatives: keep the bar until the member clears the message; lock the selection during a change.
- Choice: keep the bar, with "0 selected" and only "Clear" to press. A lock does not cover a photo that another device deletes meanwhile.
- Cost to reverse: low, one component.
- Tags: ui

### sta-377 · step 6 · 2026-12-12 00:32 — No cleanup on load

- Question: Does Photos take the labels that a deletion left off the photos when it loads (`review-2.md`, design finding D2)?
- Alternatives: compare the stamps of the label and the deletion in a route, which the review recommended; keep the cleanup and accept the gap; no cleanup in this PR.
- Choice: no cleanup, by the coordinator, which reverses that part of its ruling on D1. The cleanup frees one of 32 places on a photo after a rare failure, and it can take photos out of an album that the member still has, on every device. The harm outweighs the gain. The rest of D1's fix stays: the row alone decides a deletion, and the page that deletes an album makes no link to it. STA-379 carries a safe cleanup.
- Cost to reverse: low. The labels stay in the database, so a later cleanup still finds them.
- Tags: data, process

### sta-377 · step 6 · 2026-12-12 00:32 — The browser's own words when it is offline

- Question: Does this PR replace "Failed to fetch", which the browser says when it has no connection (`review-2.md`, question D3)?
- Alternatives: one sentence here for every album call; leave it to STA-262, STA-264 and STA-265.
- Choice: leave it, by the coordinator. The behaviour is older than this branch, and those tickets wait for the words of questions Q75 to Q77.
- Cost to reverse: low, one string.
- Tags: ui

### sta-377 · step 7 · 2026-12-12 01:37 — The test stack stays up

- Question: Does `sktest` come down, when every album check passed and the log check found the platform defect STA-380?
- Alternatives: tear the stack down, because the cause and its log lines are saved; keep the stack.
- Choice: keep the stack, because the brief allows the teardown only when every check passed, and check 6 did not hold as written.
- Cost to reverse: low, one teardown.
- Tags: process

### sta-377 · step 7 · 2026-12-12 09:10 — The branch moves onto the final version of #93, and then onto main

- Question: What changed when the branch moved from 4624966, the old head of #93, onto main at c8d3772, which holds the merged #93 and #95?
- Alternatives: keep the check in the plain deletion alone, which would leave the deletion after a yes without it.
- Choice: the lost-answer check and the list `gone` moved into `deleteIt` in `photos/src/lib/use-albums.ts`. The plain deletion and the deletion after a yes to "Delete anyway?" both call that function.
- Pre-rebase head: 6d8d246, with 19 commits after 4624966. The first move went onto 2530e1e, the head of #93, and gave 9e74f35. The same commits on main at 3485db3, whose tree equals 2530e1e, gave 3141817. The second move went onto main at c8d3772 and gave 302dcf3, the last commit with code.
- Range-diff, `git range-diff 4624966..6d8d246 c8d3772..302dcf3`: 14 of the 19 patches did not change.
  - b0e8018, now 69f02e7, by hand: `scenarios/questions.md` keeps Q116 to Q119 answered and lists Q121 under "Open", after #95's Q111. `pnpm install --lockfile-only` wrote `pnpm-lock.yaml` again. In `photos/__tests__/albums-on-a-computer.test.tsx`, #93's test "says that the album stayed when its deletion fails after the member left it" now waits up to 8 seconds, because this branch repeats a refused request first.
  - 9814e79 and 8e69a3b, now 71bc142 and a76118c, by hand: `photos/src/lib/use-albums.ts`, as the choice above says.
  - 56656ee and e3b0b84, now b33cc60 and a6c9dc4: only the lines around the patch changed.
- New commit: 302dcf3 tests the place where the two changes meet. The test failed with the check and `gone` taken out of `deleteIt`. The commit also removes the last two `# Defect: STA-377` lines, from PHOTOS-SHARE-074 and PHOTOS-SHARE-083, and corrects the note of PHOTOS-SHARE-092.
- Left as it was: `photos/package.json` still names core's versions from before #95 for the test stand-in, such as `@starkeep/shared-space-api` ^0.10.2. `photos-mobile` uses ^0.11.0 since #95.
- Runs: unit passed on 302dcf3. Integration passed on 3141817, before the second move. Tier 2 and tier 3 have not run since the move, and a review of the move is pending.
- Cost to reverse: low. The pre-rebase head stays in the local branch `backup/sta-377-before-move`.
- Tags: process, data

### sta-377 · step 8 · 2026-12-12 09:25 — D4 waits, and tier 3 does not run again

Author: coordinator, 2026-12-12.

- Question: Does the open point D4 of `review-4.md` hold this PR back, and does the move need another cloud run?
- Alternatives: change the alert's words here; run tier 3 again on `sktest`.
- Choice: Neither. The alert's words are older than this branch, the case needs two lost answers in a row, and a second press finishes the deletion. STA-388 holds it. Since the cloud run on 9d91b2f, only code of the page changed, and neither the album routes nor the cloud's side did. Unit, integration and tier 2 ran on 770b337.
- Cost to reverse: low.
- Tags: process, ui
