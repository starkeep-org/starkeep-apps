# STA-377: web Photos cannot rename or delete an album or set its cover

This fast-track document replaces steps 1 to 3 (requirements, scenarios, plan). The branch starts on `fix/sta-366-phone-public-links` at 4624966 (PR #93).

## Problems

Problem 1 comes from the ticket, which a cloud run of STA-366 found. Section "Evidence" says what showed each problem.

1. A member renames an album, sets its cover or deletes it in web Photos, and nothing changes. Photos shows the database's raw answer, such as `Failed to save the album: {"error":"null value in column \"title\" …"}`. After a failed cover choice, Photos shows nothing at all.
2. A member deletes an album, the deletion fails, and the album stays without its photos.
3. A busy cloud turns away one request of an album change, and the whole change fails.
4. The unit tests passed while the product failed, because their stand-in for the database accepts a row with missing columns. The cloud journey deleted an album on every run and ignored the refusal.

The cause of problem 1 lies in `photos/src/routes/albums.ts`. The route sent only the changed columns to `POST /app-data/db/albums`. Both databases check the columns that must hold a value before they look for the existing row, so each refuses the write.

## Requirements

- R1. Renaming an album, setting its cover and deleting it work in cloud Photos and on a computer, and sync to the other devices.
- R2. An album counts as deleted as soon as its row says so. A deletion that fails before that point leaves the album on the page with its photos, and pressing "Delete album" again finishes the work.
- R7. Once the row says deleted, the page drops the album and offers no link to it. The photos can keep the label of the deleted album (STA-379).
- R3. A change writes only what the member changed. Two devices that share one data server, such as two browsers on cloud Photos, keep each other's changes. A rename never brings back a deleted album.
- R4. A change that fails says so in one short sentence. The data server's own answer goes to Photos' log.
- R5. An album request that a busy cloud turns away runs again twice, after 0.3 and 0.9 seconds.
- R6. The unit tests refuse what the database refuses.

Question F120 covers two devices that change one album before they sync.

## Scenario changes

All changes are in `scenarios/photos-sharing-and-cloud.md`.

- New: PHOTOS-SHARE-090 and PHOTOS-SHARE-091 (a failed rename and a failed cover choice), PHOTOS-SHARE-092 and PHOTOS-SHARE-093 (a deletion that fails before and after the album counts as deleted), PHOTOS-SHARE-094 to PHOTOS-SHARE-096 (two devices).
- Each `# Defect: STA-377` line leaves its scenario: PHOTOS-SHARE-006, 011, 019, 020, 040, 072, 073, 077 and 080.
- The `# Defect:` lines of PHOTOS-SHARE-016 (STA-264) and PHOTOS-SHARE-017 (STA-265) name the new messages. Both stay expected failures, because questions Q76 and Q77 are open.

## Plan

### Fix 1: write with `PATCH` (problem 1)

- Chosen: `PATCH /app-data/db/albums` with `where` and `patch`. The data server changes the named columns of the live row and stamps the row, so the change syncs as a whole row.
- Alternative A: read the row, change one column and `POST` the whole row, as the phone does. Rejected, because two browsers on one data server then undo each other's change. Core's `docs/authoring-an-app.md`, section "6b. Writing rows, and how sync resolves conflicts", forbids the pattern.
- Alternative B: allow empty columns in the manifest. Rejected, because the change needs a migration and allows an album without a title.
- The route exists in both data servers: `apps/local-data-server/server.ts` and `packages/admin-installer/builtin-apps/cloud-data-server/src/api-handler.ts` in starkeep-core. Core added the route in May 2026 and today's answers on 2026-11-12 (5b57fa3c). `@starkeep/shared-space-api` has had those answers since 0.9.0, and the version that this repository locks is 0.10.2.

### Fix 2: the order of a deletion (problem 2)

- Chosen: stop the links, mark the album deleted, then list the photos and take them out. The row alone decides the answer. A failure before the row keeps the album, and a second press runs every step again. A failure after the row only reaches the log.
- When the answer to a deletion gets lost, the page reads the albums again and drops the album if its row says deleted.
- A "Create link" that the member presses during a deletion waits for the deletion, as before, and then makes no link. The link dialog of the album closes with the album.
- `GET /api/albums` also names the albums whose rows say deleted, for that check. An album without a row is in neither list.
- The branch builds no cleanup of labels that stayed. A first version removed them when Photos loaded, and could take photos out of an album that had come back from another device (design finding D2 in `review-2.md`). STA-379 carries a safe one.
- Alternative A: take the photos out first, as before. Rejected, because a failure then empties an album that stays.
- Alternative B: put the album back when the photos cannot leave it. Rejected, because that write can fail too.
- The links stop first, as PR #93 does. No reason against that order came up.

| Where the deletion stops | What the member has | What a visitor sees through the link |
| --- | --- | --- |
| Before the links stop, or while Photos reads them | The album with its photos and its link | The photos |
| After one of two links | The album with its photos and one link | The photos at one address; "This link does not exist or was turned off." at the other, within about a minute |
| After the links, before the album counts as deleted | The album with its photos and no link | "This link does not exist or was turned off." |
| After the album counts as deleted, before all photos left it | No album, on this page and on every device that synced. Some photos keep the album's label (STA-379) | The same |

Labels of a deleted album show nowhere. They count toward the 32 albums that a photo may join, and nothing removes them today (STA-379).

A link that another tab or device makes during the deletion, or later from a page that still shows the album, stays live, and Photos lists it nowhere. The link normally shows an empty page. When labels stayed, the link shows the photos that kept them, because the cloud finds a shared album's photos by the label alone. The decision entry "A link made during the deletion" in `decisions.md` says what covers it and how likely it is.

### Fix 3: busy cloud and messages (problems 1 and 3)

- `ask` in `photos/src/routes/albums.ts` repeats a request after an answer of 429 or 503. Every request there names the state it wants, so a repeat is safe.
- Each route answers with one sentence, such as "The album couldn't be renamed.", and logs the data server's answer.
- The bar of a selection shows why its last change failed. Before, the bar kept a failed "Set as cover" to itself.

### Fix 4: tests on a real database (problem 4)

- Chosen: `photos/__tests__/photos-tables.ts` answers `/app-data/db/<table>` with the platform's own published code over SQLite in memory, with the tables of Photos' manifest. The album tests that render the page now use it.
- Alternative: teach the stand-in the rule about missing columns. Rejected, because a hand-written rule drifts from the database, which is how the defect hid.
- The four core packages that the stand-in needs become development dependencies of `photos`. `photos-mobile` already uses them, and no shipped code imports them.

## Other partial writes

| Write | Verdict |
| --- | --- |
| `photos/src/routes/albums.ts`: rename, cover, deletion | Broken, and fixed here |
| `photos/src/routes/albums.ts`: creation | Writes every column |
| `photos/src/routes/photos/captions.ts`: save and remove a caption | Works: every column of `image_enriched` but its key may be empty. `album-changes.test.tsx` saves, changes and removes a caption on the real table and keeps the title and the date |
| `photos/src/routes/photos/by-id.ts`: title, date and caption | Works for the same reason, in the same test |
| `photos/src/routes/photos/by-id.ts`: deletion of the row | Uses `DELETE` with `where`, which names the key |
| `photos-mobile/src/photos/albums.ts`: every change | Writes the whole row, in its own database |
| `photos-mobile/src/photos/captions.ts`: caption | Works for the reason of the caption route. Its own tests run on SQLite |

A search for `/app-data/db/`, `insertRow` and `updateRow` in `photos`, `photos-mobile` and `packages` found no other write.

## Can an emptied album be repaired?

Yes, on a computer, with a direct look into its database. Photos itself cannot do it.

- A label that Photos takes away stays in the database as a row with a deletion time (`buildLabelRetraction` in core's `packages/storage-adapter/src/database/label-queries.ts`), and that row syncs. A search of core found no code that removes such rows.
- One request gives all its labels one identical deletion time (`retractLabels` in core's `packages/common-data-api/src/common-records/routes.ts`), and a request carries up to 1,000 photos. The photos that a failed deletion took out therefore share one time, and a photo that the member removed alone has another one. A probe with `@starkeep/storage-sqlite` 0.10.2 showed this: two labels removed together carried the same `deleted_at`, and a third one, removed earlier, carried its own.
- No route of the data server returns removed labels, so a repair reads the table `shared_record_labels` on a computer that has synced, and adds the photos back through `POST /api/albums/<id>/members`:

```sql
SELECT deleted_at, count(*), group_concat(record_id)
FROM shared_record_labels
WHERE app_id = 'photos' AND key = 'album' AND value = '<album id>' AND deleted_at IS NOT NULL
GROUP BY deleted_at;
```

This branch ships no repair. The member had confirmed the deletion of each emptied album, and "Delete album" now finishes it. The probe ran on a database in memory, and no run has used the query on a real library.

## Test plan

- Unit, Vitest: `photos/__tests__/album-changes.test.tsx` runs the three changes, each failing step, two devices, a sync between two databases, and the partial caption writes. The file also covers what design finding D1 of `review-1.md` asked for: the deletion that stops after the row, the lost answer and a link pressed during the deletion. `album-routes.test.ts` checks the requests. `albums-on-a-computer.test.tsx` and `albums-in-the-cloud.test.tsx` run on the real tables.
- Tier 2: `photos/e2e/photos-app.spec.ts` renames an album, sets its cover and deletes it in a browser, against a real local data server.
- Tier 3: `photos/e2e-aws/photos-journey.test.ts` has a new step that does the same through cloud Photos on Postgres, and follows each change to the computer. The step passed on 9d91b2f (section "Step 7 results").

### Results on e3b0b84

| Run | Result |
| --- | --- |
| `pnpm scenario-marks unit --workers 2` | 2413 passed, 0 failed, 5 skipped |
| `pnpm scenario-marks integration --workers 2` | 74 passed, 0 failed, 15 skipped |
| `pnpm scenario-marks e2e`, with starkeep-core at 05cefbdd | 22 passed, 1 failed, 2 did not run |
| `pnpm typecheck`, the type check of the cloud journey, the Photos build and `derive:build-worker` | Passed |

- The failed end-to-end test is "uninstall: app data is gone, shared records survive in Drive" in `photos/e2e/photos-platform.spec.ts`. The test waits for a native confirm dialog that admin-web no longer shows (STA-362).
- The two tests after it did not run on e3b0b84. They passed on bd4217d in a separate run of that file, with a temporary edit that is not committed: the edit uninstalled Photos through admin-web's route and then used "Delete data…". Without "Delete data…", "reinstall re-exposes the shared photos; captions are gone" failed, because an uninstall keeps an app's data by design now.
- These runs do not cover Postgres. Section "Step 7 results" holds the cloud run.

### For the cloud run of step 7

1. The new journey step passes: "cloud Photos renames an album, sets its cover and deletes it, and each change reaches the computer".
2. The script of the STA-366 run (`share.mjs`) passes its two failed checks: the Albums tab no longer lists the deleted albums of PHOTOS-SHARE-020 and PHOTOS-SHARE-072, after a reload.
3. A link still shows the album's photos after a rename, at the same address (PHOTOS-SHARE-040).
4. An album that the old code emptied disappears with "Delete album". An older install of Photos on the stack can make one.
5. Two browsers on cloud Photos change one album, one the cover and the other the name, and a reload shows both changes (PHOTOS-SHARE-094).
6. The log of Photos' function holds no `[photos-albums]` line, or only lines that name a busy cloud.

## Step 7 results

### Problems found in step 7

1. **Cloud Photos shows no albums when one request meets a database whose schema changed moments before (STA-380).** Seconds after an install of Photos ended, the database refused one read of the platform's data server with "schema has been updated by another transaction (OC001)". The data server answered 500, and the Albums tab showed no album in the 60 seconds that the check waited. The defect lies in starkeep-core: `loadAccessGrants` runs without the retry that core's writes have. Photos repeats a request after 429 and 503, and not after 500. This branch did not cause the failure.

### Runs

Every run used the test stack `sktest`, installed from nothing with starkeep-core at 05cefbdd.

| Run | Commit | Result |
| --- | --- | --- |
| Tier 3, `pnpm scenario-marks aws` | 9d91b2f | 60 passed, 2 failed as expected, 3 skipped, 0 failed |
| Script on the code before the fix: one deletion | 4624966 | The database refused the deletion and the album stayed with "0 photos", as the ticket says |
| Script for checks 3, 4 and 5, first run | 9d91b2f | Stopped at its first check (STA-380) |
| Script for checks 3, 4 and 5, second run | 9d91b2f | 16 checks passed, 0 failed |
| `share.mjs` of the STA-366 run | 9d91b2f | 17 checks passed, 0 failed |

### The six checks

| Check | Result |
| --- | --- |
| 1. The new journey step | Passed. Each change reached the computer |
| 2. PHOTOS-SHARE-020 and PHOTOS-SHARE-072 in `share.mjs` | Passed. The Albums tab listed neither album after a reload, and each address was dead after 64 seconds |
| 3. A link after a rename (PHOTOS-SHARE-040) | Passed. The address showed three photos right after the rename and 78 seconds later, past the edge cache's minute |
| 4. An album that the old code emptied | Passed. "Delete album" removed it on both browsers, and the library kept its three photos |
| 5. Two browsers on one album (PHOTOS-SHARE-094) | Passed. After a reload, both showed the new name and the chosen cover. A rename on the second browser did not bring back an album that the first one had deleted (PHOTOS-SHARE-095) |
| 6. Photos' log | Not met as written. The log holds one `[photos-albums]` line, and the line names the 500 of STA-380, not a busy cloud. No change of an album left a line |

- Check 6 covers the browser checks only. The journey uninstalls Photos at its end, and no log of its Photos function was left.
- Photos' own requests met answers of 503 in the browser checks, such as `GET api/public-links` and `POST api/photos/renditions`. No check failed on them.
- A new link showed one of its three photos for about a minute in a probe. The first visit came three seconds after the link, before the other photos had their smaller versions, and the edge cache kept that answer for its minute. The delay does not involve the album routes.
- The scripts pressed the buttons of cloud Photos' page, and they are not tests in the repository. The `# Coverage:` lines therefore still name what no test asserts.

## Evidence

Each line says what a test or a run showed on the code before its fix.

- Problem 1: shown in the cloud and on a computer. The cloud run of STA-366 recorded the three refusals from Postgres. With the stand-in on a real database, 7 tests of `albums-on-a-computer.test.tsx` that had passed failed with `NOT NULL constraint failed: photos_syncable_albums.title`. The new browser test failed on the old route against a real local data server.
- Problem 2: shown. The cloud run left two albums with "0 photos".
- Problem 3: shown. The test "survives one moment of a busy cloud without a message" makes the data server turn one request away. On the old code it failed because of problem 1, so it does not show problem 3 alone. The cloud run met answers of 503 on its setup calls and on Photos' own requests, and the old route asked only once (code reading).
- Problem 4: shown by the 7 tests above, which had passed on the old stand-in.
- Design finding D1 of `review-1.md`: shown. On 5408892, a deletion whose photos could not leave the album kept the album on the page, a lost answer did the same, and "Create link" pressed during a deletion left a live link to the deleted album. Each is a failing test in `album-changes.test.tsx` that the fix turns green.
