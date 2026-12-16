# STA-399 decisions

### STA-399 · step 1 · 2026-12-15 21:32 — Which requirements get scenarios

- Question: Do the test fixtures of H1 and the device scripts of H3 get scenarios, or only the product behaviours that H2's screen tests decide?
- Alternatives: write scenarios for the fixtures and scripts with the local operator as actor; give the fixtures and scripts requirement-level tests and no scenarios.
- Choice: the second. The scenario README's actors observe Photos itself, and no actor runs the album fake or the device scripts, which ship to nobody. A scenario with a tester as actor would state test tooling as product behaviour. R14 and R2 name the tests that decide the tooling, and the table "Requirement | Scenarios" in `requirements.md` gives the reason per requirement.
- Cost to reverse: low; a later step can add scenarios without changing a requirement.
- Tags: process, tests

### STA-399 · step 1 · 2026-12-15 21:32 — How far the broken-off answer reaches

- Question: Does H2 cover only "Delete album", where the incident happened, or every screen that acts on a public-link request's outcome?
- Alternatives: only "Delete album" on the phone; "Delete album" on the phone and in web Photos; every link action on both.
- Choice: every link action on both (R6 to R9). The phone's link client counts a broken-off answer as a busy cloud, and the link screen branches on that class exactly as "Delete album" does. Web Photos treats an empty body after a success status as an answer, so its link dialog meets the same case. A screen test per action is the check the owner asked for; a client test cannot show the screen's next action.
- Cost to reverse: low; dropping rows of PHOTOS-MOB-381 or PHOTOS-SHARE-381 removes tests only.
- Tags: tests, links

### STA-399 · step 2 · 2026-12-15 21:32 — Where the existing broken-off delete test belongs

- Question: The phone test "asks the same when the cloud's answer breaks off (PHOTOS-MOB-138)" decides a broken-off answer, while PHOTOS-MOB-138 states a busy cloud. Does the broken-off case extend PHOTOS-MOB-138 or get its own scenario?
- Alternatives: add a second `Given` to PHOTOS-MOB-138 as an outline; write PHOTOS-MOB-380 and move the test there once the tests check both answers.
- Choice: the second. A busy cloud refuses before acting, while a broken-off answer follows a request that reached the cloud, and each needs its own steps. PHOTOS-MOB-380 carries a note that names the move for step 4.
- Cost to reverse: low; one scenario merges into another.
- Tags: scenarios
