# Photos: albums, public links, views, and cloud-served Photos

This file specifies how a member groups photos into albums, how a member shares an album or one photo through a public link, what a visitor sees on a link's page, how a member lets another member view the library, and what Photos adds when it runs in the cloud at its address under `/apps/photos`. The member uses Photos on a computer and cloud Photos in a browser. The visitor has no account and opens a link the member sent. The local operator reads Photos' log on a computer. Albums live with the member's library, so Photos on a computer makes and changes them offline and syncs them later. Public links and views live in the cloud alone, so making or changing one needs the cloud.

The scenario conventions live in [README.md](README.md).

Related files:

- [photos-library.md](photos-library.md): the library grid, selecting photos, the viewer, sign-in, and the settings menu
- [photos-import-and-processing.md](photos-import-and-processing.md): adding photos, previews, and the states of a grid tile
- [photos-people.md](photos-people.md): face recognition, which runs on a computer only
- [photos-mobile.md](photos-mobile.md): Photos on the phone, which has no albums yet
- starkeep-core [common-data.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md): labels, and the platform's rules for public links
- starkeep-core [users-and-access.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md): sign-in to cloud apps, and sharing an album with another member (ACCESS-114)
- starkeep-core [cloud-runtime.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/cloud-runtime.md): hosting an app under `/apps/<appId>`, and serving its files
- starkeep-core [sync.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md): how albums and their photos reach the member's other devices
- starkeep-core [uploads-and-file-bytes.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md): upload order, and files still awaiting upload

## Albums

Photos shows two tabs in its header, "Photos" for the library and "Albums" for the member's albums. An album holds photos the member chose, and a photo can belong to several albums. Deleting an album never deletes a photo. Albums work the same way on a computer and in cloud Photos. Photos on the phone shows no albums yet.

### Making and naming albums

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-001] A member makes an album from the Albums tab and lands in it, empty
  # Intent: confirmed
  # Note: Photos trims spaces around a name. The form's "Cancel" button closes the form without making an album.
  Given the member has Photos open on the Albums tab
  When the member presses "New album", types "Summer 2026", and presses "Create"
  Then Photos opens the album, whose heading reads "Summer 2026" and "0 photos"
  And the Albums tab, behind the album's "← Albums" button, lists "Summer 2026" first
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-002] A member with no albums is told how to make one
  # Intent: confirmed
  Given the member has made no albums
  When the member opens the Albums tab
  Then the tab says "No albums yet. Select photos in the library and choose "Add to album…", or make one here."
  And the tab shows the "New album" button
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-003] A member sees every album with its cover, title, and photo count, newest album first
  # Intent: confirmed
  # Note: The order follows when the member made each album, not when the member last changed it. Pressing an album's card opens the album.
  Given the member made the album "Beach" last week with three photos
  And the member made the album "Garden" today with one photo
  When the member opens the Albums tab
  Then "Garden" appears before "Beach"
  And each album shows its cover photo and its title
  And "Garden" reads "1 photo" and "Beach" reads "3 photos"
```

```gherkin
@local @cloud
Scenario Outline: [PHOTOS-SHARE-004] A member cannot save a blank album name
  # Intent: confirmed
  Given the member has <form> open
  When the member clears the name field or types only spaces
  Then the "<button>" button stays disabled

  Examples:
    | form                                               | button         |
    | the Albums tab's "New album" form                  | Create         |
    | an album's "Rename" form                           | Save           |
    | the "New album" field in the "Add to album…" dialog | Create and add |
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-005] A member who pastes an album name longer than 200 characters gets it cut to 200 and can save it
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "making and naming albums > cuts a pasted album name of 201 characters to 200 and saves the album under it (PHOTOS-SHARE-005)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer.
  Given the member has the Albums tab's "New album" form open
  When the member pastes a name of 201 characters into the name field
  Then the field keeps only the first 200 characters
  And the "Create" button saves the album under those 200 characters
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-006] A member renames an album and sees the new name in the album and on the Albums tab
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "changing an album > shows the new name in the album and on the Albums tab, also after a reload (PHOTOS-SHARE-006)"
  # Test: photos/e2e/photos-app.spec.ts › "a member renames an album, chooses its cover and deletes it (PHOTOS-SHARE-006, PHOTOS-SHARE-011, PHOTOS-SHARE-019)"
  # Test: photos/e2e-aws/photos-journey.test.ts › "tier-3 cloud journey: photos, on a real AWS account > cloud Photos renames an album, sets its cover and deletes it, and each change reaches the computer (PHOTOS-SHARE-006, PHOTOS-SHARE-011, PHOTOS-SHARE-019)"
  # Coverage: partial. The cloud journey checks what cloud Photos' routes answer and what reaches the computer, not the page of cloud Photos.
  # Note: Renaming an album changes no photo, and a public link to the album keeps working (PHOTOS-SHARE-040).
  Given the member has the album "Beach"
  When the member opens "Beach", presses "Rename", types "Beach 2026", and presses "Save"
  Then the album's heading reads "Beach 2026"
  And the Albums tab shows "Beach 2026" in place of "Beach"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-103] A member sees an album's full count and all its photos before scrolling through the library
  # Intent: confirmed
  # Test: photos/__tests__/library-pages.test.tsx › "albums in a long library (PHOTOS-SHARE-103) > counts every photo of an album before the member scrolled through the library"
  # Test: photos/__tests__/library-pages.test.tsx › "albums in a long library (PHOTOS-SHARE-103) > shows no count until it knows the album's photos"
  # Test: photos/__tests__/library-pages.test.tsx › "albums in a long library (PHOTOS-SHARE-103) > shows the album's photos in the library's order, and leaves the library as far as it was"
  # Test: photos/__tests__/library-pages.test.tsx › "albums in a long library (PHOTOS-SHARE-103) > steps through the album's photos in the viewer, past the end of the loaded library"
  Given the member's library holds 1,200 photos
  And the album "Beach" holds five of them, spread from the newest to the oldest
  When the member opens Photos and opens the Albums tab without scrolling through the library
  Then "Beach" reads "Loading…" and then "5 photos", and never a lower count
  And opening "Beach" shows all five photos in the library's order
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-102] A member who makes an album while Photos still loads sees it once among the others
  # Intent: confirmed
  # Test: photos/__tests__/late-reads.test.tsx › "the first load of a page answers late > keeps an album that the member made meanwhile (PHOTOS-SHARE-102)"
  # Test: photos/__tests__/late-reads.test.tsx › "the first load of a page answers late > shows a new album once when the list holds it before its creation answers (PHOTOS-SHARE-102)"
  # Coverage: partial. The tests check the albums that the page holds, and do not render the Albums tab.
  Given the member has the album "Trip"
  And the member just opened Photos over a slow connection, and the albums have not loaded yet
  When the member makes the album "Beach" on the Albums tab
  Then the Albums tab shows "Beach" and "Trip" once each when the albums have loaded, without a reload
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-007] A member whose new album cannot be saved reads why, and keeps the typed name
  # Intent: unclear
  # Test: photos/__tests__/albums-in-the-cloud.test.tsx › "albums when cloud Photos is too busy to answer > keeps the typed name in the form and says the album could not be saved (PHOTOS-SHARE-007)"
  Given the member has cloud Photos open on the Albums tab
  And the deployment is too busy to answer at the moment
  When the member presses "New album", types "Summer 2026", and presses "Create"
  Then the form stays open with "Summer 2026" in the name field
  And the form says that the album could not be saved and that the member can try again
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-090] A member whose rename fails reads so in one sentence, and keeps the typed name
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "changing an album > keeps the old name and says so in one sentence when a rename fails (PHOTOS-SHARE-090)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer, whose routes meet the same answer.
  Given the member has the album "Beach" open in cloud Photos
  And the cloud is too busy to save a change
  When the member presses "Rename", types "Beach 2026", and presses "Save"
  Then Photos says "The album couldn't be renamed."
  And the name field keeps "Beach 2026"
  And the Albums tab still lists "Beach"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-094] A member who renames an album on one device and sets its cover on another keeps both changes
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "two devices that change one album > keep the new name and the new cover (PHOTOS-SHARE-094)"
  # Note: A device that was offline is PHOTOS-SHARE-096.
  Given the member has the album "Beach" open in cloud Photos on a laptop and on a tablet
  When the member sets "sunset.jpg" as the cover on the laptop and then renames the album to "Beach 2026" on the tablet
  Then both devices, after a reload, show the album "Beach 2026" with the cover "sunset.jpg"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-096] A member who renamed an album on an offline computer and then set its cover in cloud Photos finds the later change everywhere
  # Intent: unclear
  # Test: photos/__tests__/album-changes.test.tsx › "two devices that change one album > both show the later change's album once a computer that was offline syncs (PHOTOS-SHARE-096)"
  # Coverage: partial. The test syncs the rows of two databases; no test runs the two devices.
  # Note: Starkeep syncs an album's name, cover and deletion as one row, and the later change wins (SYNC-015 in starkeep-core's sync.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md)).
  Given the member renamed the album "Beach" to "Beach 2026" on a computer with no network connection
  And the member then set "sunset.jpg" as the cover of "Beach" in cloud Photos
  When the computer reconnects and syncs, and the member reopens Photos on both
  Then both show the album "Beach" with the cover "sunset.jpg"
```

### Adding and removing photos

The member selects photos in the library or in an album, as [photos-library.md](photos-library.md) describes. The bar that a selection raises offers "Add to album…" everywhere. In the library the bar also offers "Share link…". Inside an album the bar offers "Remove from album" and, for one selected photo, "Set as cover".

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-008] A member adds selected photos to an existing album
  # Intent: confirmed
  # Note: Inside an album, the dialog leaves the open album out of its list. Adding a photo that already belongs to the album changes nothing.
  Given the member's library holds "a.jpg" and "b.jpg"
  And the member has the empty album "Beach"
  When the member selects both photos, presses "Add to album…", and picks "Beach" in the "Add 2 photos to an album" dialog
  Then the dialog closes and the selection ends
  And the album "Beach" shows both photos and reads "2 photos"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-009] A member adds selected photos to a new album named in the same dialog
  # Intent: confirmed
  Given the member's library holds three photos
  When the member selects the three photos, presses "Add to album…", types "Party" under "New album", and presses "Create and add"
  Then the dialog closes and the selection ends
  And the Albums tab shows "Party" with "3 photos"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-010] A member removes selected photos from an album and still finds them in the library
  # Intent: confirmed
  Given the member's album "Beach" holds "a.jpg" and "b.jpg"
  When the member opens "Beach", selects "a.jpg", and presses "Remove from album"
  Then the album shows only "b.jpg" and reads "1 photo"
  And the library still shows "a.jpg"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-011] A member sets one photo as an album's cover
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "changing an album > shows the chosen cover on the album's card, also after a reload (PHOTOS-SHARE-011)"
  # Test: photos/e2e/photos-app.spec.ts › "a member renames an album, chooses its cover and deletes it (PHOTOS-SHARE-006, PHOTOS-SHARE-011, PHOTOS-SHARE-019)"
  # Test: photos/e2e-aws/photos-journey.test.ts › "tier-3 cloud journey: photos, on a real AWS account > cloud Photos renames an album, sets its cover and deletes it, and each change reaches the computer (PHOTOS-SHARE-006, PHOTOS-SHARE-011, PHOTOS-SHARE-019)"
  # Coverage: partial. The cloud journey checks what cloud Photos' routes answer and what reaches the computer, not the page of cloud Photos.
  # Note: "Set as cover" appears only while exactly one photo is selected inside an album. An album with no chosen cover shows its newest photo, in the library's order (PHOTOS-SHARE-012).
  Given the member's album "Beach" holds three photos, one of them "sunset.jpg"
  When the member opens "Beach", selects "sunset.jpg", and presses "Set as cover"
  Then the Albums tab shows "sunset.jpg" on the card of "Beach"
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-091] A member whose choice of a cover fails reads so in one sentence
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "changing an album > keeps the old cover and says so in one sentence when the choice fails (PHOTOS-SHARE-091)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer, whose routes meet the same answer.
  Given the member has the album "Beach" open in cloud Photos
  And the cloud is too busy to save a change
  When the member selects "sunset.jpg" and presses "Set as cover"
  Then Photos says "The cover couldn't be set."
  And the Albums tab still shows the album's old cover
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-012] A member sees an album's cover fall back to its newest photo once the chosen cover leaves the album
  # Intent: confirmed
  # Note: Photos remembers the choice, so "sunset.jpg" becomes the cover again if the member adds it back.
  Given the member's album "Beach" shows its chosen cover "sunset.jpg"
  When the member removes "sunset.jpg" from "Beach"
  Then the Albums tab shows the album's most recently taken photo on the card of "Beach"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-013] A member sees an album's photos in the library's order, newest taken first
  # Intent: confirmed
  # Note: An album is the library grid narrowed to the album's photos, so the grid's layout settings apply inside an album too (photos-library.md). An album has no order of its own.
  Given the member's album "Beach" holds photos taken on three different days
  When the member opens "Beach"
  Then the album shows the photos in the same order as the library, the most recently taken first
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-014] A member who opens an empty album is told how to fill it
  # Intent: confirmed
  Given the member's album "Beach" holds no photos
  When the member opens "Beach"
  Then the album says "This album is empty. Select photos in the library and choose "Add to album…"."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-015] A member who adds a photo already in the library still finds it in its albums
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "adding photos to albums > keeps a photo in its album after the member adds the same file again (PHOTOS-SHARE-015)"
  # Coverage: partial. The test adds the file with "Add Photo" on a computer; no test adds it with "Upload Photo" in cloud Photos.
  # Note: Photos also says that nothing was added (PHOTOS-IMPORT-003 in photos-import-and-processing.md).
  Given the member's album "Beach" holds "beach.jpg"
  When the member adds the same "beach.jpg" file again, with "Add Photo" on a computer or "Upload Photo" in cloud Photos
  Then the album "Beach" still shows "beach.jpg" and reads the same count as before
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-016] A member whose photo is already in 32 albums learns why it cannot join another
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "adding photos to albums > adds the photos that have room and says which photo is already in 32 albums (PHOTOS-SHARE-016)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer.
  # Note: The platform caps one key's values on one record at 32 (SHARED-059 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)).
  Given the member's photo "beach.jpg" belongs to 32 albums
  And the member's photo "dune.jpg" belongs to no album
  When the member selects both photos, presses "Add to album…", and picks the album "Extra"
  Then Photos says that "beach.jpg" is already in 32 albums, the most a photo can join
  And "Extra" shows "dune.jpg" but not "beach.jpg"
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-017] A member whose removal from an album fails is told so
  # Intent: unclear
  # Test: photos/__tests__/albums-in-the-cloud.test.tsx › "albums when cloud Photos is too busy to answer > says the photo could not be removed, and keeps it in the album (PHOTOS-SHARE-017)"
  Given the member has cloud Photos open on the album "Beach", which holds "a.jpg"
  And the deployment is too busy to answer at the moment
  When the member selects "a.jpg" and presses "Remove from album"
  Then Photos says that the photo could not be removed and that the member can try again
  And the album still shows "a.jpg"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-018] A member who adds one photo to two albums on two devices finds it in both
  # Intent: confirmed
  # Note: Each album keeps its own membership, so one addition never overwrites another (SHARED-057 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)).
  Given the member has the albums "Beach" and "Summer" on a computer and in cloud Photos
  And the member added "beach.jpg" to "Beach" on the computer while it had no network connection
  And the member added "beach.jpg" to "Summer" in cloud Photos
  And the computer has since reconnected and synced
  When the member reopens Photos on the computer and in cloud Photos
  Then "beach.jpg" appears in both "Beach" and "Summer" on each
```

### Deleting an album

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-019] A member deletes an album after confirming and still finds its photos in the library
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "deleting an album > takes the album off the Albums tab and keeps its photos in the library (PHOTOS-SHARE-019)"
  # Test: photos/e2e/photos-app.spec.ts › "a member renames an album, chooses its cover and deletes it (PHOTOS-SHARE-006, PHOTOS-SHARE-011, PHOTOS-SHARE-019)"
  # Test: photos/e2e-aws/photos-journey.test.ts › "tier-3 cloud journey: photos, on a real AWS account > cloud Photos renames an album, sets its cover and deletes it, and each change reaches the computer (PHOTOS-SHARE-006, PHOTOS-SHARE-011, PHOTOS-SHARE-019)"
  # Coverage: partial. The cloud journey checks what cloud Photos' routes answer and what reaches the computer, not the page of cloud Photos.
  # Note: Cancelling the question keeps the album.
  Given the member's album "Beach" holds three photos and has no public link
  When the member opens "Beach", presses "Delete album", and confirms "Delete the album "Beach"? The photos stay in your library."
  Then Photos returns to the Albums tab, which no longer lists "Beach"
  And the library still shows the three photos
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-092] A member whose deletion of an album fails keeps the album with its photos, and deletes it with a second press
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "deleting an album > keeps the album with its photos when the album cannot be marked deleted, and finishes on the next press (PHOTOS-SHARE-092)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer, whose routes meet the same answer.
  # Note: Photos stops the links first. When a link may stay live, Photos asks first (PHOTOS-SHARE-074).
  Given the member has the album "Beach" open in cloud Photos, with three photos and a public link
  And the cloud is too busy to save a change
  When the member presses "Delete album" and confirms
  Then Photos says "The album couldn't be deleted."
  And the album still shows its three photos, and has no public link
  When the cloud answers again, and the member presses "Delete album" and confirms
  Then the Albums tab no longer lists "Beach"
  And the library still shows the three photos
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-093] A member whose deletion of an album stops halfway finds the album gone, with nothing left to share
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "deleting an album > takes the album away when its photos could not leave it (PHOTOS-SHARE-093)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer, whose routes meet the same answer.
  # Note: The photos keep the label of the deleted album, which counts toward the 32 albums that a photo may join (STA-379).
  Given the member has the album "Beach" open in cloud Photos, with three photos and a public link
  And the cloud saves the deletion and is then too busy to take the photos out of the album
  When the member presses "Delete album" and confirms
  Then the Albums tab no longer lists "Beach", also after a reload
  And Photos offers no "Public link…" for "Beach"
  And the link's address, opened more than a minute later, shows "This link does not exist or was turned off."
  And the library still shows the three photos
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-095] A member who renames an album that another device deleted does not bring the album back
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "two devices that change one album > never bring back an album that one of them deleted (PHOTOS-SHARE-095)"
  Given the member has the album "Beach" open in cloud Photos on a tablet
  And the member then deleted "Beach" in cloud Photos on a laptop
  When the member renames the album to "Beach 2026" on the tablet and reloads both pages
  Then neither Albums tab lists "Beach" or "Beach 2026"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-020] A member who deletes a shared album is warned that its link stops, and finds the link stopped
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "deleting an album > warns that the link stops, and stops it (PHOTOS-SHARE-020)"
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  # Note: The edge cache can answer a stopped link for up to a minute (SHARED-177 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)). Photos stops the link before it deletes the album.
  Given the member's album "Beach" has a public link
  And the member's Photos can reach the cloud
  When the member opens "Beach", presses "Delete album", and confirms "Delete the album "Beach"? The photos stay in your library. Its public link stops working too."
  Then the Albums tab no longer lists "Beach"
  And the link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-072] A member who deletes an album whose link another device made is warned that the link stops, and finds it stopped
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album > warns about a link made on another device since the page opened, and stops it (PHOTOS-SHARE-072)"
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  Given the member has web Photos open
  And the member then made a link to the album "Beach" on the phone
  When the member opens "Beach" in web Photos, presses "Delete album", and confirms "Delete the album "Beach"? The photos stay in your library. Its public link stops working too."
  Then the Albums tab no longer lists "Beach"
  And the link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-073] A member who deletes an album that got two links finds both stopped
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album > stops both links of an album that got two (PHOTOS-SHARE-073)"
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  Given the member made a link to the album "Beach" in web Photos and another one on the phone, before either showed the other's link
  When the member deletes "Beach" in web Photos and confirms
  Then the Albums tab no longer lists "Beach"
  And each link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@local @cloud @mobile
Scenario: [PHOTOS-SHARE-080] A member who deletes an album whose link expired reads nothing about a link
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album > says nothing of a link that expired, which opens for nobody, and stops it (PHOTOS-SHARE-080)"
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › says nothing of a link that expired, which opens for nobody, and stops it (PHOTOS-SHARE-080)"
  # Note: An expired link opens for nobody (PHOTOS-SHARE-057), so the question of PHOTOS-SHARE-020 would be wrong here.
  Given the member's link to the album "Beach" expired yesterday
  When the member opens "Beach" and presses "Delete album"
  Then Photos asks "Delete the album "Beach"? The photos stay in your library." and says nothing about a link
  When the member confirms
  Then the Albums tab no longer lists "Beach"
  And "Beach" has no link
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-077] A member who deletes an album right after pressing "Create link" leaves no link behind
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album while other requests are on their way > stops a link whose creation was still on its way (PHOTOS-SHARE-077)"
  Given the member pressed "Create link" for the album "Beach" in web Photos on a slow connection and closed the link dialog
  When the member deletes "Beach" and confirms, and the request for the link then reaches the cloud
  Then the Albums tab no longer lists "Beach"
  And "Beach" has no link
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-074] A member who deletes an album while the cloud is busy chooses between keeping the album and a link that may stay live
  # Intent: confirmed
  # Suboptimal: Photos should delete the album without the second question, and stop the link later in the background (STA-266).
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album > asks whether to delete while the cloud is busy, and keeps the album on no (PHOTOS-SHARE-074)"
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album > deletes the album on yes while the cloud is busy (PHOTOS-SHARE-074)"
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album while other requests are on their way > asks when the cloud does not list the links in time (PHOTOS-SHARE-074)"
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album while other requests are on their way > asks when the cloud does not stop a link in time (PHOTOS-SHARE-074)"
  # Coverage: partial. The tests run Photos on a computer over a fake cloud's links; no test opens the link's address.
  # Note: A computer that cannot reach the cloud is PHOTOS-SHARE-021, and PHOTOS-SHARE-083 once Photos knows of the link. Cloud Photos keeps its albums in the cloud, so a cloud too busy to delete the album itself keeps it, and Photos says so.
  Given the member's album "Beach" has a public link
  And the member's Photos reaches the cloud, and the cloud turns requests about links away because it is busy
  When the member opens "Beach" in web Photos, presses "Delete album", and confirms
  Then Photos asks "Delete anyway?" and says "A public link to "Beach" may stay live."
  When the member presses "Keep album"
  Then the Albums tab still lists "Beach"
  And the link's address still shows "Beach"
  When the member deletes "Beach" again and answers "Delete anyway?" with "Delete album"
  Then the Albums tab no longer lists "Beach"
```

```gherkin
@local @mobile
Scenario: [PHOTOS-SHARE-083] A member who deletes an album after the device lost its connection chooses between keeping the album and a link that Photos knows
  # Intent: confirmed
  # Suboptimal: Photos should delete the album without the second question, and stop the link once the device reaches the cloud again (STA-266).
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album on a computer that lost the cloud after Photos learned of its link > asks when the page made the link and could not read the links since"
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › asks when the connection drops and Photos knows of a link, and deletes on yes"
  # Coverage: partial. No test renders the question on a computer without a connection.
  # Note: A device that knows of no link deletes the album without the question (PHOTOS-SHARE-021, PHOTOS-MOB-112 in photos-mobile.md).
  Given the member made a public link to the album "Beach" on this device, and Photos is still open
  And the device then lost its network connection
  When the member deletes "Beach" and confirms
  Then Photos asks "Delete anyway?" and says "A public link to "Beach" may stay live."
  When the member presses "Delete album"
  Then the Albums tab no longer lists "Beach"
```

```gherkin
@local
Scenario: [PHOTOS-SHARE-021] A member who deletes a shared album on a computer that cannot reach the cloud does not leave the link showing to visitors
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "deleting an album > stops the album's link once the computer reaches the cloud again (PHOTOS-SHARE-021)"
  # Coverage: partial. A fake cloud records whether Photos stops the link; no test opens the link's address after the computer reconnects.
  Given the member's album "Beach" has a public link
  And the member's computer has no network connection
  When the member deletes "Beach" in Photos on the computer and confirms
  Then the Albums tab no longer lists "Beach"
  And once the computer reaches the cloud again, the link's address shows "This link does not exist or was turned off."
```

### Albums across devices and reloads

```gherkin
@local
Scenario: [PHOTOS-SHARE-022] A member makes and fills an album on a computer with no network connection
  # Intent: confirmed
  # Note: Photos keeps albums with the library on the computer and syncs them once the computer is back online. Public links still need the cloud (PHOTOS-SHARE-042).
  Given the member has Photos open on a computer with no network connection
  When the member makes the album "Trip" and adds two photos to it
  Then "Trip" shows both photos and reads "2 photos"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-023] A member finds an album made on the computer in cloud Photos after the computer synced
  # Intent: confirmed
  # Note: The photos' previews must also have reached the cloud for the album's cover to show. The same holds the other way, from cloud Photos to the computer.
  Given the member made the album "Trip" with two photos in Photos on a computer
  And the computer has since synced with the cloud
  When the member opens cloud Photos and its Albums tab
  Then the tab shows "Trip" with "2 photos"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-024] A member finds an album deleted on one device gone on the other after reopening Photos
  # Intent: confirmed
  # Note: Photos keeps a record that the album was deleted, so a device that syncs later learns that the album is gone instead of bringing it back.
  Given the member deleted the album "Trip" in cloud Photos
  And the member's computer has since synced with the cloud
  When the member reopens Photos on the computer and opens its Albums tab
  Then the tab no longer lists "Trip"
  And the library on the computer still shows the album's photos
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-025] A member with Photos open sees an album change made on another device without reloading
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "albums across devices and reloads > shows a photo added to the open album on another device without a reload (PHOTOS-SHARE-025)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer. The test stands in for the sync with the local data server's change event.
  Given the member has Photos open on a computer, showing the album "Trip"
  And the member added "sunset.jpg" to "Trip" in cloud Photos
  And the computer has since synced with the cloud
  When the member keeps looking at "Trip" on the computer
  Then "sunset.jpg" appears in "Trip" without a reload
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-026] A member who reloads the page inside an album comes back to the same album
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "albums across devices and reloads > opens the same album again after the member reloads the page (PHOTOS-SHARE-026)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer.
  Given the member has the album "Trip" open in Photos
  When the member reloads the page
  Then Photos opens the album "Trip" again
```

## Public links from Photos

A public link lets anyone who holds its address see an album or one photo, without signing in. A visitor sees only display-size copies of the photos, never the originals. Photos keeps one link per album and one per photo, and each link carries a title that visitors see and a lifetime. The platform's rules for every public link, such as who may make one and what a visitor can reach, live in starkeep-core's [common-data.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md) › "Public links". Making or changing a link needs the cloud, so Photos on a computer needs the computer to be signed in and online.

### Opening the link dialog

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-027] A member opens an album's link dialog and reads that anyone with the link sees the album, including photos added later
  # Intent: confirmed
  # Note: "Cancel" closes the dialog without making a link, and so do a click outside the dialog and the Escape key.
  Given the member's album "Beach" has no public link
  And the member's Photos can reach the cloud
  When the member opens "Beach" and presses "Public link…"
  Then the dialog "Public link: Beach" says "Anyone with the link can see this album, including photos you add later."
  And the dialog offers "Title visitors see" filled with "Beach", and "Link expires after" set to "30 days"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-028] A member shares the photo open in the viewer as that photo alone
  # Intent: confirmed
  # Note: A photo's link shows that photo alone, never an album it belongs to.
  Given the member has "IMG_0042.jpg" open in the viewer
  When the member presses "Share link…" in the viewer
  Then the dialog "Public link: IMG_0042.jpg" opens over the viewer and says "Anyone with the link can see this photo."
  And "Title visitors see" holds "IMG_0042.jpg"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-029] A member who shares one selected photo gets that photo's own link dialog
  # Intent: confirmed
  Given the member has selected only "a.jpg" in the library
  When the member presses "Share link…" on the selection bar
  Then the selection ends
  And the dialog "Public link: a.jpg" opens for that photo alone, with no album made
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-030] A member who shares several selected photos names a new album first, and the link dialog opens for it
  # Intent: confirmed
  # Note: The "Share 3 photos" dialog explains "A public link shows an album. Name one for these photos, and the link dialog opens next." and lists no existing albums. A link always shows an album or one photo, never a loose selection.
  Given the member has selected three photos in the library
  When the member presses "Share link…" on the selection bar, types "Party" in the "Share 3 photos" dialog, and presses "Create album"
  Then Photos opens the album "Party", which reads "3 photos"
  And the dialog "Public link: Party" opens over the album
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-031] A member who presses Escape in a photo's link dialog returns to the photo in the viewer
  # Intent: confirmed
  Given the member opened the link dialog with "Share link…" in the viewer on "a.jpg"
  When the member presses the Escape key
  Then the dialog closes
  And the viewer still shows "a.jpg"
```

### Creating and managing a link

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-032] A member creates a link and copies its address
  # Intent: confirmed
  # Note: In cloud Photos the address is cloud Photos' own address followed by "/p/" and the link's code. The dialog's "Done" button closes it. Opening the address shows the album to anyone (PHOTOS-SHARE-047).
  Given the member has the link dialog of the album "Beach" open, with "Link expires after" at "30 days"
  When the member presses "Create link" and then "Copy"
  Then the dialog shows the link's address and "Expires" with the date 30 days from today, in the member's own time zone
  And the "Copy" button reads "Copied" for two seconds, and the member's clipboard holds the address
```

```gherkin
@local @cloud
Scenario Outline: [PHOTOS-SHARE-033] A member chooses a link's lifetime and reads when it expires
  # Intent: confirmed
  # Note: The dialog writes each date in the member's local time zone. The platform's lifetimes are SHARED-143 and SHARED-144 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md).
  Given the member has the link dialog of the album "Beach" open
  When the member picks "<choice>" under "Link expires after" and presses "Create link"
  Then the dialog reads "<expiry>"

  Examples:
    | choice        | expiry                                  |
    | 1 day         | Expires <tomorrow's date>               |
    | 7 days        | Expires <the date seven days from now>  |
    | 30 days       | Expires <the date 30 days from now>     |
    | 1 year        | Expires <the date 365 days from now>    |
    | Never expires | Never expires                           |
```

```gherkin
@local
Scenario: [PHOTOS-SHARE-034] A member who makes a link on a computer gets an address that opens in cloud Photos
  # Intent: confirmed
  # Note: The address never names the computer itself. The computer forwards every link request to the cloud with the computer's own sign-in (SHARED-150).
  Given the member's computer is signed in to the member's cloud
  When the member creates a link to the album "Beach" in Photos on the computer
  Then the dialog's address starts with the cloud's public address followed by "/apps/photos/p/"
  And the address shows the album in a browser on any other device
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-035] A member sees the "Public link" mark on albums whose link still opens
  # Intent: confirmed
  # Note: The mark's tooltip reads "Shared by public link". When Photos cannot reach the cloud, no album shows the mark.
  Given the member's album "Beach" has a link that expires next week
  And the member's album "Garden" has a link that expired yesterday
  And the member's album "Trip" has no link
  When the member opens the Albums tab
  Then only "Beach" shows the "Public link" mark
  And the heading of "Beach" shows the mark when the member opens it
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-036] A member changes a link's lifetime, counted from the change
  # Intent: confirmed
  # Note: The platform's rule is SHARED-146 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md).
  Given the member made a 7-day link to the album "Beach" five days ago
  When the member opens the link dialog and picks "7 days" under "Lifetime from now"
  Then the dialog reads "Expires" with the date seven days from today
  And the dialog shows the same address as before
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-037] A member brings an expired link back by choosing a new lifetime
  # Intent: confirmed
  # Note: An expired link keeps its address until the member stops it, so a visitor who kept the address sees the album again.
  Given the member's link to the album "Beach" expired yesterday
  When the member opens the link dialog and picks "30 days" under "Lifetime from now"
  Then the dialog reads "Expires" with the date 30 days from today, where it read "Expired" in red
  And the link's old address shows the album again
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-038] A member replaces a link after confirming, and the old address stops working
  # Intent: confirmed
  # Note: A photo's link asks "Replace the link? The current link stops working, and the photo is shared at a new one." The platform's rule is SHARED-147.
  Given the member's album "Beach" has a public link
  When the member opens the link dialog, presses "Replace link", and confirms "Replace the link? The current link stops working, and the album is shared at a new one."
  Then the dialog shows a new address with the same expiry
  And the old address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-039] A member stops sharing after confirming, and the album loses its mark
  # Intent: confirmed
  # Note: A page or photo a visitor already loaded can keep showing for up to an hour (SHARED-177).
  Given the member's album "Beach" has a public link
  When the member opens the link dialog, presses "Stop sharing", and confirms "Stop sharing? Anyone holding the link loses access."
  Then the dialog offers "Create link" again
  And "Beach" no longer shows the "Public link" mark
  And the old address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-071] A member who stops sharing an album that got two links ends both
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "an album that got two links > has none once the member stops sharing, the one this page never showed included (PHOTOS-SHARE-071)"
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  Given the member made a link to the album "Beach" in web Photos and another one on the phone, before either showed the other's link
  When the member opens the link dialog of "Beach" in web Photos, presses "Stop sharing", and confirms
  Then the dialog offers "Create link" again
  And each link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-078] A member who replaces the link of an album that got two links has one new address
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "an album that got two links > is left with one address after the member replaces the link (PHOTOS-SHARE-078)"
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  # Note: Photos on the phone follows the same rule.
  Given the member made a link to the album "Beach" in web Photos and another one on the phone, before either showed the other's link
  When the member opens the link dialog of "Beach" in web Photos, presses "Replace link", and confirms
  Then the dialog shows a new address
  And each old address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-079] A member whose "Create link" lost its answer in web Photos tries again and has one link
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "a link change while the cloud turns away the read before it > makes no second link beside one whose answer got lost (PHOTOS-SHARE-079)"
  # Coverage: partial. The test runs the link code without the dialog.
  # Note: Photos on the phone follows the same rule (PHOTOS-MOB-135 in photos-mobile.md).
  Given the member pressed "Create link" in the link dialog of the album "Beach", and the answer got lost after the cloud made the link
  And the cloud then turns some requests away because it is busy
  When the member presses "Create link" again, as often as it takes
  Then the dialog shows the link's address
  And "Beach" has no other link
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-081] A member finds a link made on the phone in web Photos
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "a link that the page has not seen yet > shows in the dialog when another device made it since the page opened (PHOTOS-SHARE-081)"
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "a link that the page has not seen yet > keeps the dialog from offering a new link until the cloud answered (PHOTOS-SHARE-081)"
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "a link that the page has not seen yet > keeps the dialog from offering a new link while a newer read still runs (PHOTOS-SHARE-081)"
  # Note: Photos on the phone does the same for a link made in web Photos (PHOTOS-MOB-129 in photos-mobile.md).
  Given the member has web Photos open, and then makes a link to the album "Beach" on the phone
  When the member opens the link dialog of "Beach" in web Photos, without reloading the page
  Then the dialog shows the same address and expiry as the phone
  And the dialog offers no "Create link"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-082] A member whose "Create link" lost its answer in web Photos sees the link in the dialog
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "a link that the page has not seen yet > shows in the dialog after the answer to its creation got lost (PHOTOS-SHARE-082)"
  # Note: A dialog that kept offering "Create link" would deny a link that visitors can open. PHOTOS-SHARE-079 covers a second press.
  Given the member has the link dialog of the album "Beach" open in web Photos
  And the answer to the member's next request gets lost after the cloud made the link, and Photos reaches the cloud again at once
  When the member presses "Create link"
  Then the dialog shows the link's address and offers no "Create link"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-075] A member who closes the link dialog before a stop fails is told that sharing may still be on
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "a stop that fails after the member closed the link dialog > tells the member that sharing may still be on (PHOTOS-SHARE-075)"
  Given the member's album "Beach" has a public link
  And the member's connection to the cloud is slow
  When the member presses "Stop sharing" in the link dialog of "Beach", confirms, and closes the dialog, and the connection then drops
  Then a message names "Beach" and says "Sharing may still be on."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-076] A member who closes the link dialog before a new link's answer gets lost is told that the link may not have been created
  # Intent: confirmed
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "a stop that fails after the member closed the link dialog > never says for certain that a link was not created, because its answer got lost (PHOTOS-SHARE-076)"
  Given the member has the link dialog of the album "Beach" open in web Photos
  And the connection to the cloud drops right after Photos sent the request for a link
  When the member presses "Create link" and closes the dialog
  Then a message names "Beach" and says "The link may not have been created."
  And the link dialog of "Beach", opened again once Photos reaches the cloud, shows the link
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-040] A member who renames a shared album keeps the link working
  # Intent: confirmed
  # Test: photos/__tests__/album-changes.test.tsx › "changing an album > keeps the album's link and its address after a rename (PHOTOS-SHARE-040)"
  # Coverage: partial. The test reads a fake cloud's links and the album's photos; no test opens the link's address.
  # Note: A link follows the album itself, not its name, so a rename never breaks a link. Visitors keep seeing the title the link was given (PHOTOS-SHARE-041).
  Given the member's album "Beach" has a public link
  When the member renames the album to "Beach 2026"
  Then the link's address still shows the album's photos
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-041] A member changes the title visitors see on an existing link
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "the public-link dialog > changes the title visitors see on an existing link and keeps its address (PHOTOS-SHARE-041)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer. A fake cloud records the link's title; no test opens the link's address.
  Given the member's album "Beach" has a public link titled "Beach"
  When the member opens the link dialog, changes "Title visitors see" to "Summer", and saves the change
  Then the link's address shows the title "Summer"
  And the address stays the same
```

### When links are unavailable

```gherkin
@local
Scenario: [PHOTOS-SHARE-042] A member on a computer that is not signed in is told links need the cloud, and how to sign in
  # Intent: confirmed
  # Note: Once the local operator signs the computer in from admin-web's This Machine card (ACCESS-062), "Try again" brings the dialog's "Create link" form. Albums keep working while links are unavailable.
  Given the member's computer has joined a cloud but is not signed in
  When the member opens the link dialog of the album "Beach"
  Then the dialog says "Public links need the cloud, and Photos cannot reach it right now."
  And the dialog shows "This machine is not signed in to the cloud yet — sign in from admin-web" and a "Try again" button
```

```gherkin
@local
Scenario: [PHOTOS-SHARE-043] A member on a computer with no cloud is told plainly that public links need one
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "the public-link dialog > tells a member whose computer never joined a cloud that links need one, with no Try again (PHOTOS-SHARE-043)"
  Given the member's computer has never joined a cloud
  When the member opens the link dialog of the album "Beach"
  Then the dialog says that public links need a Starkeep cloud, and that this computer is not connected to one
  And the dialog offers no "Try again" button
```

```gherkin
@local
Scenario: [PHOTOS-SHARE-044] A member whose Photos was never approved to publish is told whom to ask
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "the public-link dialog > tells a member whose Photos may not publish links to ask whoever manages the deployment (PHOTOS-SHARE-044)"
  # Note: A cloud operator who redeploys the current Photos to the cloud approves public links at that install. An album or photo that already has a link still shows it, so the member can stop it.
  Given the cloud operator installed Photos in the cloud from an older build that did not ask to publish public links
  And the member's computer, signed in to that cloud, runs a current Photos
  When the member opens the link dialog of the album "Beach" on the computer
  Then the dialog says that Photos may not publish public links on this deployment
  And the dialog tells the member to ask whoever manages the deployment to reinstall Photos and approve public links
```

### What the dialog promises

```gherkin
@local
Scenario: [PHOTOS-SHARE-045] A member making a link on a computer is told that photos added there appear after they sync
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "the public-link dialog > says that photos added on this computer appear in the link after they sync (PHOTOS-SHARE-045)"
  # Note: A visitor sees a photo only once its display-size copies have reached the cloud (SHARED-155).
  Given the member's computer is signed in to the member's cloud
  When the member opens the link dialog of the album "Beach" in Photos on the computer
  Then the dialog says "Photos added on this computer appear in the link after they sync."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-046] A member making a link is told that visitors can save the photos they see
  # Intent: unclear
  # Test: photos/__tests__/albums-on-a-computer.test.tsx › "the public-link dialog > says that visitors can save the photos they see (PHOTOS-SHARE-046)"
  # Coverage: partial. No test runs the scenario in cloud Photos; the test runs Photos on a computer.
  Given the member's album "Beach" has no public link
  When the member opens the link dialog of "Beach"
  Then the dialog says that visitors can save any photo they see, although the page offers no download button
```

## What a visitor sees

A link's address opens Photos' visitor page in the cloud. The page needs no sign-in and loads nothing of the signed-in app. The page shows the link's title and display-size copies of the photos, and never shows dates, captions, menus, or a download button. The page also asks search engines not to list it, and sends no referrer to other sites.

### An album's page

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-047] A visitor opens an album link without signing in and sees its title, item count, and photos
  # Intent: confirmed
  # Note: The photos appear newest taken first. What the page may reveal, and that it never reaches an original, is the platform's rule (SHARED-152 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)). On a phone-width screen the rows run edge to edge and are shorter.
  Given a member made a public link titled "Beach" to an album of 12 photos
  When a visitor opens the link's address in a browser that has never signed in to the deployment
  Then the page shows "Beach", "12 items", and the 12 photos in rows
  And the browser tab reads "Beach"
  And the page shows no sign-in prompt, dates, captions, or download button
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-048] A visitor opens a photo large, steps through the album with the arrow keys, and closes it
  # Intent: confirmed
  # Note: The large view also offers "‹" and "›" buttons and a "×" button, and a click beside the photo closes it. The first photo has no "‹" button, and the last has no "›" button.
  Given a visitor has an album link's page open
  When the visitor clicks the album's second photo, presses the right arrow key, and then presses Escape
  Then the second photo fills the screen, and the right arrow key shows the third photo in its place
  And Escape returns the visitor to the album's rows
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-049] A visitor plays a video from the album
  # Intent: confirmed
  # Note: A visitor receives the video's original only while the cloud holds no playable copy, and never while the original is archived (SHARED-153, SHARED-212 and SHARED-213 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)).
  Given a member's shared album holds a video whose playable copy is in the cloud
  When a visitor opens the album link and clicks the video, which shows a play mark
  Then the video's playable copy starts on its own, over its poster frame, with the browser's playback controls
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-050] A visitor sees "N+ items" while more of a large album loads on scrolling, then the exact count
  # Intent: confirmed
  # Note: The page loads 60 photos at a time, each time the visitor nears the end. An album above 2,000 photos is SHARED-159.
  Given a member made a public link to an album of 150 photos
  When a visitor opens the link
  Then the page reads "60+ items"
  And after the visitor scrolls to the end of the album, the page reads "150 items"
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-051] A visitor whose next photos of an album fail to load still gets the rest of the album
  # Intent: unclear
  # Test: photos/__tests__/public-album-page.test.tsx › "the next photos of an album when the connection drops > loads the rest of the album without a reload once the connection works (PHOTOS-SHARE-051)"
  # Coverage: partial. No test asserts the message the page shows when the next photos still fail after a short while.
  Given a visitor has the page of a 150-photo album open, reading "60+ items"
  And the visitor's network connection dropped for a moment as the next photos loaded
  When the visitor waits at the end of the shown photos once the connection works again
  Then the rest of the album loads without a reload
  And the page says that more photos could not be loaded only if they still fail after a short while
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-052] A visitor who keeps an album page open past an hour still sees its photos load
  # Intent: unclear
  # Test: photos/__tests__/public-album-page.test.tsx › "an album page open for more than an hour > still loads every photo the visitor reaches by scrolling or by opening it large (PHOTOS-SHARE-052)"
  Given a visitor opened an album link's page more than an hour ago and has not scrolled to its end
  When the visitor scrolls down or opens a photo large
  Then every photo the visitor reaches loads
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-053] A visitor of an album whose photos are all still uploading is told how many are on their way
  # Intent: unclear
  # Test: photos/__tests__/public-album-page.test.tsx › "an album whose photos are all still uploading > says how many photos are on their way, and to try again in a few minutes (PHOTOS-SHARE-053)"
  # Note: A photo appears once its display-size copies reach the cloud (SHARED-155).
  Given a member added five photos to a new album on a computer and made a public link to it
  And none of the photos' display-size copies has reached the cloud yet
  When a visitor opens the link
  Then the page says that five photos are still uploading, and to try again in a few minutes
```

### A photo's page

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-054] A visitor of a photo link sees the photo large under its title, with no grid and no close button
  # Intent: confirmed
  # Note: The platform's side of a record link is SHARED-161.
  Given a member made a public link titled "Sunset" to one photo
  When a visitor opens the link
  Then the photo fills the screen, with "Sunset" in the screen's upper left corner
  And the page shows no grid, no "×" button, and no arrows
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-055] A visitor of a photo link whose photo is still uploading is told to try again in a few minutes
  # Intent: confirmed
  # Note: The platform's side is SHARED-175.
  Given a member made a public link to a photo whose display-size copies have not reached the cloud yet
  When a visitor opens the link
  Then the page says "This photo is still uploading. Try again in a few minutes."
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-056] A visitor of a photo link whose photo was deleted is told the link shows nothing
  # Intent: confirmed
  # Note: The platform's side is SHARED-171.
  Given a member made a public link to a photo and then deleted the photo
  When a visitor opens the link
  Then the page says "This link no longer shows anything."
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-060] A visitor of a link to one video plays it at once
  # Intent: unclear
  # Note: Most browsers refuse to start a video with sound on a page the visitor has not yet clicked, and then show the poster frame with the playback controls. A click on a video in an album's page counts as such a click (PHOTOS-SHARE-049).
  Given a member made a public link to one video
  When a visitor opens the link
  Then the video's playable copy starts on its own, over its poster frame, with the browser's playback controls
```

### Links that do not open

```gherkin
@cloud
Scenario Outline: [PHOTOS-SHARE-057] A visitor of an expired, stopped, or unknown link reads why it does not open
  # Intent: confirmed
  # Note: The platform's answers are SHARED-170. A visitor never learns whether a link was stopped or never existed.
  Given a visitor holds <link>
  When the visitor opens it
  Then the page says "<message>"

  Examples:
    | link                                                          | message                                     |
    | a link past its expiry                                        | This link has expired.                      |
    | a link the member stopped, more than a minute ago             | This link does not exist or was turned off. |
    | a link whose album the member deleted, more than a minute ago | This link does not exist or was turned off. |
    | a well-formed address that no link ever had                   | This link does not exist or was turned off. |
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-058] A visitor of a malformed link address is told the link is not valid
  # Intent: confirmed
  Given a visitor holds a link address whose code lost its last characters when it was copied
  When the visitor opens it
  Then the page says "This link is not valid."
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-059] A visitor whose link page cannot load right now gets it once the connection works
  # Intent: unclear
  # Test: photos/__tests__/public-link-one-photo.test.tsx › "the visitor's page for one photo when the connection drops > tries again on its own and shows the photo once the connection works (PHOTOS-SHARE-059)"
  # Coverage: partial. No test asserts the message the page shows when it still cannot load after a short while.
  # Note: The same holds for an album's link.
  Given a visitor opens a member's public link to one photo
  And the visitor's network connection drops as the page loads
  When the visitor waits for the page
  Then the page tries again on its own and shows the photo once the connection works
  And the page says "This link could not be loaded. Try again in a moment." only if it still cannot load after a short while
```

### Link previews

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-061] A member who pastes an album link into a chat sees the album's title in the link preview
  # Intent: unclear
  # Test: photos/e2e-aws/photos-journey.test.ts › "tier-3 cloud journey: photos, on a real AWS account > a link preview of an album's public link names its title and shows one of its photos (PHOTOS-SHARE-061)"
  # Coverage: partial. No test checks the preview a chat app draws, nor that the preview's image is one of the album's photos rather than any image.
  # Note: A chat app keeps its own copy of the preview image, which outlives "Stop sharing".
  # Note: The test asserts this scenario as written. The open question that names this scenario recommends instead that the preview names the album and shows no photo; an answer that picks it rewrites this scenario and its test in one commit.
  Given the member made a public link titled "Beach" to an album
  When the member pastes the link's address into a chat app that shows link previews
  Then the preview names "Beach"
  And the preview shows one of the album's photos
```

## Letting someone view your photos

A member can let one other member of the same cloud look at the member's photos, videos, captions and albums, and change nothing. The member sends a link, and the other member accepts it. The platform's rules for a view, such as what it opens and how soon it ends, live in starkeep-core's [users-and-access.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md) › "Viewing another member's library" (ACCESS-590 to ACCESS-603). Only Photos in the browser at its cloud address offers the function.

### Sending and accepting the link

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-104] A member creates a link that lets one other person view the member's photos
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "sending and accepting the link > says what a view includes before a link exists, then shows a link for one person with its last day (PHOTOS-SHARE-104)"
  Given the member has Settings open in cloud Photos
  When the member chooses "Let someone view your photos"
  Then a dialog says "Includes captions, albums, scans and screenshots" before any link exists
  And after the member presses "Create link", the dialog shows a link that "Copy" puts on the clipboard
  And the dialog says that the link works for one person and until the date seven days from today
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-105] A signed-out member opens another member's link, signs in, and accepts
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "sending and accepting the link > asks before it opens anything, then shows the other member's photos under the address (PHOTOS-SHARE-105)"
  # Coverage: partial. The test puts the code away on the sign-in page and opens Photos after it. No test signs in through the managed login page.
  # Note: The link's code stands behind "#" in the address, and the browser sends that part to no server.
  Given another member sent the member a link to view the other member's photos
  And the member holds no session for cloud Photos
  When the member opens the link and signs in with the member's own account
  Then Photos asks whether the member wants to view the photos, and shows none of them yet
  And after the member presses "Accept", Photos shows the other member's photos under that member's email address
```

```gherkin
@cloud
Scenario Outline: [PHOTOS-SHARE-106] A member whose link cannot start a view reads why
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "sending and accepting the link > says why a link cannot start a view, and opens the own library (PHOTOS-SHARE-106)"
  # Coverage: partial. The test gives the cloud's two answers. The cloud's own tests decide which link gets which.
  Given the member is signed in to cloud Photos
  When the member opens and accepts <link>
  Then Photos says "<message>"
  And the member's own library opens as usual

  Examples:
    | link                                              | message                                                      |
    | a link that another member already accepted       | This link no longer works. It may have expired or been used. |
    | a link that is older than seven days              | This link no longer works. It may have expired or been used. |
    | the link that the member created for someone else | This is your own link. Send it to the other person.          |
```

### Looking at another member's photos

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-107] A member finds another member's photos in a place of their own
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "looking at another member's photos > keeps them out of the own library, and in a place of their own behind the address (PHOTOS-SHARE-107)"
  # Test: photos/e2e/library-views.spec.ts › "the place of its own › keeps the other photos out of the own library, and opens them behind the address (PHOTOS-SHARE-107)"
  Given the member accepted another member's link and never changed the setting "Other people's photos"
  When the member opens cloud Photos
  Then the library shows only the member's own photos
  And the other member's email address leads to a grid of the other member's photos and videos, the most recently taken first
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-108] A member sees another member's new photo appear, and a deleted one leave, without reloading
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "looking at another member's photos > brings a new photo and drops a deleted one within a minute (PHOTOS-SHARE-108)"
  # Coverage: partial. The test changes a stand-in for the cloud.
  Given the member has another member's photos open
  When the other member adds one photo and deletes another, and both changes reach the cloud
  Then within a minute the new photo appears and the deleted photo leaves the grid
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-109] A member reads the caption of another member's photo
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "looking at another member's photos > shows the caption as text (PHOTOS-SHARE-109)"
  # Test: photos/e2e/library-views.spec.ts › "the place of its own › shows a photo with its caption and without a control that changes it (PHOTOS-SHARE-109, PHOTOS-SHARE-111)"
  Given another member wrote the caption "Grandma's 80th" on a photo
  And the member may view the other member's photos
  When the member opens the photo
  Then "Grandma's 80th" shows under the photo as text, with no field to change it
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-110] A member sees another member's albums, without the deleted ones
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "looking at another member's photos > shows the albums without the deleted ones and without a word about links (PHOTOS-SHARE-110)"
  Given another member has the album "Beach" with three photos, one of them deleted since, and deleted the album "Old"
  And "Beach" has a public link
  And the member may view the other member's photos
  When the member opens the other member's albums
  Then "Beach" shows with two photos, and "Old" does not show
  And nothing tells the member that "Beach" has a public link
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-111] A member finds no control that changes another member's photo
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "looking at another member's photos > offers no control that changes a photo (PHOTOS-SHARE-111)"
  # Test: photos/e2e/library-views.spec.ts › "the place of its own › shows a photo with its caption and without a control that changes it (PHOTOS-SHARE-109, PHOTOS-SHARE-111)"
  Given the member may view another member's photos
  When the member opens one of the photos
  Then the viewer offers no delete, no caption field, no "Add to album", no "Share link…" and no crop
  And the photo's tile in the grid has no checkbox
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-121] A member sees a grey tile for another member's photo that has no smaller version yet
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "looking at another member's photos > never makes a missing size of another member's photo, and does so for an own one (PHOTOS-SHARE-121)"
  # Coverage: partial. No test reads the colour or the shape of the tile.
  # Note: Photos makes a missing smaller version only for the owner of the photo.
  Given another member's photo has no smaller version in the cloud
  And the member may view the other member's photos
  When the member scrolls to the photo
  Then the photo's place stays grey, in the photo's shape
  And the photos around it show as usual
```

### Other people's photos in the own timeline

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-112] A member puts another member's photos into the member's own timeline
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > stand there once the member chose so, with a mark, and the browser keeps the choice (PHOTOS-SHARE-112)"
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › takes the other photos in by the setting, marks them, and keeps the choice (PHOTOS-SHARE-112)"
  # Note: The browser keeps the choice, as it keeps the row height (PHOTOS-LIB-008).
  Given the member may view another member's photos
  When the member sets "Other people's photos" to "In my timeline" in Settings
  Then the library shows the photos of both members by the time they were taken, the most recent first
  And each photo of the other member carries a small mark, and the viewer shows the other member's email address
  And the choice holds the next time the member opens Photos in that browser
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-113] A member who scrolls a timeline of two libraries never sees a photo out of order
  # Intent: confirmed
  # Test: photos/__tests__/merged-timeline.test.ts › "one timeline from two libraries > shows the exact beginning of the whole timeline after every page, and loses no photo (PHOTOS-SHARE-113)"
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > come page by page, each once and in order (PHOTOS-SHARE-113)"
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › holds every photo once and in order, and none appears above one that the member passed (PHOTOS-SHARE-113)"
  Given the member shows another member's photos in the timeline
  And both libraries hold more photos than one page loads
  When the member scrolls to the oldest photo
  Then every photo of both libraries appeared once, by the time it was taken
  And no photo appeared above the ones the member had already passed
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-114] A member who holds the same photo as another member sees it once, as the member's own
  # Intent: confirmed
  # Test: photos/__tests__/merged-timeline.test.ts › "one timeline from two libraries > shows the same file once, as the own copy, at the place of the first copy (PHOTOS-SHARE-114)"
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > show the same photo once, with the own caption and controls (PHOTOS-SHARE-114)"
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › shows a photo of both libraries once, with the own caption and controls (PHOTOS-SHARE-114)"
  # Note: A copy that a messenger made smaller is another file, and shows as well.
  Given the member and another member hold the same photo file, and each wrote a caption
  And the member shows the other member's photos in the timeline
  When the member opens the photo
  Then the photo shows the member's own caption and the member's own controls
  And the timeline holds the photo once
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-115] A member's selection over a range leaves out another member's photos
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > stay out of a selection over a range (PHOTOS-SHARE-115)"
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › leaves the other photos out of a selection over a range (PHOTOS-SHARE-115)"
  Given the member shows another member's photos in the timeline
  When the member selects a range from one own photo to another, with the other member's photos between them
  Then only the member's own photos are selected
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-116] A member keeps the own timeline when another member's photos cannot load
  # Intent: confirmed
  # Test: photos/__tests__/merged-timeline.test.ts › "a library that does not answer > goes on below the photos of a late library, and loads from the own one (PHOTOS-SHARE-116)"
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > leave the own photos alone while they cannot load, and join once they can (PHOTOS-SHARE-116)"
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › goes on with the own photos while the other library stays silent, and joins later (PHOTOS-SHARE-116)"
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › shows a message about the other library at the top of the page (PHOTOS-SHARE-116, PHOTOS-SHARE-124)"
  Given the member shows another member's photos in the timeline
  And the other member's library does not answer
  When the member opens Photos
  Then the member's own photos show at once, and scrolling reaches the oldest one
  And Photos says "Photos of <email address> could not load"
  And the other member's photos join the timeline once their library answers, while the picture on the screen keeps its place
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-122] A member who opens Photos keeps the picture on the screen while another member's photos arrive
  # Intent: confirmed
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › keeps the picture on the screen in its place when the other photos arrive (PHOTOS-SHARE-122)"
  Given the member shows another member's photos in the timeline
  And the other member took photos after the member's newest one
  When the member opens Photos, and the other member's photos arrive after the member's own
  Then the picture on the screen keeps its place
  And the member scrolls up to the other member's newer photos
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-123] A member finds no control that changes another member's photo in the timeline
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > offer no control that writes, and get no missing size (PHOTOS-SHARE-123)"
  Given the member shows another member's photos in the timeline
  When the member opens one of the other member's photos
  Then the viewer offers no delete, no caption field, no "Share link…" and no crop
  And a step to one of the member's own photos brings these controls back
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-124] A member sees another member's photos leave the timeline when the view ends
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > leave the page with an open one of them when the view ends (PHOTOS-SHARE-124)"
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › lets the other photos go, and says so, when the view ends (PHOTOS-SHARE-124)"
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › shows a message about the other library at the top of the page (PHOTOS-SHARE-116, PHOTOS-SHARE-124)"
  # Coverage: partial. The page hears of the end from a stand-in for the cloud.
  Given the member shows another member's photos in the timeline, and has one of them open
  When the other member ends the view
  Then within three minutes the open photo closes, and the other member's photos leave the timeline
  And Photos says "Your view of <email address> has ended."
  And the member's own photos stay
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-127] A member who scrolls among another member's photos stays at that time when the view ends
  # Intent: confirmed
  # Test: photos/e2e/library-views.spec.ts › "the own timeline › goes on with the next own photo when the view ends among the other photos (PHOTOS-SHARE-127)"
  Given the member shows another member's photos in the timeline
  And the screen shows only photos that the other member took on one day
  When the other member ends the view
  Then the screen shows the member's own photos from before that day
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-125] A member finds another member's albums below the member's own
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > have their albums below the own ones, under the address, and stay out of the own albums (PHOTOS-SHARE-125)"
  Given the member shows another member's photos in the timeline
  And both members have albums
  When the member opens the Albums tab
  Then the other member's albums stand below the member's own, under the other member's email address
  And "Add to album…" offers only the member's own albums
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-126] A member takes another member's photos out of the timeline again
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "another member's photos in the own timeline > returns to the separate place, and leaves it for the timeline, by the setting alone (PHOTOS-SHARE-126)"
  Given the member shows another member's photos in the timeline
  When the member sets "Other people's photos" to "Separate" in Settings
  Then the library shows only the member's own photos
  And the other member's email address leads to the other member's photos
```

### Seeing and ending a view

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-117] A member sees who views the member's photos
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "seeing and ending a view > names each viewer and each waiting link in Settings (PHOTOS-SHARE-117)"
  Given one member accepted the member's link, and the member made a second link that nobody has accepted
  When the member opens Settings in cloud Photos
  Then Settings names the email address of the person who views the photos
  And Settings shows the waiting link with the date it expires, and offers to end each of the two
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-118] A member ends another member's view
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "seeing and ending a view > ends another member's view (PHOTOS-SHARE-118)"
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "seeing and ending a view > takes the photos away and says so once the other member ended the view (PHOTOS-SHARE-118)"
  # Coverage: partial. The page hears of the end from a stand-in for the cloud.
  Given another member has the member's photos open
  When the member ends the view in Settings
  Then Settings no longer names the other member
  And within three minutes the other member's page takes the photos away and says that the view has ended
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-119] A member stops viewing another member's photos
  # Intent: confirmed
  # Test: photos/__tests__/library-views-in-the-cloud.test.tsx › "seeing and ending a view > stops viewing from the open place, and shows the own library as it was (PHOTOS-SHARE-119)"
  Given the member may view another member's photos
  When the member ends the view in Settings
  Then the other member's photos leave the page, and the member's own library stays as it was
```

```gherkin
@local
Scenario: [PHOTOS-SHARE-120] A member on a computer finds no way to view another member's photos or to let someone view
  # Intent: confirmed
  # Test: photos/__tests__/library-views-on-a-computer.test.tsx › "shows only the own library on a computer, also behind the address or the link of a view (PHOTOS-SHARE-120)"
  Given the member lets another member view the member's photos, and views that member's photos in turn
  When the member opens Photos on a computer that is signed in to the cloud
  Then the library and the albums hold only the member's own
  And Settings offers neither "Let someone view your photos" nor "Other people's photos"
```

## Cloud-served Photos

In the cloud, Photos lives at the deployment's address under `/apps/photos`, and the member signs in to it as [photos-library.md](photos-library.md) describes. Cloud Photos shows the member's library from the cloud, makes the previews the screen needs ([photos-import-and-processing.md](photos-import-and-processing.md)), and offers albums and public links as Photos on a computer does. Face recognition runs only on a computer ([photos-people.md](photos-people.md)). How the platform hosts an app under its mount is CLOUD-RUN-039 and CLOUD-RUN-040 in starkeep-core's [cloud-runtime.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/cloud-runtime.md).

### Photos at its cloud address

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-062] A member uses every part of cloud Photos at its address under "/apps/photos"
  # Intent: confirmed
  # Note: Every call Photos' page makes to its own server goes under "/apps/photos". The visitor page's one call goes to the deployment's root instead, because the platform answers it (PHOTOS-SHARE-047). A signed-out visit to any page but a link's page leads to sign-in (ACCESS-028 in starkeep-core's users-and-access.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md)).
  Given the member is signed in to cloud Photos at the deployment's address followed by "/apps/photos"
  When the member opens the library, the Albums tab, an album, and the album's link dialog
  Then each screen shows the member's photos, albums, and links
  And no screen shows a "Not Found" answer or an empty result in place of the member's data
```

```gherkin
@cloud
Scenario Outline: [PHOTOS-SHARE-063] A member finds a change made in cloud Photos still there after a reload
  # Intent: confirmed
  # Note: Each change in cloud Photos is saved as the signed-in member, so it lands in the member's own library and syncs to the member's other devices. A request without a sign-in gets nothing (ACCESS-048). How captions and deleting work is photos-library.md's.
  Given the member is signed in to cloud Photos, whose library holds photos and the album "Beach"
  When the member <change>
  And the member reloads the page
  Then cloud Photos shows <result>

  Examples:
    | change                                                 | result                                   |
    | writes the caption "Harbour" in a photo's info panel   | the caption "Harbour" on that photo      |
    | deletes a photo from the viewer                        | the library without that photo           |
    | renames the album "Beach" to "Beach 2026"              | the album "Beach 2026"                   |
```

### An account that may not use Photos

A cloud operator can limit an account to chosen apps. The cloud then refuses the account's requests for the data of every other app.

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-099] A member whose account may not use Photos reads so in place of the library and the albums
  # Intent: confirmed
  # Test: photos/__tests__/photos-app-not-allowed.test.tsx › "an account that may not use Photos > reads the sentence in place of the library and the albums, and can still sign out (PHOTOS-SHARE-099)"
  # Coverage: partial. A stubbed answer stands in for the cloud's refusal.
  # Note: The sentence comes from the cloud's refusal. A new sign-in to Photos ends on the platform's page with the same sentence.
  Given the member is signed in to cloud Photos
  And the cloud operator limited the member's account to other apps
  When the member opens cloud Photos
  Then the page reads "This account cannot use Photos on this cloud." in place of the library
  And the Albums tab reads the same sentence
  And the page offers no upload
  And Settings still offers "Sign out"
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-100] A member who has Photos open when the cloud starts to refuse the account reads so without a reload
  # Intent: confirmed
  # Test: photos/__tests__/photos-app-not-allowed.test.tsx › "an account that may not use Photos > replaces the photos on an open page without a reload (PHOTOS-SHARE-100)"
  # Coverage: partial. The test moves the clock by one poll interval, and a stubbed answer stands in for the cloud's refusal.
  Given the member has cloud Photos open on the library
  And the cloud operator takes Photos away from the member's account
  When the cloud starts to refuse the account
  Then within a minute the page reads "This account cannot use Photos on this cloud." in place of the photos
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-101] A member whose account may use Photos again sees the library and the albums return without a reload
  # Intent: confirmed
  # Suboptimal: A page that was open or opened during the refusal can need a reload before its albums and its cover image show again.
  # Test: photos/__tests__/photos-app-not-allowed.test.tsx › "an account that may not use Photos > shows the library and the albums again without a reload (PHOTOS-SHARE-101)"
  # Coverage: partial. The test moves the clock by one poll interval, and a stubbed answer stands in for the cloud's refusal.
  Given cloud Photos reads "This account cannot use Photos on this cloud." on the member's screen
  And the cloud operator gives Photos back to the member's account
  When the cloud starts to answer the account again
  Then within a minute the page shows the member's library
  And the Albums tab shows the member's albums
```

### Photos still uploading from another device

A phone sends a photo's record to the cloud before the photo's files, and uploads the files afterward, the smallest first ([uploads-and-file-bytes.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md)). Cloud Photos leaves such a photo out of its grid until the first file it can show arrives, and then shows the photo without a reload. Cloud Photos waits for those files instead of trying to make them itself. The general tile states are PHOTOS-IMPORT-025 to PHOTOS-IMPORT-032 in [photos-import-and-processing.md](photos-import-and-processing.md).

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-064] A member sees a photo from the phone at a smaller size first, then sharp once the phone uploads the larger size
  # Intent: confirmed
  # Note: Cloud Photos does not make the larger size itself while the phone's copy is on its way. When the original has reached the cloud and no device made the size, cloud Photos makes it (PHOTOS-IMPORT-031).
  Given the member's phone has uploaded a photo's smallest preview but not the larger preview that the photo's tile needs
  When the member scrolls the photo into view in cloud Photos
  Then the tile shows the smallest preview at once
  And the tile switches to the larger preview once the phone has uploaded it, without a reload
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-065] A member does not see a phone photo in cloud Photos until the phone uploads one of its files
  # Intent: confirmed
  # Note: A blurred preview shows only while a file that exists is loading (PHOTOS-IMPORT-025). Cloud Photos keeps asking at a growing interval of up to one minute while its tab shows, and asks again as soon as a hidden tab shows. A photo that comes into view can hold an empty place for a moment before the grid closes the gap. A day with no other photos shows its heading for that moment.
  # Note: Coverage: Unit (`test`): `photos/__tests__/photos-app-waiting-photos.test.tsx` renders the app with a photo whose answer finds no file. E2e (`test:e2e`): `photos/e2e/photos-app.spec.ts` › "a photo whose files have not reached the computer" drives the same grid in local mode, with a record whose bytes are not on the computer. Aws (`test:aws`): `photos/e2e-aws/photos-journey.test.ts` › "the cloud grid leaves out a photo with no file, the viewer steps past it, and each file paints as it lands" drives cloud Photos with a photo whose record reached the cloud ahead of its files. The step passed on 2026-12-09 (aws, `42c1ff7`).
  Given the member's phone has sent a photo's details to the cloud, but none of its files yet
  When the member opens cloud Photos
  Then the grid does not show the photo, not even as a blurred preview
  And the grid shows the photo once the phone has uploaded one of its files, without a reload
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-066] A member does not see "Cannot be displayed" on a phone's HEIC photo whose previews are still uploading
  # Intent: confirmed
  # Note: Cloud Photos cannot read HEIC photos itself, so the HEIC original does not count as a file cloud Photos can show. A HEIC photo that no device made previews for shows "Cannot be displayed" (PHOTOS-IMPORT-036). The photo can hold an empty place for a moment, as in PHOTOS-SHARE-065.
  Given the member's phone made previews of a HEIC photo, and none of them has reached the cloud yet
  When the member opens cloud Photos
  Then the grid does not show the photo
  And the grid shows the phone's thumbnail once the phone has uploaded it, without a reload
```

```gherkin
@cloud
Scenario: [PHOTOS-SHARE-068] A member stepping through photos in cloud Photos skips a phone photo whose files have not reached the cloud
  # Intent: confirmed
  # Note: The viewer skips the photo as the grid leaves it out (PHOTOS-SHARE-065). A photo the member opens by a link stays open while its files are on their way. Stepping past the photos the grid has shown can land on such a photo, which shows its loading state.
  # Note: Coverage: Unit (`test`): `photos/__tests__/photos-app-waiting-photos.test.tsx` steps the viewer past a photo whose answer finds no file, and opens it by a link. E2e (`test:e2e`): `photos/e2e/photos-app.spec.ts` › "a photo whose files have not reached the computer" drives the same viewer in local mode. Aws (`test:aws`): `photos/e2e-aws/photos-journey.test.ts` › "the cloud grid leaves out a photo with no file, the viewer steps past it, and each file paints as it lands" steps the cloud viewer past such a photo in both directions. The step passed on 2026-12-09 (aws, `42c1ff7`).
  Given the member's phone has sent a photo's details to the cloud, but none of its files yet
  And cloud Photos shows the photos taken just before and just after that photo
  When the member opens the photo taken just after it and presses the right arrow key
  Then the viewer shows the photo taken just before it
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-069] A member whose album holds only photos still on their way sees the album's full count and no empty message
  # Intent: unclear
  # Note: The album's grid leaves the photos out as the library grid does (PHOTOS-SHARE-065). The album's card shows its cover once a photo in the album can show. On a computer, a photo is on its way until sync downloads a file for it (PHOTOS-MOBSYNC-026 in photos-mobile-sync.md).
  # Note: Coverage: Unit (`test`): `photos/__tests__/photos-app-waiting-photos.test.tsx` renders the app with an album whose photos all wait, and checks the card's count, the heading's count and the missing message. No test checks that the album shows a photo once its file arrives. No end-to-end test opens such an album.
  Given the member made the album "Beach" on the phone with two new photos
  And no file of either photo has reached the Photos the member has open yet
  When the member opens the Albums tab and then "Beach"
  Then the card of "Beach" on the Albums tab reads "2 photos"
  And the album's heading reads "2 photos", with no message under it
  And the album shows each photo once one of its files arrives, without a reload
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-070] A member whose photos are all still on their way sees no message that the library is empty
  # Intent: unclear
  # Note: The grid leaves the photos out (PHOTOS-SHARE-065), and "No photos yet" (PHOTOS-LIB-016 in photos-library.md) would be false. An album whose photos all wait follows the same rule (PHOTOS-SHARE-069).
  # Note: Coverage: Unit (`test`): `photos/__tests__/photos-app-waiting-photos.test.tsx` › "a library whose photos all wait for their files" checks that no message shows. No test checks that a photo shows once its file arrives in this state. No end-to-end test covers it.
  Given the member's only two photos were taken on the phone
  And no file of either photo has reached the Photos the member has open yet
  When the member opens Photos
  Then the library shows no message
  And the library shows each photo once one of its files arrives, without a reload
```

## Photos' log

```gherkin
@local
Scenario: [PHOTOS-SHARE-067] A local operator reading Photos' log on the computer sees each line stamped with local time and its UTC offset
  # Intent: confirmed
  # Note: The local data server stamps its log the same way, so the two logs read side by side. A line from Photos' background workers carries the stamp too, and a line never carries two stamps.
  Given the local operator started Photos from admin-web on a computer set to UTC−5
  When the local operator opens Photos' log file "~/.starkeep/pids/photos.log"
  Then each line Photos wrote starts with the computer's local time and its offset, such as "2026-11-24T14:05:00.123-05:00"
```
