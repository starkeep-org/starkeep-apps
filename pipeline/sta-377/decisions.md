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
