# STA-406 decisions

### STA-406 · step 3 · 2026-12-16 13:40 — How the test proves its own page met the break

- Question: How does the broken-off list test prove that its own page received the broken-off answer, when a stray read from an earlier test's page reaches the same fake?
- Alternatives: tie the break to the test's click through an `AsyncLocalStorage` token in the fake; move the test into its own file, where Vitest's file isolation leaves no other page; wait over the longest stray retry chain before arming the break; count the page's reads after the creation.
- Choice: the token tie. The break fires only on a request that the click set off, so the test's `pendingCuts` assertion becomes a proof. A file of its own proves nothing inside the test, and a later test in that file reopens the gap without notice; it stays the contingency (C1 in `fast-track.md`). A wait guesses, and a count cannot tell the pages apart.
- Cost to reverse: low, one fake method and one test call.
- Tags: process
