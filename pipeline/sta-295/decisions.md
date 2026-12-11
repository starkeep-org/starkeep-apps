# Decisions: STA-295 (Photos mobile, release 1)

### STA-295 · step 3 · 2026-12-11 18:09 — The phone's scenarios live in starkeep-apps

- Question: Core holds six scenarios about Photos on a phone and the phone's half of SYNC-086. Their tests live in starkeep-apps, and a `# Test:` line may cite only a path inside its own repository. Where do the scenarios live?
- Alternatives: core keeps them with no test line; both repositories hold them; they move to `scenarios/photos-mobile-sync.md`.
- Choice: They move, as PHOTOS-MOBSYNC-050 to 056, because a scenario belongs beside the test that decides it, and one behaviour has one home. Core deletes its copies after this PR merges; until then they stay out of scope there, and gates ignore them.
- Cost to reverse: low, the text moves back.
- Tags: process, scenarios

### STA-295 · step 3 · 2026-12-11 18:09 — The copy goes away once the member has seen the library

- Question: MIGRATE-015 keeps the copy "until the next launch that opens the library". Which open counts on a phone, where background windows and a sign-in also open the database?
- Alternatives: every open; an age limit; the first screen in a later process that shows the library.
- Choice: The screen in a later process, because the other opens can follow the upgrade within minutes, before the member looked at the library.
- Cost to reverse: low, one call moves.
- Tags: data, device

### STA-295 · step 3 · 2026-12-11 18:09 — The phone removes an earlier copy before it makes one

- Question: A stopped upgrade can leave a damaged copy, and the released runner keeps it. Who handles that?
- Alternatives: wait for a core release; check the old copy's integrity; replace it.
- Choice: Replace it in `backupPath`, because the migration has not committed, so the database still holds everything, and a fresh copy costs seconds. Core gets the same finding for computers.
- Cost to reverse: low.
- Tags: data, device

### STA-295 · step 3 · 2026-12-11 18:09 — All callers share one version check

- Question: The released gate answers a second caller from its old state while the first check runs. Does the phone accept that?
- Alternatives: accept it, because a release-1 cloud refuses with 426; wait for core; share the check on the phone.
- Choice: Share it, because a cloud from before release 1 refuses nothing, and a version-2 phone would then send it new keys.
- Cost to reverse: low; the wrapper goes when core shares the check.
- Tags: sync, device

### STA-295 · step 3 · 2026-12-11 18:09 — Where the banner sits

- Question: Where does "Update required" show?
- Alternatives: the grid's header; Settings alone; a strip under the app bar on both tabs.
- Choice: The strip, in portrait and landscape, with no dismissal, because it neither scrolls away nor misses the Albums tab. Settings repeats the sentence under "Sync now", because Settings covers the strip and the button would otherwise seem to do nothing.
- Cost to reverse: low, layout only.
- Tags: ui

### STA-295 · step 3 · 2026-12-11 18:09 — A library that does not open says so

- Question: A refused or failed upgrade leaves the grid on "Loading…" without end. What shows instead?
- Alternatives: keep "Loading…"; an alert; a message in place of the grid.
- Choice: A message in place of the grid: "Free up space on this phone.", "Update Photos." or "Photos cannot open your library.", with "Try again" where trying can help. The member otherwise cannot tell a wait from a failure.
- Cost to reverse: low.
- Tags: ui, device

### STA-295 · step 3 · 2026-12-11 18:09 — No stored banner state

- Question: Does a phone that opens offline show the banner it showed yesterday?
- Alternatives: store the last state; ask the cloud each time.
- Choice: Ask each time, because a stored state could name a side that has since updated, and an offline phone cannot sync anyway.
- Cost to reverse: low.
- Tags: ui, sync
