# STA-366, STA-367 and STA-368: public links, removals and the shrinking grid on the phone

This fast-track document replaces steps 1 to 3 (requirements, scenarios, plan) for three Photos tickets, on main at `b8f4b18`, which holds PR #92. One PR carries all three, because each lets the phone show a state that the cloud or the library does not hold.

## Problems

Problems 1 to 6 come from the tickets, which a code review wrote. Problems 7 to 10 come from this step's reading of the same code. Section "Evidence" says which test showed each problem before its fix.

1. A member presses "Stop sharing", the connection drops, and the link screen offers "Try again". The button creates a new link, so the album stays public at two addresses (STA-366, case 1).
2. A member deletes an album whose link the phone has not read yet, such as a link made in web Photos after the phone opened. The dialog does not mention the link, and the link stays live (STA-366, case 2).
3. A member whose album has two links presses "Stop sharing" or "Delete album". Photos stops the oldest link and leaves the other one live (STA-366, case 3). Web Photos does the same.
4. A slow "Create link" for one photo fails after the member opened the link screen of an album. The album's screen shows the photo's failure, and "Try again" there publishes the album (STA-366, case 4).
5. A member removes a photo from a shared album, and visitors still see the photo until the next full sync (STA-367). The same holds for a shared photo that the member deletes.
6. The phone's grid loses photos at each sync while many newer photos wait for their files, down to "No photos yet." (STA-368).
7. An open album whose photos all wait reads "0 items" and "No photos yet. …", while the Albums tab reads "2 items" (STA-368).
8. A "Create link" whose answer gets lost has made a link. "Try again" then makes a second one.
9. A member closes the link screen before a "Stop sharing" fails. Photos says nothing, and the link stays live.
10. The phone treats a busy cloud like a missing connection. The screen says "Links need a connection." on a working connection, and "Delete album" deletes the album although Photos could not learn whether the album has a link.

## Requirements

- R1. "Try again" on the link screen repeats the action that failed, for the album or photo it failed on, and never another action.
- R2. A repeated "Create link" makes no second link when the first attempt made one.
- R3. The link screen of one album or photo shows no answer and no busy state of another one.
- R4. A link change that fails after its screen closed tells the member, by name of the album or photo (question F113).
- R5. "Stop sharing" stops every link of the album or photo. "Replace link" leaves one working address. A new lifetime applies to every link. The screen shows the link that stays open longest, so its expiry says when sharing ends (question F111).
- R6. "Delete album" reads the links again, names the link in its question, and stops every link before it deletes the album. When the cloud answers with an error or not at all in time, or fails to stop a link, Photos asks "Delete anyway?" and the member decides, on the phone and in web Photos (question F110, answered 2026-12-12).
- R7. A phone with no connection or no sign-in deletes an album as before, unless Photos knows of a link it cannot stop. Photos then asks the question of R6. STA-266 owns stopping such a link later.
- R8. A photo that leaves an album, joins one or gets deleted on the phone starts its way to the cloud at once, on any network, without downloading files, and with one sync for many changes (question F112).
- R9. A reload of the grid keeps every photo that has a file, however many newer photos wait, and reads a bounded number of rows.
- R10. An album or a library whose photos all wait shows no empty message, and the open album's count matches the Albums tab (question Q94).
- R11. A link that the cloud holds shows on the next opening of its link screen or dialog, whoever made it and whether or not Photos got the answer. No screen offers "Create link" before the cloud said that there is no link. (Added by review 3.)

## Scenario changes

- `scenarios/photos-mobile.md`: new PHOTOS-MOB-134 to PHOTOS-MOB-147.
- `scenarios/photos-mobile-sync.md`: new PHOTOS-MOBSYNC-070 and PHOTOS-MOBSYNC-071.
- `scenarios/photos-sharing-and-cloud.md`: new PHOTOS-SHARE-071 to PHOTOS-SHARE-083, of which PHOTOS-SHARE-080 and PHOTOS-SHARE-083 also hold on the phone.

### Existing scenarios and tests that assert a changed behaviour

- PHOTOS-MOB-131 and its test in `photos-mobile/__ui_tests__/link-sheet.test.tsx` keep "Links need a connection." for a phone with no connection. A busy cloud gets its own words.
- PHOTOS-MOB-112 and `photos-mobile/__ui_tests__/album-delete-offline.test.tsx` keep failing as expected under STA-266.
- PHOTOS-SHARE-021 and its test in `photos/__tests__/albums-on-a-computer.test.tsx` keep failing as expected under STA-266.
- The link screen's fixture in `photos-mobile/__ui_tests__/link-sheet.test.tsx` builds a `LinksState` by hand and gains the new members. Its assertions stay.

## Plan

### Fix 1: link changes belong to their album or photo (problems 1, 3, 4, 8, 9)

- Chosen: `photos-mobile/src/ui/LinkSheet.tsx` renders one component per album or photo, keyed by it, so no state survives a change of target. A failed action keeps itself, and "Try again" runs it again. `photos-mobile/src/ui/use-links.ts` runs one change of a target at a time and reads the links afterwards. When that reading shows that the change landed after all, the change counts as done.
- Alternative A: clear `problem` and `busy` in the open effect. Rejected, because a late answer still writes into the next target's screen after the effect ran.
- Alternative B: keep the screen open until the answer arrives. Rejected, because the phone's `fetch` has no time limit, so a stalled connection would trap the member in the screen.
- "Stop sharing" reads the links and stops each one of the target (`stopAll` in `photos-mobile/src/photos/public-links.ts`), so a repeated stop also finds a link that the screen never showed. A link that is already gone counts as stopped.
- A read of the links that gets no answer in 20 seconds counts as a busy cloud, because the phone's `fetch` never gives up by itself. A change waits 35 seconds, because the cloud can still make it for 30 (`timeout` of the `api` function in starkeep-core's `cloud-data-server-program.ts`).
- The rules for several links live in `packages/photos-albums`, so the phone and web Photos share them.

### Fix 2: "Delete album" (problems 2, 3, 10)

- Chosen: pressing "Delete album" reads the links, at most three seconds, and then asks with the right question. Confirming reads the links again, stops each one, and deletes the album last.
- Alternative A: read the links whenever an album opens. Rejected as the only reading, because an album can stay open for hours while another device makes a link.
- Alternative B: offer "Delete anyway" when the cloud is busy. The plan rejected it, because the album's link would then stay live with no screen left to stop it from. The owner chose it on 2026-12-12 (question F110), so the code follows B.
- `LinkProblem` gains `busy`, for an answer of 429 or 500 and above and for no answer in time. `offline` stays for a request that never reached the cloud.

### Fix 3: removals go out at once (problem 5)

- Chosen: the album store tells the node that labels changed, and the node runs a sync with `downloadFiles: false`. At most one such sync runs and one waits, so a removal of 500 photos and 500 removals in a row both cost two syncs at most. A sync that fails tries again after 2 and 8 seconds, because a busy cloud refuses a request now and then; the next regular sync remains the fallback.
- Leaving Photos does not stop this sync. `leaveForeground` in `photos-mobile/src/ui/use-foreground-work.ts` aborts only the sync that the screen started, and captions and album rows already leave without its signal. React Native's own timers stop in the background (`onHostPause` in `JavaTimerManager.kt` of `react-native`), so the two retries use the app's native timers (`photos-mobile/src/work/native-timers.ts`), which need no new module.
- The code cannot promise that the sync ends once the member left. Android can suspend a cached app (`photos-mobile/src/work/single-flight.ts` records one such case), and swiping the app away ends it. The removal then waits for the `sync-metadata` job of the next background window, at the earliest 15 minutes later (`MINIMUM_INTERVAL_MINUTES`), or for the next launch. PHOTOS-MOB-145 and PHOTOS-MOB-146 therefore promise nothing about a member who leaves, and F112 states the remaining delay.
- A rows-only sync with one change costs one pull round and one push round on Drive's channel, one settings read, and one round on Photos' channel. It runs on any network, as captions and the automatic rows-only sync do. A signed-out phone runs none. Photos on the phone has no other switch that turns syncing off.
- Alternative A: one `exchange()` round instead of a sync. Rejected, because a round ships 200 rows at most, so a larger removal would go out in part.
- Alternative B: a call to the cloud's label route for each removal. Rejected, because the label would then travel twice, and a phone offline would need the sync path anyway.
- Deleting a photo uses the same path, because visitors see a deleted photo until its row reaches the cloud.
- `linkSeveral` in `HomeScreen.tsx` drops its own full sync, because adding the photos now sends their labels. "Create link" for a photo that is not in the cloud yet sends rows only, because the platform needs the photo's record and not its file.

### Fix 4: the grid's reload (problem 6)

- Chosen: the hook remembers how many photos the member loaded, not how many pages the last reload filled. A reload reads pages until it has that many photos, and reads at most 10 pages (`MAX_RELOADED_PAGES`, the limit of today). When waiting photos fill those 10 pages, the reload reads the missing photos by their IDs from the grid it replaces, with one query.
- The first load of a launch has no grid to fall back on, so it reads on until one page of photos shows. It reads the whole library only when every photo waits, and only once per launch.
- "Load more" reads on until a page shows a photo, because the list asks again only after its length changes.
- Alternative A: count the pages read, as the ticket suggests. Rejected alone, because 60 waiting photos fill the first page, and a member who never scrolled sees an empty grid.
- Alternative B: read until enough photos show, without a limit. Rejected, because each sync would read every waiting row again, which is thousands of rows after a large import.
- Alternative C: skip waiting photos in SQL. Rejected, because "has a file" depends on the phone's object store and the stand-in rules, which the query layer does not know.
- A limit remains. While more than 10 pages of the newest photos wait, a reload keeps the photos the grid shows and finds no older photo that gained its file in between; such a photo shows once the newest ones have their files. When more than 10 pages of the newest photos wait and no photo has shown since the launch, an older photo that gets its file shows only after the member scrolls or opens Photos again.

### Fix 5: albums and libraries that wait (problem 7)

- The open album counts its members, not its tiles, and shows the empty message only when it has no members. The library shows no message while photos wait.

### Fix 6: web Photos (problems 2, 3, 9 and 10)

- `photos/src/lib/use-albums.ts` picks the link that stays open longest, applies each change to every link, and reads the links again before it asks about and deletes an album.
- Web Photos asks "Delete anyway?" when the cloud answers with an error, as the phone does (question F110). `photos/src/routes/public-links.ts` sees the difference: on a computer, the local data server writes its own words when it never reached the cloud ("Cloud is not configured", "not signed in to the cloud", "cannot reach the pool", "cloud request failed", in `forwardToCloud` of starkeep-core's `apps/local-data-server/server.ts`) and passes every answer of the cloud through. The route adds that fact to its answer for the page.
- A computer that cannot reach the cloud deletes the album as before, because STA-266 names that case.
- A read of the links that gets no answer in 20 seconds counts as a busy cloud, so web Photos asks "Delete anyway?". A change of a link fails when the links cannot be read before it, as on the phone. Link changes of one album or photo run one after another, as on the phone.
- Each link change ends with a read of the links, and the dialog reads them each time it opens (R11, added by review 3). The page no longer edits its own list of links.

## Test plan

- Unit, Vitest: `photos-mobile/__tests__/public-links.test.ts`, `albums.test.ts`, `delete-record.test.ts` and new `send-changes.test.ts` and `library-pages.test.ts`; `packages/photos-albums/__tests__/albums.test.ts`; `photos/__tests__/albums-on-a-computer.test.tsx`.
- Component, Jest: a new `photos-mobile/__ui_tests__/link-actions.test.tsx` runs the link screen over the real `useLinks` and the real link client against a fake cloud; `album-delete-offline.test.tsx` gains the connected phone; a new `library-reload.test.tsx` runs `useLibrary`; a new `waiting-photos.test.tsx` covers the library and the open album whose photos all wait.
- The full unit tier runs once at the end.

### For the shipper

- Device: `photos-mobile/maestro/albums.yaml` deletes an album on a signed-out phone, and must still see the question without a link. `link-signed-out.yaml` must still see the signed-out message.
- Device, signed in: put the phone in airplane mode on the link screen, press "Stop sharing", see "Sharing may still be on.", reconnect, press "Try again", and open the link's address.
- Cloud and device: remove a photo from a shared album, delete another one from the library, and open the link two minutes later. No unit test covers the wiring of the deletion in `photos-mobile/src/platform.ts`. Repeat and press Home right after the removal, and record what the link shows; no scenario promises that case.
- Cloud: PHOTOS-MOB-111 and PHOTOS-SHARE-020 against a real link.
- Tier 2 (`pnpm --filter photos-web test:e2e`), because web Photos changes.

## Step 7 results

### Problems found in step 7

1. **Web Photos cannot delete or rename an album, or set its cover (STA-377).** The database refuses the change, because `photos/src/routes/albums.ts` sends only the changed columns. A refused deletion has already stopped the links and taken every photo out of the album. The album routes have had this code since 2026-11-05, and this branch does not change them. Photos on the phone writes the whole row and is not affected.
2. **The cloud harness cannot prepare a run for Photos (STA-378).** `app-cloud-run.ts prepare` asks for tokens for outside clients, Photos serves none, and the consent page then shows "No installed app serves outside clients yet." instead of the form. The timeout in `createDelegationToken` was a harness fault, not a fault of the stack or of Photos.
3. **A cloud test stack refuses the phone emulator.** The owner decided in F114 that #93 may merge without the three checks of a signed-in phone (section "Checks for the owner's phone").

### Runs

| Check | Commit | Result |
| --- | --- | --- |
| Tier 2, `pnpm scenario-marks e2e` | e10b4fb | 21 passed, 1 failed (STA-362), 2 did not run |
| Tier 3, `pnpm scenario-marks aws`, cold install of `sktest` | e10b4fb | 59 passed, 2 failed as expected, 3 skipped |
| Device, signed out: `albums.yaml` and `link-signed-out.yaml` | e10b4fb | both passed |
| Real links in cloud Photos, by script on `sktest` | 1494c76, the same code as e10b4fb | 15 checks passed, 2 failed (STA-377) |

The script signed in to cloud Photos in a browser, pressed the buttons, and opened each address as a visitor in a browser with no session. Its last run showed:

- **PHOTOS-SHARE-071 holds.** One "Stop sharing" ended both links of the album, and each address showed "This link does not exist or was turned off." 64 and 67 seconds later.
- **PHOTOS-SHARE-020 and PHOTOS-SHARE-072 hold for the link and fail for the album.** Photos asked the right question, also for a link made after the page opened, and each address was dead after 64 seconds. The Albums tab still listed both albums, with "0 photos" (STA-377).
- **A photo that left the shared album and a photo that left the library disappeared from the link together.** The address still showed both 33 seconds after the removal, and neither after 41 seconds, inside the minute that the edge cache may take.

Three earlier runs of the script stopped early. In the first, a setup call of the script met a 503 from the cloud's limit of 10 parallel functions, and the script had no retry. The second met STA-377 and waited for a tab that never came. The third missed the selection mark, which shows only under the pointer. Photos' own requests met 503s too, and no check failed on them.

### Checks for the owner's phone

The owner answered F114 on 2026-12-11 with option 1: "Yes it can merge without trying on a real phone". The three checks take about five minutes on the owner's phone, after the next Photos update reaches it. They need three photos that may go, an album "Test" with those photos, and a computer with a private browser window. Open each address in a new private window, because a page that is already open can keep its photos for an hour.

1. **Stop sharing without a connection (PHOTOS-MOB-134).**
   1. Open "Test", press "Share link…" in its menu, press "Create link", and open the address on the computer. Expected: the computer shows three photos.
   2. Keep the link screen open, turn airplane mode on, press "Stop sharing" and confirm. Expected: "Sharing may still be on." and "Try again".
   3. Turn airplane mode off, wait for the connection, and press "Try again". Expected: the screen offers "Create link".
   4. Open the address again after more than a minute. Expected: "This link does not exist or was turned off."
2. **A photo that leaves a shared album (PHOTOS-MOB-145 and PHOTOS-MOB-146).**
   1. Create a new link for "Test". Press "Remove from album" in the menu of one photo, delete another one from the library, and keep Photos open.
   2. Open the address two minutes later. Expected: one photo. Drive's Trash can restore the deleted one.
3. **An album whose link another device made (PHOTOS-MOB-111 and PHOTOS-MOB-137).**
   1. Keep Photos open on the phone. In web Photos on the computer, open "Test", press "Public link…", stop the old link, and create a new one.
   2. On the phone, press "Delete album" in the menu of "Test". Expected: the question ends with "Its public link stops working too."
   3. Confirm. Expected: the Albums tab no longer lists "Test".
   4. Open the new address after more than a minute. Expected: "This link does not exist or was turned off."

## Evidence

Each line says what a test showed on the code before its fix.

- Problem 1 (STA-366, case 1): shown. `link-actions.test.tsx` recorded `GET, GET, DELETE, GET, POST, GET` for a failed stop and "Try again", so the button made a new link.
- Problem 2 (STA-366, case 2): shown. `album-delete-offline.test.tsx` deleted the album and left the link that another device had made.
- Problem 3 (STA-366, case 3): shown for "Stop sharing" and for "Delete album" on the phone. Each left the second link live.
- Problem 4 (STA-366, case 4): shown. The album's screen offered "Try again" after the photo's link failed.
- Problem 8: shown. "Try again" after a lost answer made a second link.
- Problem 9: shown. No message followed a stop that failed after its screen closed.
- Problem 10: shown. The phone deleted the album while the cloud answered 503.
- Problem 5 (STA-367): shown for a removed and for a deleted photo. `albums.test.ts` waited one second, and the cloud's album still held the photo.
- Problem 6 (STA-368, grid): shown. In `library-reload.test.tsx`, one reload emptied a grid of three pages while 12 pages of newer photos waited.
- Problem 7 (STA-368, album): shown. `waiting-photos.test.tsx` found "0 items" in the open album, and "No photos yet." in a library whose photos all wait.
- Web Photos' part of problems 2, 3, 9 and 10: shown. `albums-on-a-computer.test.tsx` found the second link live after "Stop sharing" and after "Delete album", a link from another device live after its album's deletion, the album deleted while the cloud answered 503, and no message for a stop that failed after the dialog closed. Problems 1 and 4 do not exist in web Photos: its dialog offers no "Try again" for a change, and React drops its state with its key.
