# Photos on the phone: library, viewer, sign-in, and Settings

This file specifies how a member uses Photos on an Android phone: opening the app with or without signing in, the first run, access to the phone's photos, the library grid, the full-screen viewer, the info sheet, captions, deleting a photo, signing in and out, the Settings screen's Sync and Storage sections, sending photos to other apps, albums, and public links. Photos on the phone works offline and needs no sign-in for the photos the phone holds. Signing in buys sync with the member's deployment. Every scenario has the member as its actor.

The scenario conventions live in [README.md](README.md).

Related files:

- [photos-mobile-sync.md](photos-mobile-sync.md): what the phone imports from its camera roll, background sync, the phone's own previews, and large video imports
- [photos-library.md](photos-library.md): the web grid's order and the web viewer
- [photos-import-and-processing.md](photos-import-and-processing.md): the details read from each file, and the info rows the phone shares with the web
- [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md): how photos from the phone look in cloud Photos, and the album and link rules the phone shares with web Photos
- starkeep-core [users-and-access.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md): phone sign-in on the platform side, attested keys, and "Sign out all devices"
- starkeep-core [residency-and-stand-ins.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md): which sizes a phone keeps under its ceilings
- starkeep-core [common-data.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md): deletion, the trash window, and restore
- starkeep-core [sync.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md): photos and app rows reaching the member's other devices
- starkeep-core [uploads-and-file-bytes.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md): upload order, retries, and files awaiting upload

## Opening Photos on the phone

### Without signing in

```gherkin
@mobile
Scenario: [PHOTOS-MOB-001] A member opens Photos on a phone that never signed in and sees the phone's photos
  # Intent: confirmed
  # Note: A phone that never signs in is a whole library of its own. Settings offers "Sign in" for sync (PHOTOS-MOB-052).
  Given the member chose "Import without signing in" when Photos first ran on the phone
  And the phone has never signed in to a deployment
  When the member opens Photos on the phone
  Then Photos shows the phone's photos in the grid
  And Photos asks for no sign-in
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-002] A member opens Photos with no network connection and sees the library
  # Intent: confirmed
  # Note: Which sizes the phone can show offline is RESIDENCY-005 in starkeep-core's residency-and-stand-ins.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md).
  Given the member's phone signed in and synced the member's library earlier
  And the phone has no network connection
  When the member opens Photos on the phone
  Then Photos shows the member's photos in the grid with no error
```

### The first run

```gherkin
@mobile
Scenario: [PHOTOS-MOB-003] A member who opens Photos on a fresh phone is offered sign-in, with a way to import without it
  # Intent: confirmed
  Given the member installed Photos on a phone and has never opened it
  When the member opens Photos for the first time
  Then Photos reads "Sign in to sync this phone with your Starkeep library. The photos on this phone appear once your library arrives."
  And Photos offers "Sign in to Starkeep Cloud" and "Import without signing in"
  And Android does not yet ask for access to the phone's photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-004] A member who chooses "Import without signing in" is warned what importing first risks
  # Intent: confirmed
  Given Photos shows its first-run screen on the member's phone
  When the member chooses "Import without signing in"
  Then a dialog titled "Import without signing in?" reads "Sign in first if you have used Starkeep on another device or in an earlier install of this app. A phone that imports first and signs in later can bring back photos you deleted, and can overwrite details your other devices recorded."
  And the dialog offers "Cancel" and "Import"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-005] A member who confirms the import without signing in sees the phone's photos in the grid
  # Intent: confirmed
  Given the member's phone shows the dialog "Import without signing in?"
  And the phone's camera roll holds a few photos, all taken in the last two weeks
  When the member chooses "Import" and allows Photos to read the phone's photos when Android asks
  Then the grid shows the camera roll's photos
  And the first-run screen does not come back when the member reopens Photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-083] A member who cancels the warning finds nothing imported
  # Intent: confirmed
  Given the member's phone shows the dialog "Import without signing in?"
  When the member chooses "Cancel"
  Then the first-run screen stays, with no photos imported
  And Android does not ask for access to the phone's photos
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-006] A signed-in member on mobile data reads why the phone's own photos are not in the grid yet
  # Intent: confirmed
  # Note: On mobile data, automatic syncs bring the library's details and leave its files for Wi-Fi (photos-mobile-sync.md). "Sync now" brings both at once.
  Given the member signed in from the first-run screen on a fresh phone
  And the member's library has not arrived on the phone yet
  And the phone is on mobile data, not Wi-Fi
  When the member looks at the grid
  Then above the grid Photos reads "The photos on this phone appear once your library arrives from the cloud."
  And Photos offers "Sync now" and "Import without waiting"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-085] A member who taps "Sync now" in the notice sees the library start to arrive
  # Intent: confirmed
  Given the member's phone shows "The photos on this phone appear once your library arrives from the cloud." above the grid
  And the phone is on mobile data
  When the member taps "Sync now" in the notice
  Then the notice reads "Syncing your library. The photos on this phone appear once your library arrives." with a spinner in place of the button
  And photos from the member's other devices start to appear in the grid
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-086] A signed-in member sees the phone's own photos join the grid once the library arrives
  # Intent: confirmed
  # Note: A photo the member deleted on another device stays deleted, because the phone knows of the deletion before it imports. What an import brings in belongs to photos-mobile-sync.md.
  Given the member signed in from the first-run screen on a fresh phone whose camera roll holds a few photos, all taken in the last two weeks
  And a sync of the member's library is running on the phone
  When the member waits until the notice above the grid goes away, and allows Photos to read the phone's photos when Android asks
  Then the grid shows the camera roll's photos beside the photos from the member's other devices
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-007] A member who chooses "Import without waiting" is warned what importing early risks
  # Intent: unclear Q38
  Given the member's phone shows the notice that the photos on this phone appear once the library arrives
  When the member chooses "Import without waiting"
  Then a dialog titled "Import before your library arrives?" reads "Your library tells this phone which of its photos your other devices already hold, and which ones you deleted. Importing before it arrives can bring back photos you deleted, and can overwrite details your other devices recorded."
  And the dialog offers "Cancel" and "Import"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-084] A member who confirms the early import sees the phone's photos before the library arrives
  # Intent: confirmed
  Given the member's phone shows the dialog "Import before your library arrives?"
  And the phone's camera roll holds a few photos, all taken in the last two weeks
  When the member chooses "Import" and allows Photos to read the phone's photos when Android asks
  Then the grid shows the camera roll's photos
  And the notice above the grid goes away
```

### Access to the phone's photos

```gherkin
@mobile
Scenario: [PHOTOS-MOB-008] A member who refused photo access sees a prompt above the grid
  # Intent: confirmed
  # Note: Photos asks Android for access once each time it opens while Android still allows the question. Without the prompt a refusal would last until the next launch.
  Given the member refused when Android asked whether Photos may read the phone's photos
  And Android will still ask again
  When the member opens Photos again and refuses once more when Android asks
  Then above the grid Photos reads "Starkeep needs access to your photos to add them to your library."
  And the prompt offers "Allow access"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-087] A member who taps "Allow access" and allows it sees the prompt leave and the photos arrive
  # Intent: confirmed
  Given Photos shows "Starkeep needs access to your photos to add them to your library." above the grid
  And the phone's camera roll holds photos
  When the member taps "Allow access" and allows access when Android asks
  Then the prompt leaves the grid
  And the grid shows the camera roll's photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-009] A member whom Android no longer asks gets a button to the phone's settings
  # Intent: confirmed
  Given the member refused photo access for Photos until Android stopped asking
  When the member opens Photos
  Then the prompt above the grid offers "Open settings" in place of "Allow access"
  And Android does not ask for access when Photos opens
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-010] A member who allows access in the phone's settings sees the prompt leave on returning
  # Intent: confirmed
  Given Photos shows its photo access prompt with "Open settings"
  And the phone's camera roll holds photos
  When the member taps "Open settings", allows Photos to read photos in the phone's settings, and returns to Photos
  Then the prompt leaves the grid
  And the grid shows the camera roll's photos
```

## The library grid

```gherkin
@mobile
Scenario: [PHOTOS-MOB-011] A member sees the photos two to a row in square tiles, the most recently taken first
  # Intent: confirmed
  # Note: Each tile shows the middle of its photo, cropped to the square. The phone's grid follows the web's order, and photos with no date taken follow PHOTOS-LIB-005 in photos-library.md.
  Given the member's library holds "IMG_0001.jpg" taken on 20 November 2026, "IMG_0002.jpg" taken on 21 November, and "IMG_0003.jpg" taken on 22 November
  And the member holds the phone upright
  When the member opens Photos
  Then the first row shows "IMG_0003.jpg" and then "IMG_0002.jpg", and the second row shows "IMG_0001.jpg"
  And each photo sits in a square tile, the two tiles of a row filling the screen's width
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-012] A member who turns the phone sideways sees four tiles to a row across the whole screen
  # Intent: confirmed
  # Note: The menu, and so Settings, is reachable only with the phone upright.
  Given the member has Photos' grid open with the phone upright
  When the member turns the phone sideways
  Then each row of the grid holds four square tiles across the screen's width
  And the app bar and the phone's status and navigation bars hide, so only photos show
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-013] A member sees a video's tile marked with a play mark and the video's length
  # Intent: confirmed
  Given the member's library holds a video 42 seconds long
  When the member scrolls the video into view in the grid
  Then the video's tile carries the mark "▶ 0:42" in its corner
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-014] A member sees a video whose length is unknown marked "▶ video"
  # Intent: confirmed
  # Note: The phone never marks such a video "0:00", which would describe a broken file.
  Given the member's library holds a video whose length no device has measured yet
  When the member scrolls the video into view in the grid
  Then the video's tile carries the mark "▶ video" in its corner
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-015] A member sees a Motion Photo's tile marked "◉ motion"
  # Intent: confirmed
  Given the member's library holds a Motion Photo taken with the phone's camera
  When the member scrolls the photo into view in the grid
  Then the photo's tile carries the mark "◉ motion" in its corner
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-016] A member sees a blurred preview in a tile until the photo's picture loads
  # Intent: confirmed
  # Note: The web grid does the same (PHOTOS-IMPORT-025 in photos-import-and-processing.md).
  Given the member's library holds a photo whose picture has not loaded on the phone yet
  And the phone holds the photo's blurred preview, which arrives with the photo's details
  When the member scrolls the photo into view in the grid
  Then the tile shows a blurred version of the photo at once
  And the photo's picture replaces the blurred version when it loads
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-017] A member opens a photo whose files are not on the phone and sees it once it downloads
  # Intent: confirmed
  # Note: What the viewer shows while the photo downloads, and with no network connection, is PHOTOS-MOB-030.
  Given the member set the phone's photo ceiling to "None" in Settings
  And a photo from the member's computer reached the phone's library after that
  And the phone has a network connection
  When the member taps the photo's tile
  Then the viewer shows the photo once the size for the phone's screen downloads
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-018] A member learns what the mark on a tile with nothing on the phone means
  # Intent: unclear Q39
  # Test: photos-mobile/__ui_tests__/open-photo.test.tsx › "a photo from the member's computer with nothing on the phone › carries a cloud mark on its tile that says it opens with a network connection (PHOTOS-MOB-018)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-226
  # Fails with: photos-mobile/__ui_tests__/open-photo.test.tsx › "a photo from the member's computer with nothing on the phone › carries a cloud mark on its tile that says it opens with a network connection (PHOTOS-MOB-018)": Expected: ArrayContaining [StringMatching /\bcloud\b/i, StringMatching /\b(network|connection|online)\b/i], Received: ["◇"]
  # Defect: STA-226. The tile carries a bare "◇", and neither its text nor its label names the cloud or a network connection.
  Given the member set the phone's photo ceiling to "None" in Settings
  And a photo from the member's computer reached the phone's library after that
  When the member scrolls the photo into view in the grid
  Then the photo's tile carries a cloud mark that reads as "stored in the cloud, opens with a network connection"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-019] A member with an empty library reads "No photos yet."
  # Intent: confirmed
  # Note: Until the library's first read finishes, the grid reads "Loading…" instead.
  Given the member chose "Import without signing in" when Photos first ran on the phone
  And the phone's camera roll holds no photos
  When the member opens Photos
  Then the grid reads "No photos yet."
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-020] A member who scrolls to the end of the loaded photos sees more load
  # Intent: confirmed
  Given the member's library on the phone holds 500 photos
  When the member scrolls down past the photos Photos first showed
  Then a spinner shows below the last tile while more photos load
  And the next photos appear below, in the grid's order, until the member reaches the library's oldest photo
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-021] A member who pulls down on the grid sees a photo just taken with the camera appear
  # Intent: confirmed
  # Note: The pull also syncs under the phone's automatic rules, which belong to photos-mobile-sync.md.
  Given the member has Photos open on the phone
  And the member took a photo with the phone's camera app a moment ago, and the grid does not show it yet
  When the member pulls down on the grid
  Then the new photo appears at the top of the grid
```

## The viewer

### Opening and closing

```gherkin
@mobile
Scenario: [PHOTOS-MOB-022] A member taps a photo and sees it full screen with a back arrow and an info button
  # Intent: confirmed
  # Note: A Motion Photo's footer also holds the "Motion" control (PHOTOS-MOB-035). Nothing draws over a still photo.
  Given the member has Photos' grid open with the phone upright
  When the member taps a photo's tile
  Then the photo fills the space between a top bar and a footer, on black, in the middle of the screen
  And the top bar holds a back arrow, and the footer holds the info button
```

```gherkin
@mobile
Scenario Outline: [PHOTOS-MOB-023] A member closes the viewer with the back arrow or Android Back and sees the grid where it was
  # Intent: confirmed
  Given the member scrolled down the grid and opened a photo
  When the member <closes>
  Then the viewer closes and the grid shows the same photos it showed before the member opened the photo

  Examples:
    | closes                             |
    | taps the viewer's back arrow       |
    | presses the phone's Back button    |
```

### Moving between photos

```gherkin
@mobile
Scenario: [PHOTOS-MOB-024] A member swipes to the next and the previous photo in the grid's order
  # Intent: confirmed
  Given the member opened "IMG_0002.jpg", which sits between "IMG_0003.jpg" and "IMG_0001.jpg" in the grid
  When the member swipes left, and then swipes right twice
  Then the viewer shows "IMG_0001.jpg" after the first swipe, "IMG_0002.jpg" after the second, and "IMG_0003.jpg" after the third
  And each photo follows the member's finger during the swipe
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-025] A member who swipes near the end of the loaded photos keeps going into the rest of the library
  # Intent: confirmed
  Given the member's library on the phone holds 500 photos
  And the member opened the last photo the grid has loaded
  When the member keeps swiping left
  Then the viewer moves on to older photos the grid had not loaded, until it reaches the library's oldest photo
```

### The picture

```gherkin
@mobile
Scenario: [PHOTOS-MOB-026] A member taps the photo to hide the controls and taps again to bring them back, and the photo stays in place
  # Intent: confirmed
  # Note: The choice holds while the member swipes to other photos and turns the phone. Opening the viewer again starts with the controls showing.
  Given the member has a still photo open in the viewer with the phone upright
  When the member taps the photo, and then taps it again
  Then after the first tap only the photo shows on black, at the same size and in the same place
  And after the second tap the back arrow and the info button show again
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-027] A member who turns the phone sideways sees the photo fill the screen with only a back arrow
  # Intent: confirmed
  # Note: The info button and the "Motion" control show only with the phone upright.
  Given the member has a photo open in the viewer with the phone upright
  When the member turns the phone sideways
  Then the photo fills the whole screen, with the phone's status and navigation bars hidden
  And the only control is a back arrow at the top left, over the photo
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-028] A member who opens a photo on the phone never sees a blank screen before it sharpens
  # Intent: confirmed
  # Note: The web viewer does the same (PHOTOS-LIB-046 in photos-library.md).
  Given the member's phone holds the photo's grid size and a larger size for the screen
  When the member taps the photo's tile
  Then the viewer shows the photo at once, never a blank screen
  And the photo sharpens in place, with no flash, once the larger size draws
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-029] A member whose photo does not draw within two seconds reads "Having trouble loading this photo"
  # Intent: confirmed
  # Note: A size that fails to decode outright shows the note at once. When a smaller size already drew, the viewer keeps showing that size and shows no note.
  Given the member's phone holds only one size of a photo, and the phone cannot draw that size
  When the member opens the photo in the viewer
  Then the viewer reads "Having trouble loading this photo" no more than two seconds later
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-030] A member who opens a photo with nothing on the phone and no network connection learns why it does not show
  # Intent: unclear Q40
  # Test: photos-mobile/__ui_tests__/open-photo.test.tsx › "a photo from the member's computer with nothing on the phone › says the photo is not on the phone and to connect to a network, when the phone has no network connection (PHOTOS-MOB-030)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-227
  # Fails with: photos-mobile/__ui_tests__/open-photo.test.tsx › "a photo from the member's computer with nothing on the phone › says the photo is not on the phone and to connect to a network, when the phone has no network connection (PHOTOS-MOB-030)": Expected value: "This photo is not on this phone. Connect to a network to view it.", Received array: ["This record’s bytes are not on this device.", "Back", "Photo info"]
  # Defect: STA-227. The viewer reads "This record’s bytes are not on this device.", which names neither the photo nor the remedy.
  Given the member set the phone's photo ceiling to "None" in Settings
  And a photo from the member's computer reached the phone's library after that
  And the phone has no network connection
  When the member taps the photo's tile
  Then the viewer reads "This photo is not on this phone. Connect to a network to view it."
```

### Videos and Motion Photos

```gherkin
@mobile
Scenario: [PHOTOS-MOB-031] A member opens a video on a still frame, and the video plays only when the member taps play
  # Intent: confirmed
  Given the member's library holds a video
  When the member taps the video's tile
  Then the viewer shows a still frame from the video's first second with a play button over it
  And the video does not start until the member taps the play button
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-032] A member sees the back arrow and the info button hide while a video plays and return when it pauses
  # Intent: confirmed
  # Note: The phone's own controls play, pause, and scrub the video.
  Given the member started a video in the viewer
  When the member pauses the video with the phone's own video controls
  Then the back arrow and the info button, hidden while the video played, show again
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-033] A member plays a video whose files are not on the phone once it downloads
  # Intent: confirmed
  # Note: The phone downloads the smallest copy that fills the screen, and the original only for a video no device has made a smaller copy of. Playing a video needs the network by default (RESIDENCY-006 in starkeep-core's residency-and-stand-ins.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md)).
  Given the member's library holds a video from the member's computer whose copies are not on the phone
  And the phone has a network connection
  When the member opens the video and taps the play button
  Then the play button reads "Loading…" while the video downloads
  And the video then plays
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-034] A member who taps play on a video not on the phone with no network connection learns why it does not play
  # Intent: unclear Q41
  # Test: photos-mobile/__ui_tests__/open-photo.test.tsx › "a video from the member's computer whose copies are not on the phone › says the video needs a network connection to play, when the phone has no network connection (PHOTOS-MOB-034)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-228
  # Fails with: photos-mobile/__ui_tests__/open-photo.test.tsx › "a video from the member's computer whose copies are not on the phone › says the video needs a network connection to play, when the phone has no network connection (PHOTOS-MOB-034)": Expected value: StringMatching /\b(network|connection|online|offline|internet)\b/i, Received array: ["Back", "Play", "Photo info"]
  # Defect: STA-228. The play button shows again after the failed download, and the viewer says nothing about the network.
  Given the member's library holds a video from the member's computer whose copies are not on the phone
  And the phone has no network connection
  When the member opens the video and taps the play button
  Then the viewer reads that the video needs a network connection to play
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-035] A member plays a Motion Photo's movement with "Motion" and stops it with "Stop"
  # Intent: confirmed
  # Note: A swipe to another photo stops the movement too. A photo with no movement shows no "Motion" control.
  Given the member opened a Motion Photo in the viewer with the phone upright
  When the member taps "Motion" in the footer, and later taps "Stop"
  Then the photo moves after the first tap, and the control reads "Stop"
  And after the second tap the still photo shows again, and the control reads "Motion"
```

## Photo info

```gherkin
@mobile
Scenario Outline: [PHOTOS-MOB-036] A member closes the info sheet with its close button, a tap outside it, or Back
  # Intent: confirmed
  # Note: Which details the sheet lists, in which order, and which it leaves out are PHOTOS-IMPORT-021 and PHOTOS-IMPORT-024 in photos-import-and-processing.md.
  Given the member tapped the info button on a photo in the viewer, and the sheet titled "Photo info" covers the lower part of the screen
  When the member <closes>
  Then the sheet closes and the photo shows again in the viewer

  Examples:
    | closes                                  |
    | taps the sheet's close button           |
    | taps the photo above the sheet          |
    | presses the phone's Back button         |
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-037] A member reads the photo's type and content hash at the end of the info sheet
  # Intent: confirmed
  # Note: A file with no content hash shows no "Content hash" row. These two rows appear on the phone only.
  Given the member's library holds the JPEG photo "IMG_0042.jpg"
  When the member opens the photo's info sheet on the phone
  Then after the shared details the sheet lists "Type" as "image/jpeg" and "Content hash" with the photo's full hash
  And the member can select the hash to copy it
```

## Captions

```gherkin
@mobile
Scenario: [PHOTOS-MOB-038] A member sees a photo's caption over the bottom of the photo in the viewer
  # Intent: confirmed
  # Note: A caption longer than four lines shows its first four. The caption hides with the other controls when the member taps the photo (PHOTOS-MOB-026).
  Given the member's photo carries the caption "Lunch at the lake"
  When the member opens the photo in the viewer on the phone
  Then "Lunch at the lake" shows over the bottom of the photo, above the footer
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-039] A member adds a caption on the phone and sees it on the photo
  # Intent: confirmed
  # Note: The button reads "Saving…" while the caption saves. Once the member closes the sheet, the viewer shows the caption over the photo (PHOTOS-MOB-038). Captions are Photos' own data and sync like the app's other rows (SYNC-015 in starkeep-core's sync.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md)).
  Given the member's phone is signed in and has synced captions since signing in
  And the member has a photo with no caption open in the info sheet
  When the member taps "Edit caption", types "Lunch at the lake", and taps "Save"
  Then the sheet shows "Lunch at the lake" above the photo's details
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-040] A member who cancels an edit keeps the caption as it was
  # Intent: confirmed
  Given the member's photo carries the caption "Lunch at the lake"
  And the member tapped "Edit caption" in the photo's info sheet and typed "Dinner"
  When the member taps "Cancel"
  Then the sheet shows "Lunch at the lake"
  And the viewer still shows "Lunch at the lake" over the photo
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-041] A member who saves an empty caption sees the caption leave the photo
  # Intent: confirmed
  # Note: The web clears a caption the same way (PHOTOS-LIB-058 in photos-library.md).
  Given the member's phone is signed in and has synced captions since signing in
  And the member's photo carries the caption "Lunch at the lake"
  When the member taps "Edit caption", deletes all the text, and taps "Save"
  Then the sheet shows no caption above the photo's details
  And the viewer shows no caption over the photo
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-042] A member typing a caption on the phone sees how close the caption is to 2,000 characters
  # Intent: unclear Q42
  # Test: photos-mobile/__ui_tests__/viewer-caption.test.tsx › "a caption on a phone that is signed in and has synced captions › holds the first 2,000 characters of a longer paste and shows that none remain (PHOTOS-MOB-042)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-229
  # Fails with: photos-mobile/__ui_tests__/viewer-caption.test.tsx › "a caption on a phone that is signed in and has synced captions › holds the first 2,000 characters of a longer paste and shows that none remain (PHOTOS-MOB-042)": Expected value: StringMatching /\b0\b\D*\b(left|remain|remaining|remains)\b|\b2,?000\s*\/\s*2,?000\b/i, Received array: ["Photo info", "Cancel", "Save", "Filename", "PXL_6.jpg", "MIME type", "image/jpeg", "File size", "2.3 MB", "Type", …]
  # Defect: STA-229. The field stops at 2,000 characters, and no counter shows under it.
  Given the member's phone is signed in and has synced captions since signing in
  And the member tapped "Edit caption" in a photo's info sheet
  When the member pastes 2,500 characters into the caption field
  Then the field holds the first 2,000 characters
  And a counter under the field shows that no characters remain
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-043] A member whose phone has not yet synced captions reads why "Edit caption" is unavailable
  # Intent: confirmed
  Given the member signed the phone in a moment ago
  And the phone has had no network connection since the sign-in
  When the member opens a photo's info sheet
  Then "Edit caption" is greyed out and does nothing when tapped
  And the sheet reads "Captions can be edited once this phone has synced them."
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-044] A member on a phone that is not signed in captions a photo
  # Intent: unclear Q43
  # Test: photos-mobile/__ui_tests__/viewer-caption.test.tsx › "a caption on a phone that never signed in › shows a caption the member saved over the photo (PHOTOS-MOB-044)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-230
  # Fails with: photos-mobile/__ui_tests__/viewer-caption.test.tsx › "a caption on a phone that never signed in › shows a caption the member saved over the photo (PHOTOS-MOB-044)": Received element is not enabled: <View accessibilityLabel="Edit caption" accessibilityRole="button" accessibilityState={{"disabled": true}} accessible={true} />
  # Defect: STA-230. "Edit caption" is greyed out, and the sheet reads "Sign in to edit captions."
  Given the member chose "Import without signing in" when Photos first ran on the phone
  And the phone has never signed in to a deployment
  When the member opens a photo's info sheet, taps "Edit caption", types "Lunch at the lake", and taps "Save"
  Then the viewer shows "Lunch at the lake" over the photo
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-045] A member sees a caption saved on the phone over mobile data in cloud Photos
  # Intent: confirmed
  Given the member's phone is signed in and has synced captions since signing in
  And the phone is on mobile data, not Wi-Fi
  When the member saves the caption "Lunch at the lake" on a photo on the phone, and a minute later opens the same photo in cloud Photos
  Then cloud Photos shows "Lunch at the lake" on the photo
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-046] A member sees a caption written in cloud Photos on the phone after pulling down on the grid
  # Intent: confirmed
  Given the member's phone is signed in, has synced captions since signing in, and is on Wi-Fi
  And the member saved the caption "Lunch at the lake" on a photo in cloud Photos
  When the member pulls down on the grid on the phone, and then opens the photo
  Then the viewer shows "Lunch at the lake" over the photo
```

## Deleting a photo

```gherkin
@mobile
Scenario: [PHOTOS-MOB-047] A member deletes a photo from the info sheet after confirming, and the photo leaves the grid
  # Intent: confirmed
  # Note: The deletion reaches the member's other devices like any deletion (SHARED-107 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)). What the question says about restoring is PHOTOS-MOB-051.
  Given the member's library holds the photo "IMG_0042.jpg", which came from the member's computer
  And the member has the photo open in the viewer on the phone
  When the member taps "Delete" in the photo's info sheet, and taps "Delete" in the question titled "Delete IMG_0042.jpg?"
  Then the sheet and the viewer close
  And "IMG_0042.jpg" is gone from the grid
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-048] A member who cancels the phone's delete question keeps the photo
  # Intent: confirmed
  Given the member tapped "Delete" in the info sheet of the photo "IMG_0042.jpg"
  When the member taps "Cancel" in the question titled "Delete IMG_0042.jpg?"
  Then the info sheet stays open on the photo
  And the photo stays in the grid
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-049] A member who deletes a photo the phone took is asked by Android to move its file to the phone's trash
  # Intent: confirmed
  Given the member took the photo "PXL_20261120.jpg" with the phone's camera, and Photos on the phone shows it
  When the member deletes the photo from its info sheet and confirms the question
  Then the photo leaves Photos' grid
  And Android asks whether to move the photo's file to the phone's trash
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-050] A member who declines Android's request keeps the file in the camera roll, and the photo stays out of Photos
  # Intent: confirmed
  # Note: The question before the delete says that Android then asks about the phone's file.
  Given the member deleted the phone's own photo "PXL_20261120.jpg" in Photos
  And Android asks whether to move the photo's file to the phone's trash
  When the member declines Android's request, and later pulls down on Photos' grid
  Then the phone's gallery app still shows the photo
  And Photos' grid still does not show the photo
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-051] A member who deletes on the phone is told of a restore place the member can reach
  # Intent: unclear Q44
  # Note: The web's delete question has the same doubt (PHOTOS-LIB-065 in photos-library.md).
  Given the member uses Photos on the phone and in the cloud, and runs Drive on no computer
  When the member taps "Delete" in a photo's info sheet on the phone
  Then the question names a place where this member can restore the photo
```

## Signing in

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-052] A member signs the phone in from Settings and reads the cloud and the account there
  # Intent: confirmed
  # Note: The sign-in screen reads "Sync this phone with your cloud" and "Enter the cloud's address your admin sent. You sign in on your cloud's own page, in the browser." Photos never sees the password. The platform side of the sign-in is ACCESS-084 and ACCESS-087 in starkeep-core's users-and-access.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md).
  Given a cloud operator registered Photos for phones on the member's deployment
  And the member's cloud operator sent the address "https://d111111abcdef8.cloudfront.net"
  And the member's phone is not signed in
  When the member taps "Sign in" in Settings, types the address, taps "Sign in", and signs in on the deployment's sign-in page in the phone's browser
  Then Photos opens on the grid again
  And Settings reads "Signed in to d111111abcdef8.cloudfront.net as " followed by the member's email address
```

```gherkin
@mobile
Scenario Outline: [PHOTOS-MOB-053] A member who types an address Photos cannot use reads how to fix it
  # Intent: confirmed
  Given the member opened the sign-in screen from Settings
  When the member types "<address>" and taps "Sign in"
  Then the sign-in screen reads "<message>"
  And the phone's browser does not open

  Examples:
    | address                               | message                                                             |
    | d111111abcdef8.cloudfront.net         | Enter the cloud address your admin sent, starting with https://.   |
    | my cloud                              | Enter the cloud address your admin sent, starting with https://.   |
    | http://d111111abcdef8.cloudfront.net  | The cloud address must use https.                                   |
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-054] A member cannot tap "Sign in" until an address is typed
  # Intent: confirmed
  # Note: The button brightens once the member types an address.
  Given the member opened the sign-in screen from Settings
  When the member taps "Sign in" with the address field empty
  Then the dimmed "Sign in" button does nothing
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-055] A member who closes the sign-in page returns to the sign-in screen with no error
  # Intent: confirmed
  Given the member typed the deployment's address on the sign-in screen and tapped "Sign in"
  And the deployment's sign-in page is open in the phone's browser
  When the member closes the page without signing in
  Then Photos shows the sign-in screen again with the address still typed and no error
  And Settings still offers "Sign in"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-056] A member who chooses Cancel returns to Photos still signed out
  # Intent: confirmed
  Given the member opened the sign-in screen from Settings on a phone that is not signed in
  When the member taps "Cancel"
  Then Photos shows the grid with the phone's photos
  And Settings still offers "Sign in"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-057] A member who types the address of a site that is not a Starkeep cloud learns that it is not one
  # Intent: unclear Q45
  # Test: photos-mobile/__tests__/session.test.ts › "signing in > says that an address that is not a Starkeep cloud is not one, and asks the member to check it (PHOTOS-MOB-057)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-231
  # Fails with: photos-mobile/__tests__/session.test.ts › "signing in > says that an address that is not a Starkeep cloud is not one, and asks the member to check it (PHOTOS-MOB-057)": expected 'The cloud answered 404 when asked how to sign in' to match /^(?=[^]*\bnot a Starkeep\b)(?=[^]*\bcheck the address\b)/i
  # Defect: STA-231. The sign-in screen reads "The cloud answered 404 when asked how to sign in".
  # Coverage: partial. The test checks the refusal the sign-in returns, whose message the sign-in screen shows as it is, and does not render the screen.
  Given the member opened the sign-in screen from Settings
  When the member types "https://example.com" and taps "Sign in"
  Then the sign-in screen says in plain words that the address is not a Starkeep deployment and asks the member to check the address the cloud operator sent
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-058] A member who tries to sign in with no network connection learns that the phone is offline
  # Intent: unclear Q46
  # Test: photos-mobile/__tests__/session.test.ts › "signing in > says that the phone has no network connection, and that the member can try again once it does (PHOTOS-MOB-058)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-232
  # Fails with: photos-mobile/__tests__/session.test.ts › "signing in > says that the phone has no network connection, and that the member can try again once it does (PHOTOS-MOB-058)": expected 'fetch failed: Unable to resolve host "d1.cloudfront.net": No address associated with hostname' to match /^(?=[^]*\bno network connection\b)(?=[^]*\btry again\b)/i
  # Defect: STA-232. The sign-in screen shows the network library's raw error, such as "fetch failed: Unable to resolve host "d1.cloudfront.net": No address associated with hostname".
  # Coverage: partial. The test checks the refusal the sign-in returns, whose message the sign-in screen shows as it is, and does not render the screen.
  Given the member opened the sign-in screen from Settings
  And the phone has no network connection
  When the member types the deployment's address and taps "Sign in"
  Then the sign-in screen says that the phone has no network connection and that the member can try again once it does
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-059] A member on a deployment where Photos is not set up for phones learns whom to ask
  # Intent: unclear Q47
  # Test: photos-mobile/__tests__/session.test.ts › "signing in > says that Photos is not set up for phones on a deployment where no operator registered it, and that the operator can set it up (PHOTOS-MOB-059)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-233
  # Fails with: photos-mobile/__tests__/session.test.ts › "signing in > says that Photos is not set up for phones on a deployment where no operator registered it, and that the operator can set it up (PHOTOS-MOB-059)": expected { shown: false, message: 'Sign-in was cancelled' } to deeply equal { shown: true, message: StringMatching /^(?=[^]*\bnot set up for phones\b)(?=[^]*\boperator\b)/i }
  # Defect: STA-233. The managed login page ends on its error page, and closing it reads as a cancelled sign-in, so the member returns to the sign-in screen with no message.
  # Coverage: partial. The test checks the refusal the sign-in returns, whose message the sign-in screen shows as it is, and does not render the screen. A fake sign-in page stands in for the managed login page's error page.
  Given the member's deployment offers phone sign-in, but no cloud operator registered Photos for phones there
  When the member types the deployment's address on the sign-in screen and taps "Sign in"
  Then Photos says that Photos is not set up for phones on this deployment and that the member's cloud operator can set it up
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-060] A member on a deployment that predates phone sign-in learns whom to ask
  # Intent: unclear Q48
  # Test: photos-mobile/__tests__/session.test.ts › "signing in > says that a deployment that predates phone sign-in does not support it yet, and that the operator can update it (PHOTOS-MOB-060)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-234
  # Fails with: photos-mobile/__tests__/session.test.ts › "signing in > says that a deployment that predates phone sign-in does not support it yet, and that the operator can update it (PHOTOS-MOB-060)": expected [Function] to throw error matching /^(?=[^]*\bsign-in\b)(?=[^]*\boperator\b)(?=[^]*\bupdate\b)/i but got 'This cloud does not offer sign-in to mobile apps yet'
  # Defect: STA-234. The screen reads "This cloud does not offer sign-in to mobile apps yet", which names no next step.
  # Coverage: partial. The test checks the refusal the sign-in returns, whose message the sign-in screen shows as it is, and does not render the screen.
  Given the member's deployment runs a build from before phones could sign in
  When the member types the deployment's address on the sign-in screen and taps "Sign in"
  Then Photos says that this deployment does not support phone sign-in yet and that the member's cloud operator can update it
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-061] A member whose account has no library reads that a cloud operator must give it one, and stays signed out
  # Intent: confirmed
  # Note: The computer refuses such an account the same way (ACCESS-006 in starkeep-core's users-and-access.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md)).
  Given the member's account on the deployment has no cloud operator rights and does not belong to the data group
  When the member signs in on the phone with that account
  Then the sign-in screen reads "This account has no library to sync. Ask your admin to give it one."
  And Settings still offers "Sign in"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-088] A member whose account has cloud operator rights but sits outside the data group signs the phone in and syncs the member's own library
  # Intent: confirmed
  # Test: photos-mobile/__tests__/session.test.ts › "signing in > signs in an account with cloud operator rights outside the data group, and keeps its session (PHOTOS-MOB-088)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-235
  # Fails with: photos-mobile/__tests__/session.test.ts › "signing in > signs in an account with cloud operator rights outside the data group, and keeps its session (PHOTOS-MOB-088)": expected 'This account has no library to sync. Ask your admin to give it one.' to deeply equal { email: 'sam@example.com', userId: 'user-1' }
  # Defect: STA-235. The phone refuses the account with "This account has no library to sync. Ask your admin to give it one."
  # Coverage: partial. The test checks the phone's sign-in only. No test asserts the Settings line or that Photos shows the member's own library, and the deployment also refuses such an account's requests today.
  # Note: Every account with cloud operator rights holds a library of its own (ACCESS-004 in starkeep-core's users-and-access.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md)).
  Given the member's account has cloud operator rights and does not belong to the data group
  When the member signs the phone in to "https://d111111abcdef8.cloudfront.net" with that account
  Then Settings reads "Signed in to d111111abcdef8.cloudfront.net as " followed by the member's email address
  And Photos on the phone shows the photos of the member's own library
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-062] A member whose phone cannot prove it runs the genuine Photos app reads why, and stays signed out
  # Intent: confirmed
  # Note: A phone with an unlocked bootloader reports its operating system as unverified, and the deployment checks that before the lock state, so the member reads the operating-system reason. The other refusals of the phone's key are ACCESS-088 to ACCESS-090 in starkeep-core's users-and-access.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md), and each shows the deployment's own reason after the same opening words.
  Given the member's phone has an unlocked bootloader
  When the member signs in on the phone
  Then the sign-in screen reads "The cloud could not confirm this is Starkeep Photos: The device's operating system is not verified"
  And Settings still offers "Sign in"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-063] A member's first sign-in brings the photos the phone imported earlier into the member's cloud library
  # Intent: confirmed
  # Note: From then on the phone's library belongs to that member, and a sign-in with another account is PHOTOS-MOB-064. The computer does the same at its first sign-in (ACCESS-077 in starkeep-core's users-and-access.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md)).
  Given the member chose "Import without signing in" when Photos first ran on the phone, and the phone imported 20 photos
  When the member signs the phone in for the first time and leaves Photos open on Wi-Fi
  Then cloud Photos shows the 20 photos
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-064] A member who signs in as another account on a phone whose library belongs to someone else learns how to go on
  # Intent: unclear Q49
  # Test: photos-mobile/__ui_tests__/account-messages.test.tsx › "a phone whose library belongs to another member › says that the library belongs to another account, and names a step Photos offers to use the phone (PHOTOS-MOB-064)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-236
  # Fails with: photos-mobile/__ui_tests__/account-messages.test.tsx › "a phone whose library belongs to another member › says that the library belongs to another account, and names a step Photos offers to use the phone (PHOTOS-MOB-064)": Expected: {"message": …, "stepsTheMessageNames": ArrayContaining [Any<String>]}, Received: {"message": …, "stepsTheMessageNames": []}
  # Defect: STA-236. The screen reads "This phone's library belongs to another account. Sign in as that account, or reset this phone's library first.", and neither the sign-in screen nor Settings offers a way to reset the library.
  Given another member signed this phone in earlier and then signed it out
  When the member signs the phone in with the member's own account
  Then the sign-in screen says that this phone's library belongs to another account
  And the message names a step the member can take in Photos to use the phone
```

## Signing out and ended sign-ins

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-065] A member who taps "Sign out" once is asked to tap again
  # Intent: confirmed
  Given the member's phone is signed in and no sync is running
  When the member taps "Sign out" in Settings
  Then the line reads "Tap again to sign out. Syncing stops until you sign in again."
  And the phone stays signed in
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-089] A member who taps "Sign out" again is signed out and keeps every photo on the phone
  # Intent: confirmed
  # Note: The phone ends the sign-in at the deployment as soon as the deployment answers, at the next launch if it is offline.
  Given Settings reads "Tap again to sign out. Syncing stops until you sign in again."
  When the member taps that line
  Then Settings reads "Sign in with the Starkeep account your admin created to sync this phone's photos." with a "Sign in" button, and shows no Sync section
  And the grid still shows every photo the phone showed before
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-066] A member who taps "Sign out" while a sync runs signs out
  # Intent: unclear Q50
  # Test: photos-mobile/__ui_tests__/settings-screen.test.tsx › "a signed-in phone whose sync is running › stops the sync and signs out when the member taps Sign out twice (PHOTOS-MOB-066)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-237
  # Fails with: photos-mobile/__ui_tests__/settings-screen.test.tsx › "a signed-in phone whose sync is running › stops the sync and signs out when the member taps Sign out twice (PHOTOS-MOB-066)": Expected: {"offersSignIn": true, "signOuts": 1, "syncStopped": true}, Received: {"offersSignIn": false, "signOuts": 0, "syncStopped": false}
  # Defect: STA-237. "Sign out" does nothing while a sync runs, and nothing on screen says why.
  Given the member's phone is signed in and Settings shows "Syncing…"
  When the member taps "Sign out", and then taps the line again
  Then the sync stops and the phone signs out
  And Settings offers "Sign in"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-067] A member whose sign-in a cloud operator ended reads in plain words why syncing stopped
  # Intent: unclear Q51
  # Test: photos-mobile/__ui_tests__/account-messages.test.tsx › "a phone whose sign-in a cloud operator ended › says in Settings that the sign-in ended and that signing in again resumes syncing, with no error text from the sign-in service (PHOTOS-MOB-067)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-238
  # Fails with: photos-mobile/__ui_tests__/account-messages.test.tsx › "a phone whose sign-in a cloud operator ended › says in Settings that the sign-in ended and that signing in again resumes syncing, with no error text from the sign-in service (PHOTOS-MOB-067)": Expected: {"explains": true, "offersSignIn": true, "serviceText": []}, Received: {"explains": true, "offersSignIn": true, "serviceText": ["Your sign-in ended (Refresh Token has been revoked). Sign in again to keep syncing."]}
  # Defect: STA-238. Settings reads "Your sign-in ended (Refresh Token has been revoked). Sign in again to keep syncing.", with the sign-in service's own error text.
  # Coverage: partial. The test asks the token source for a token at once, where the open app's next sync asks for one within fifteen minutes.
  # Note: The sign-out itself is ACCESS-022 in starkeep-core's users-and-access.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md).
  Given a cloud operator chose "Sign out all devices" for the member
  And the member has kept Photos open on the phone, on Wi-Fi, for 20 minutes since
  When the member opens Settings
  Then Settings says that the member's sign-in ended and that signing in again resumes syncing, with no error text from the sign-in service
  And Settings offers "Sign in"
```

## Settings

### Opening Settings

```gherkin
@mobile
Scenario Outline: [PHOTOS-MOB-068] A member opens Settings from the menu and closes it with the back arrow or Android Back
  # Intent: confirmed
  # Note: Settings holds the Account, Sync, and Storage sections. The menu holds only "Settings".
  Given the member scrolled down the grid with the phone upright
  When the member taps the menu button, taps "Settings", and then <closes>
  Then Settings closes and the grid shows the same photos it showed before

  Examples:
    | closes                                 |
    | taps the back arrow in Settings' bar   |
    | presses the phone's Back button        |
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-069] A member on a phone that is not signed in sees no Sync section
  # Intent: confirmed
  Given the member's phone is not signed in
  When the member opens Settings
  Then Settings shows the Account and Storage sections and no Sync section
```

### Sync

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-070] A member taps "Sync now" and sees "Syncing…" until the sync ends
  # Intent: confirmed
  # Note: A sync that ends short of finishing names the reason under the button.
  Given the member's phone is signed in and on Wi-Fi
  When the member taps "Sync now" in Settings
  Then the button reads "Syncing…" and takes no taps while the sync runs
  And the button reads "Sync now" again once the sync ends
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-071] A member on Wi-Fi with Photos open sees waiting files upload without tapping anything
  # Intent: confirmed
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And 3 of the phone's files, 12 MB in all, wait to upload
  When the member opens Settings
  Then the Sync section reads "Uploading 3 files (12 MB)"
  And the line goes away once the files reach the cloud
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-072] A member on mobile data reads that the waiting files upload on Wi-Fi
  # Intent: confirmed
  Given the member's phone is signed in and on mobile data, with Photos open
  And 3 of the phone's files, 12 MB in all, wait to upload
  When the member opens Settings
  Then the Sync section reads "3 files (12 MB) to upload on Wi-Fi"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-073] A member on mobile data who taps "Sync now" sends the waiting files too
  # Intent: confirmed
  # Note: Automatic syncs in the background follow their own rules (photos-mobile-sync.md).
  Given the member's phone is signed in and on mobile data, with Photos open
  And Settings reads "3 files (12 MB) to upload on Wi-Fi"
  When the member taps "Sync now"
  Then the button reads "Syncing…" until the 3 files have uploaded
  And the line "3 files (12 MB) to upload on Wi-Fi" goes away
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-074] A member whose deployment is busy while files upload sees the uploads carry on with no alarm
  # Intent: unclear Q52
  # Test: photos-mobile/__tests__/mobile-node-sync.test.ts › "a deployment that is busy for a minute > says the phone is uploading its 3 files while the deployment turns uploads away, and clears once they reach the cloud (PHOTOS-MOB-074)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-239
  # Fails with: photos-mobile/__tests__/mobile-node-sync.test.ts › "a deployment that is busy for a minute > says the phone is uploading its 3 files while the deployment turns uploads away, and clears once they reach the cloud (PHOTOS-MOB-074)": expected { whileBusy: 'Waiting for the network to upload 3 files (12 MB)', afterwards: null } to deeply equal { whileBusy: 'Uploading 3 files (12 MB)', afterwards: null }
  # Defect: STA-239. The line reads "Waiting for the network to upload 3 files (12 MB)" while the deployment turns the uploads away, though the phone's network works.
  # Coverage: partial. The test reads the line from the node's uploader rather than from Settings, and a fake file route stands in for the deployment's presign and upload routes.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And 3 of the phone's files, 12 MB in all, wait to upload
  And the member's deployment is busy and turns away the phone's upload requests for a minute
  When the member opens Settings
  Then the Sync section reads "Uploading 3 files (12 MB)"
  And the line goes away once the deployment answers again and the files reach the cloud
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-075] A member reads how many photos the phone can no longer upload because they left the camera roll
  # Intent: confirmed
  # Note: What the member's other devices show for those photos is BYTES-011 in starkeep-core's uploads-and-file-bytes.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md).
  Given the member's phone is signed in
  And the member deleted 2 photos from the phone's camera roll with another app before their originals uploaded
  And no other file waits to upload
  When the member opens Settings
  Then the Sync section reads "2 missing from the camera roll"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-076] A member who taps "Sync now" with no network connection learns that the phone is offline
  # Intent: unclear Q53
  # Test: photos-mobile/__ui_tests__/settings-screen.test.tsx › "a signed-in phone with no network connection › says that the phone has no network connection and that syncing resumes once it does (PHOTOS-MOB-076)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-232
  # Fails with: photos-mobile/__ui_tests__/settings-screen.test.tsx › "a signed-in phone with no network connection › says that the phone has no network connection and that syncing resumes once it does (PHOTOS-MOB-076)": Expected value: StringMatching /^(?=.*\bno network connection\b)(?=.*\bresumes?\b)/i, Received array: ["Settings", "Account", "Signed in to d111111abcdef8.cloudfront.net as member@example.com.", "Sign out", "Sync", "Sync now", "Error: fetch failed: Unable to resolve host \"d111111abcdef8.cloudfront.net\": No address associated with hostname", "Storage"]
  # Defect: STA-232. The Sync section shows the network library's raw error, such as "Error: fetch failed: Unable to resolve host "d111111abcdef8.cloudfront.net": No address associated with hostname". Until the cloud has answered once since Photos opened, the section says "Photos cannot reach the cloud." instead.
  Given the member's phone is signed in
  And the phone has no network connection
  When the member taps "Sync now" in Settings
  Then the Sync section says that the phone has no network connection and that syncing resumes once it does
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-077] A member who taps "Sync now" while the deployment is busy sees the sync finish with no error
  # Intent: unclear Q54
  # Test: photos-mobile/__tests__/mobile-node-sync.test.ts › "a deployment that is busy for a minute > finishes a sync with no error once the deployment answers again (PHOTOS-MOB-077)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-240
  # Fails with: photos-mobile/__tests__/mobile-node-sync.test.ts › "a deployment that is busy for a minute > finishes a sync with no error once the deployment answers again (PHOTOS-MOB-077)": expected 'SyncError: /sync/exchange failed: 503 Service Unavailable {"message":"Service Unavailable"}' to match object { complete: true }
  # Defect: STA-240. The sync stops at the first refused request, and the Sync section shows "SyncError: /sync/exchange failed: 503 Service Unavailable" followed by the response's body. Until the cloud has answered once since Photos opened, the phone asks for the cloud's sync version three times within a few seconds, and then the section says "Photos cannot reach the cloud."
  # Coverage: partial. The test checks the node's sync, and no test asserts that the button reads "Syncing…" while the phone tries again.
  Given the member's phone is signed in and on Wi-Fi
  And the member's deployment is busy and turns away requests for a minute
  When the member taps "Sync now" in Settings
  Then the button reads "Syncing…" while the phone tries again quietly
  And the sync finishes with no error once the deployment answers
```

### Storage

```gherkin
@mobile
Scenario: [PHOTOS-MOB-078] A member reads how much the phone holds, by kind of file, largest first
  # Intent: confirmed
  # Note: A kind of file the phone holds none of is not listed. Files no preview can stand in for show as "Other files, kept on every device", and full-size files as "Photo originals" and "Video originals".
  Given the phone holds 1.2 GB of photo previews and 300 MB of video previews, and no other files from the library
  When the member opens Settings
  Then the Storage section reads "1.5 GB held on this device"
  And below it lists "Photo previews" with "1.2 GB" and then "Video previews" with "300 MB"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-079] A member sees the phone's photo and video ceilings, with the defaults chosen
  # Intent: confirmed
  # Note: The choices read as admin-web's "Sync-down ceilings" do on a computer. What each ceiling keeps on the phone is RESIDENCY-005 in starkeep-core's residency-and-stand-ins.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md).
  Given nobody changed the phone's ceilings
  And the member's library uses the default preview sizes
  When the member opens Settings
  Then under "Sync-down ceilings" the "Photos (default)" choices read "None", "320 px", "640 px", "1280 px", "2560 px", and "4272 px (canonical)", with "1280 px" chosen
  And the "Videos (default)" choices read "None", "2000 kbps", and "4800 kbps (canonical)", with "None" chosen
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-080] A member learns from Settings what a ceiling decides
  # Intent: unclear Q55
  # Test: photos-mobile/__ui_tests__/settings-screen.test.tsx › "the Storage section's ceilings › explain in one plain sentence what a ceiling decides (PHOTOS-MOB-080)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-241
  # Fails with: photos-mobile/__ui_tests__/settings-screen.test.tsx › "the Storage section's ceilings › explain in one plain sentence what a ceiling decides (PHOTOS-MOB-080)": Expected value: StringMatching /^(?=.*\boffline\b)(?=.*\blarger\b)(?=.*\bopens?\b)/i, Received array: ["Settings", "Account", "Sign in with the Starkeep account your admin created to sync this phone’s photos.", "Sign in", "Storage", "0 B held on this device", "Sync-down ceilings", "Photos (default)", "None", "320 px", …]
  # Defect: STA-241. The Storage section shows "Sync-down ceilings" and the choices with no explanation.
  Given nobody changed the phone's ceilings
  When the member opens Settings
  Then the Storage section explains in one plain sentence that the phone keeps every photo and video up to the chosen size for viewing offline, and fetches larger sizes when the member opens them
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-081] A member chooses another photo ceiling and finds it still chosen after reopening Photos
  # Intent: confirmed
  # Note: What the phone downloads after a raised ceiling is RESIDENCY-023 in starkeep-core's residency-and-stand-ins.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md).
  Given nobody changed the phone's ceilings
  When the member taps "2560 px" under "Photos (default)" in Settings, and later closes and reopens Photos
  Then Settings shows "2560 px" chosen under "Photos", without "(default)"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-082] A member who lowers the phone's photo ceiling can free the space the larger sizes took
  # Intent: unclear Q56
  # Test: photos-mobile/__ui_tests__/settings-screen.test.tsx › "the Storage section's ceilings › offer a way to free the space the larger previews take once the member lowers the photo ceiling (PHOTOS-MOB-082)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-242
  # Fails with: photos-mobile/__ui_tests__/settings-screen.test.tsx › "the Storage section's ceilings › offer a way to free the space the larger previews take once the member lowers the photo ceiling (PHOTOS-MOB-082)": Expected value: StringMatching /\b(free|remove|delete|clear)\b/i, Received array: ["Sign in", "None", "320 px", "640 px", "1280 px", "2560 px", "4272 px (canonical)", "2000 kbps", "4800 kbps (canonical)"]
  # Defect: STA-242. After the member chooses "1280 px", Settings offers no way to free space, so the phone keeps the 2560-pixel previews.
  # Note: The test asserts this scenario as written. Q56 recommends instead that the phone frees the space on its own; an answer that picks it rewrites this scenario, its test and the `# Defect:` text in one commit.
  Given the member chose "2560 px" under "Photos" in Settings, and the phone holds 2560-pixel previews of the library's photos
  When the member chooses "1280 px" under "Photos"
  Then Settings offers a way to free the space the 2560-pixel previews take
```

## Sending photos

"Share" in the viewer opens Android's own share sheet. The sheet holds a strip of nearby photos to tick, a row of Photos' own buttons beside Android's "Copy", and the apps the member can send to.

### What the phone sends

```gherkin
@mobile
Scenario: [PHOTOS-MOB-090] A member sends the open photo to another app at its 1280-pixel size
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/send-source.test.ts`, which picks the file from the phone's stand-ins with no network; no test drives Android's share sheet.
  # Note: The phone sends the preview as stored, as an AVIF image. Some apps cannot open AVIF, and STA-122 revisits the format. A sent photo carries no location, because the phone's previews hold none. The phone never sends a photo's original and never downloads anything to send.
  Given the member has "IMG_0042.jpg" open in the viewer
  And the phone holds the photo's 1280-pixel preview
  When the member presses "Share" and picks a messaging app
  Then the messaging app's draft holds the photo, 1280 pixels on its long edge
```

```gherkin
@mobile
Scenario Outline: [PHOTOS-MOB-091] A member sends a photo whose 1280-pixel preview the phone lacks
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/send-source.test.ts`, which picks the file from the phone's stand-ins with no network; no test drives Android's share sheet.
  # Note: The phone sends the largest preview below 1280 pixels, and else the smallest above. A photo with no preview on the phone has nothing to send yet, so the strip leaves it out.
  Given the member has a photo open in the viewer
  And the phone holds only the photo's previews at <held>
  When the member presses "Share" and picks a messaging app
  Then the messaging app's draft holds the photo, <sent> on its long edge

  Examples:
    | held                      | sent          |
    | 320 and 640 pixels        | 640 pixels    |
    | 2560 and 4272 pixels      | 2560 pixels   |
    | 640 and 2560 pixels       | 640 pixels    |
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-092] A member sends a photo with no network connection
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/send-source.test.ts`, which picks the file from the phone's stand-ins with no network; no test drives Android's share sheet.
  Given the phone has no network connection
  And the member has a photo open in the viewer
  When the member presses "Share" and picks a messaging app
  Then the messaging app's draft holds the photo
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-093] A member ticks nearby photos in the share sheet and sends them together
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/share-request.test.ts` builds the strip and the buttons; device (`maestro`): `photos-mobile/maestro/share-sheet.yaml` on an Android 17 emulator.
  # Note: The strip shows up to 50 photos on each side of the open one, in library order. Android 14 shows no strip, so the member sends the open photo alone there (PHOTOS-MOB-097).
  Given the member has "IMG_0042.jpg" open in the viewer
  When the member presses "Share"
  Then the share sheet shows a strip of the photos around "IMG_0042.jpg", with "IMG_0042.jpg" ticked
  When the member ticks the two photos after it and picks a messaging app
  Then the messaging app's draft holds all three photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-098] The app a member sends photos to receives only the ticked photos
  # Intent: confirmed
  # Note: Coverage: Unit (`test:android`): `ShareSessionsTest.kt` › `aRecipientReadsOnlyTheTickedItems`, `aRecipientCannotListTheShare` and `aRecipientCannotChangeWhatIsTicked`. No automated test drives a receiving app. A manual device check used a test app from the developer-operator's tools outside the repositories.
  # Note: Only Android's own share sheet may read every photo in the strip, because it draws the strip.
  Given the member has "IMG_0042.jpg" open in the viewer
  When the member presses "Share", leaves only "IMG_0042.jpg" ticked, and picks another app
  Then that app can read "IMG_0042.jpg"
  And that app cannot read any other photo in the strip
```

### Videos

```gherkin
@mobile
Scenario: [PHOTOS-MOB-094] A member sends a short video taken on the phone
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/send-source.test.ts`, which picks the file from the phone's stand-ins with no network; device (`maestro`): `photos-mobile/maestro/video.yaml` on an Android 17 emulator.
  # Note: The phone sends a video's original only when the original sits on the phone and weighs at most 100 MB. A sent video keeps the location its camera recorded.
  Given the member recorded a 40 MB video on the phone
  And the member has the video open in the viewer
  When the member presses "Share" and picks a messaging app
  Then the messaging app's draft holds the video as it was recorded
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-095] A member who shares a video too large to send gets a link instead
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/send-source.test.ts`, which picks the file from the phone's stand-ins with no network. The link screen's opening is in `photos-mobile/__tests__/share-request.test.ts`; device (`maestro`): `photos-mobile/maestro/video-too-large.yaml` on an Android 17 emulator.
  # Note: The strip of the share sheet leaves such videos out too. The link screen is PHOTOS-MOB-120.
  Given the member has open in the viewer a video that weighs 300 MB, or one whose original is not on the phone
  When the member presses "Share"
  Then Photos opens the link screen for the video instead of the share sheet
```

### Photos' buttons in the share sheet

```gherkin
@mobile
Scenario: [PHOTOS-MOB-096] A member finds "Create link" and "Add to album" in the share sheet
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/share-request.test.ts` builds the strip and the buttons; device (`maestro`): `photos-mobile/maestro/share-sheet.yaml` on an Android 17 emulator.
  # Note: A deployment where visitors cannot open links leaves "Create link" out (PHOTOS-MOB-133).
  Given the member's phone runs Android 15 or later
  And the member has a photo open in the viewer
  When the member presses "Share"
  Then the share sheet's row of buttons shows "Create link" and "Add to album"
  When the member ticks two more photos and presses "Add to album"
  Then the share sheet closes, and Photos' album picker opens for the three ticked photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-097] A member on an older Android finds "Create link" and "Add to album" in the viewer's menu
  # Intent: confirmed
  # Note: Coverage: Component (`test:ui`): `photos-mobile/__ui_tests__/viewer-share.test.tsx` covers the viewer's menu; no test runs on Android 13.
  # Note: Android 14 shows the row of buttons and no strip. Android 13 and earlier show neither, so the viewer's menu carries both actions on every Android version.
  Given the member's phone runs Android 13
  And the member has a photo open in the viewer
  When the member presses the viewer's "More options" button
  Then the menu offers "Create link" and "Add to album"
  And "Share" opens Android's share sheet for the open photo alone
```

## Albums on the phone

Albums on the phone are the member's albums from web Photos. An album made, filled, renamed or deleted on one device reaches the others when they sync. The rules match web Photos ([photos-sharing-and-cloud.md](photos-sharing-and-cloud.md), section "Albums").

### The Albums tab

```gherkin
@mobile
Scenario: [PHOTOS-MOB-100] A member switches between the library and the albums from the bottom bar
  # Intent: confirmed
  # Note: Coverage: Device (`maestro`): `photos-mobile/maestro/share-sheet.yaml` on an Android 17 emulator.
  Given the member has Photos open on the phone
  When the member presses "Albums" in the bottom bar
  Then Photos shows the Albums tab
  When the member presses "Photos" in the bottom bar
  Then Photos shows the library grid at the place the member left it
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-101] A member sees each album's cover, title, size and "Shared" mark on the Albums tab
  # Intent: confirmed
  # Note: Coverage: Component (`test:ui`): `photos-mobile/__ui_tests__/album-picker.test.tsx` covers the Albums tab; `photos-mobile/__tests__/albums.test.ts` covers sizes, covers and last-modified order.
  # Note: An album's cover is the photo the member chose, or else the album's newest photo. "Shared" appears only while the album's link still opens, and only while Photos can reach the cloud, as in web Photos (PHOTOS-SHARE-035).
  Given the member has the albums "Beach" with 12 photos and a public link, and "Garden" with 1 photo and no link
  And the member changed "Garden" after "Beach"
  When the member opens the Albums tab
  Then the tab lists "Garden" before "Beach", each under its cover
  And "Beach" reads "12 items · Shared", and "Garden" reads "1 item"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-102] A member makes an empty album on the Albums tab and learns how to fill it
  # Intent: unclear Q92
  # Note: Coverage: Device (`maestro`): `photos-mobile/maestro/albums.yaml` on an Android 17 emulator.
  # Note: The phone has no picker for choosing photos from inside an album. Photos join an album from the share sheet or the viewer's menu.
  Given the member has the Albums tab open
  When the member presses "New album", types "Trip", and presses "Create"
  Then Photos opens the album "Trip", which reads "No photos yet. To add photos, open one and press Share, then Add to album."
```

### Adding photos

```gherkin
@mobile
Scenario: [PHOTOS-MOB-103] A member adds the ticked photos to an album from the album picker
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/albums.test.ts` against a real node and SQLite; the screens in `photos-mobile/__ui_tests__/album-picker.test.tsx`; device (`maestro`): `photos-mobile/maestro/album-picker.yaml` on an Android 17 emulator.
  # Note: The picker is a sheet over the viewer. It shows a "Search all albums" field, a sort control, a "New album" row, and then each album's cover, title and size. A photo already in the album stays once. The picker has no "Shared with me" and no "My albums" filters.
  Given the member has the albums "Trip" and "Garden"
  And the member ticked three photos in the share sheet
  When the member presses "Add to album" and picks "Trip"
  Then the album picker closes, and Photos says "Added 3 photos to Trip"
  And "Trip" shows the three photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-104] A member makes a new album for the ticked photos from the album picker
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/albums.test.ts` against a real node and SQLite; the screens in `photos-mobile/__ui_tests__/album-picker.test.tsx`; device (`maestro`): `photos-mobile/maestro/share-sheet.yaml` on an Android 17 emulator.
  Given the member ticked two photos in the share sheet and pressed "Add to album"
  When the member presses "New album", types "Party", and presses "Create"
  Then Photos says "Added 2 photos to Party"
  And the Albums tab lists "Party" first, reading "2 items"
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-105] A member searches and sorts the album picker
  # Intent: confirmed
  # Note: Coverage: Component (`test:ui`): `photos-mobile/__ui_tests__/album-picker.test.tsx`; device (`maestro`): `photos-mobile/maestro/album-picker.yaml` on an Android 17 emulator.
  Given the member has the albums "Beach", "Garden" and "Beach 2025"
  And the member has the album picker open
  When the member types "bea" in "Search all albums"
  Then the picker lists "Beach" and "Beach 2025" only
  When the member clears the search and switches the sort from "Last modified" to "Title"
  Then the picker lists "Beach", "Beach 2025" and "Garden", in that order
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-106] A member adds photos to an album with no network connection
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/albums.test.ts` against a real node and SQLite; the screens in `photos-mobile/__ui_tests__/album-picker.test.tsx`; no end-to-end test on a phone.
  # Note: Albums live with the library on the phone and sync once the phone reaches the cloud again, as on a computer (PHOTOS-SHARE-022).
  Given the phone has no network connection
  When the member adds two photos to the album "Trip"
  Then "Trip" shows both photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-107] A member whose photo is already in 32 albums learns why it cannot join another
  # Intent: unclear Q76
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/albums.test.ts` against a real node and SQLite; the screens in `photos-mobile/__ui_tests__/album-picker.test.tsx`; no end-to-end test on a phone.
  # Note: The same rule as web Photos (PHOTOS-SHARE-016), which caps one key's values on one record at 32 (SHARED-059 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)).
  Given the member's photo "beach.jpg" belongs to 32 albums
  And the member's photo "dune.jpg" belongs to no album
  When the member ticks both photos, presses "Add to album", and picks the album "Extra"
  Then Photos says that "beach.jpg" is already in 32 albums, the most a photo can join
  And "Extra" shows "dune.jpg" but not "beach.jpg"
```

### Changing an album

```gherkin
@mobile
Scenario: [PHOTOS-MOB-108] A member renames an album on the phone
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/albums.test.ts` against a real node and SQLite; the screens in `photos-mobile/__ui_tests__/album-picker.test.tsx`; device (`maestro`): `photos-mobile/maestro/albums.yaml` on an Android 17 emulator.
  Given the member has the album "Trip" open on the phone
  When the member presses "Rename" in the album's menu, types "Trip 2026", and presses "Save"
  Then the album's heading reads "Trip 2026"
  And the Albums tab lists "Trip 2026" first
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-109] A member removes a photo from an album, or makes it the cover, from the viewer
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/albums.test.ts` against a real node and SQLite; the screens in `photos-mobile/__ui_tests__/album-picker.test.tsx`; device (`maestro`): `photos-mobile/maestro/albums.yaml` on an Android 17 emulator.
  Given the member opened "a.jpg" from the album "Trip"
  When the member presses "Set as cover" in the viewer's menu
  Then the Albums tab shows "a.jpg" as the cover of "Trip"
  When the member opens "a.jpg" from "Trip" again and presses "Remove from album"
  Then "Trip" no longer shows "a.jpg"
  And the library still shows "a.jpg"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-145] A member who removes a photo from a shared album on the phone takes it from visitors at once
  # Intent: confirmed
  # Test: photos-mobile/__tests__/albums.test.ts › "albums across devices > takes a removed photo out of the cloud's album without waiting for the next sync (PHOTOS-MOB-145)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  # Coverage: partial. The test reads a fake cloud's records; no test opens the link's address.
  # Note: A member who leaves Photos before the phone sent the change, or while the cloud is busy, can keep the photo visible until Photos next syncs: in a background window, or when the member opens Photos again.
  # Note: Adding a photo to a shared album reaches visitors the same way. The edge cache can answer for up to a minute (SHARED-177 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)), and a page a visitor already loaded can keep showing the photo for up to an hour.
  Given the member's album "Beach" has a public link
  And the phone can reach the cloud, on Wi-Fi or on mobile data
  When the member removes "a.jpg" from "Beach" on the phone
  Then the link's address, opened two minutes later, shows "Beach" without "a.jpg"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-146] A member who deletes a shared photo on the phone takes it from visitors at once
  # Intent: confirmed
  # Test: photos-mobile/__tests__/albums.test.ts › "albums across devices > takes a deleted photo out of the cloud without waiting for the next sync (PHOTOS-MOB-146)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  # Coverage: partial. The test reads a fake cloud's records; no test opens the link's address.
  # Note: A member who leaves Photos before the phone sent the change, or while the cloud is busy, can keep the photo visible until Photos next syncs: in a background window, or when the member opens Photos again.
  # Note: A link to the photo alone then shows nothing (PHOTOS-SHARE-056 in photos-sharing-and-cloud.md).
  Given the member's album "Beach" has a public link and holds "a.jpg"
  And the phone can reach the cloud, on Wi-Fi or on mobile data
  When the member deletes "a.jpg" from the library on the phone
  Then the link's address, opened two minutes later, shows "Beach" without "a.jpg"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-147] A member whose album holds only photos still on their way sees the album's full count and no empty message
  # Intent: unclear Q94
  # Test: photos-mobile/__ui_tests__/waiting-photos.test.tsx › "photos that all wait for their files › count in their album, which shows no message that it is empty (PHOTOS-MOB-147)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  # Note: Web Photos follows the same rule (PHOTOS-SHARE-069). The album leaves the photos out as the grid does (PHOTOS-MOBSYNC-041 in photos-mobile-sync.md).
  Given the member added two photos on the computer and put them into the album "Beach"
  And the phone knows both photos, and no file of either one has reached the cloud yet
  When the member opens "Beach" on the phone
  Then the album's heading reads "2 items", as its card on the Albums tab does
  And the album shows no message that it has no photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-110] A member deletes an album after confirming and keeps its photos
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/albums.test.ts` against a real node and SQLite; the screens in `photos-mobile/__ui_tests__/album-picker.test.tsx`; device (`maestro`): `photos-mobile/maestro/albums.yaml` on an Android 17 emulator.
  Given the member's album "Beach" holds three photos and has no public link
  When the member presses "Delete album" in the album's menu and confirms "Delete the album "Beach"? The photos stay in your library."
  Then Photos returns to the Albums tab, which no longer lists "Beach"
  And the library still shows the three photos
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-111] A member who deletes a shared album on the phone is warned that its link stops, and finds the link stopped
  # Intent: confirmed
  # Note: Photos stops the link before it deletes the album, as web Photos does (PHOTOS-SHARE-020).
  Given the member's album "Beach" has a public link
  And the phone can reach the cloud
  When the member presses "Delete album" in the album's menu and confirms "Delete the album "Beach"? The photos stay in your library. Its public link stops working too."
  Then the Albums tab no longer lists "Beach"
  And the link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-137] A member who deletes an album whose link another device made is warned that the link stops, and finds it stopped
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › warns about a link made on another device since Photos opened, and stops it (PHOTOS-MOB-137)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  Given the member has Photos open on the phone
  And the member then made a link to the album "Beach" in web Photos
  When the member presses "Delete album" in the menu of "Beach" on the phone and confirms "Delete the album "Beach"? The photos stay in your library. Its public link stops working too."
  Then the Albums tab no longer lists "Beach"
  And the link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-141] A member who deletes an album that got two links finds both stopped
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › stops both links of an album that got two (PHOTOS-MOB-141)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  Given the member made a link to the album "Beach" on the phone and another one in web Photos, before either showed the other's link
  When the member deletes "Beach" on the phone and confirms
  Then the Albums tab no longer lists "Beach"
  And each link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-149] A member who deletes an album right after pressing "Create link" leaves no link behind
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › stops a link whose creation was still on its way (PHOTOS-MOB-149)"
  # Result: passing since 2026-12-11 (unit, fb7796a)
  Given the member pressed "Create link" for the album "Beach" on a slow connection and closed the link screen
  When the member deletes "Beach" on the phone and confirms, and the request for the link then reaches the cloud
  Then the Albums tab no longer lists "Beach"
  And "Beach" has no link
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-138] A member who deletes an album while the cloud is busy chooses between keeping the album and a link that may stay live
  # Intent: confirmed
  # Suboptimal: Photos should delete the album without the second question, and stop the link later in the background (STA-266).
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › asks whether to delete while the cloud is busy, and keeps the album on no (PHOTOS-MOB-138)"
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › deletes the album on yes while the cloud is busy (PHOTOS-MOB-138)"
  # Result: passing since 2026-12-16 (unit, e81f0dd)
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  # Note: The phone and web Photos ask the same question (PHOTOS-SHARE-074 in photos-sharing-and-cloud.md). A phone with no connection is PHOTOS-MOB-112, and PHOTOS-SHARE-083 once Photos knows of the link.
  Given the member's album "Beach" has a public link
  And the phone has a connection, and the cloud turns requests away because it is busy
  When the member presses "Delete album" in the album's menu and confirms
  Then Photos asks "Delete anyway?" and says "A public link to "Beach" may stay live."
  When the member presses "Keep album"
  Then the Albums tab still lists "Beach"
  And the link's address still shows "Beach"
  When the member deletes "Beach" again and answers "Delete anyway?" with "Delete album"
  Then the Albums tab no longer lists "Beach"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-380] A member who deletes an album while the cloud's answer about its links breaks off chooses between keeping the album and a link that may stay live
  # Intent: confirmed
  # Suboptimal: Photos should delete the album without the second question, and stop the link later in the background (STA-266).
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › keeps the album and its link on Keep album when the cloud's answer breaks off (PHOTOS-MOB-380)"
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone that can reach the cloud › deletes the album on Delete album when the cloud's answer breaks off (PHOTOS-MOB-380)"
  # Result: passing since 2026-12-15 (unit, 02440a7)
  # Coverage: partial. The tests read a fake cloud's links; no test opens the link's address.
  # Note: PHOTOS-MOB-138 states the same choice for a cloud that turns requests away, and answered question Q116 sets the choice.
  Given the member's album "Beach" has a public link
  And the phone has a connection, and the connection drops each time part of the cloud's answer about the album's links has arrived
  When the member presses "Delete album" in the album's menu and confirms
  Then Photos asks "Delete anyway?" and says "A public link to "Beach" may stay live."
  When the member presses "Keep album"
  Then the Albums tab still lists "Beach"
  And the link's address still shows "Beach"
  When the member deletes "Beach" again and answers "Delete anyway?" with "Delete album"
  Then the Albums tab no longer lists "Beach"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-112] A member who deletes a shared album on a phone with no network connection does not leave the link showing to visitors
  # Intent: unclear Q78
  # Test: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone with no network connection › stops the album's link once the phone reaches the cloud again (PHOTOS-MOB-112)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-266
  # Fails with: photos-mobile/__ui_tests__/album-delete-offline.test.tsx › "a shared album deleted on a phone with no network connection › stops the album's link once the phone reaches the cloud again (PHOTOS-MOB-112)": Expected: [], Received: ["4de58a3c4d2a33014de58a3c4d2a3301"]
  # Defect: STA-266. Photos deletes the album and never stops its link, so the link stays live after the phone reaches the cloud again.
  # Coverage: partial. A fake cloud records whether Photos stops the link; no test opens the link's address after the phone reconnects.
  # Note: The phone and the web keep the same behavior on purpose, and a change to one changes both.
  Given the member's album "Beach" has a public link
  And the phone has no network connection
  When the member deletes "Beach" on the phone and confirms
  Then the Albums tab no longer lists "Beach"
  And once the phone reaches the cloud again, the link's address shows "This link does not exist or was turned off."
```

### Albums across devices

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-113] A member finds an album made on the phone in cloud Photos
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/albums.test.ts` ships an album's row and labels to in-process peers; no test reaches cloud Photos.
  Given the member made the album "Trip" with two photos on the phone while it had no network connection
  And the phone has since reached the cloud and synced
  When the member opens cloud Photos and its Albums tab
  Then cloud Photos lists "Trip", which reads "2 photos"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-114] A member sees an album renamed in cloud Photos under its new name on the phone
  # Intent: confirmed
  Given the member has the album "Trip" on the phone and in cloud Photos
  When the member renames "Trip" to "Lisbon" in cloud Photos, and the phone syncs
  Then the phone's Albums tab lists "Lisbon" and no longer lists "Trip"
```

## Public links from the phone

A public link lets anyone with the link see a photo or an album in a browser, without signing in. The phone makes the same links as web Photos ([photos-sharing-and-cloud.md](photos-sharing-and-cloud.md), section "Public links from Photos"), and a link made on one device appears on the others.

### Making a link

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-120] A member makes a link to the open photo from the share sheet
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  # Note: A photo's link shows that photo alone, never an album it belongs to (PHOTOS-SHARE-028).
  Given the member has "IMG_0042.jpg" open in the viewer
  And the phone can reach the cloud
  When the member presses "Share" and then "Create link"
  Then the link screen "Public link: IMG_0042.jpg" opens over the viewer and says "Anyone with the link can see this photo."
  And the screen offers "Title visitors see" filled with "IMG_0042.jpg", and "Link expires after" set to "30 days"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-121] A member who ticks several photos names a new album first, and the link screen opens for it
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  # Note: A link always shows an album or one photo, never a loose selection (PHOTOS-SHARE-030).
  Given the member ticked three photos in the share sheet
  When the member presses "Create link", types "Party" under "Share 3 photos", and presses "Create album"
  Then the link screen "Public link: Party" opens and says "Anyone with the link can see this album, including photos you add later."
  And the Albums tab lists "Party", reading "3 items"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-122] A member makes a link to an album from the album
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  Given the member has the album "Beach" open on the phone
  When the member presses "Share link…" in the album's menu
  Then the link screen "Public link: Beach" says "Anyone with the link can see this album, including photos you add later."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-123] A member creates a link and sends its address to another app
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  # Note: "Copy" puts the address on the clipboard instead. The address is cloud Photos' own address followed by "/p/" and the link's code, and it opens the album in any browser (PHOTOS-SHARE-047).
  Given the member has the link screen of the album "Beach" open, with "Link expires after" at "30 days"
  When the member presses "Create link" and then "Send link"
  Then Android's share sheet opens with the link's address as text
  And the link screen shows "Expires" with the date 30 days from today
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-124] A member makes a link to a photo taken a minute ago
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  # Note: Photos sends the photo to the cloud first and then makes the link. A visitor who opens the link before the photo's display copies arrive sees that the photo is still uploading.
  Given the member took "IMG_0099.jpg" on the phone a minute ago
  And the phone can reach the cloud but has not yet sent the photo there
  When the member opens the photo, presses "Share", then "Create link", and presses "Create link" on the link screen
  Then the link screen shows the link's address
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-125] A member whose photo cannot reach the cloud yet is told so, and can try again
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  Given the member has a photo the phone has not yet sent to the cloud
  And the phone's connection to the cloud keeps failing
  When the member tries to make a link to the photo
  Then the link screen says "This photo hasn't reached the cloud yet." and offers "Try again"
```

### Managing a link

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-126] A member changes a link's lifetime on the phone, counted from the change
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  # Note: The choices read "1 day", "7 days", "30 days", "1 year" and "Never expires", as in web Photos (PHOTOS-SHARE-033).
  Given the member made a 7-day link to the album "Beach" five days ago
  When the member opens the link screen and picks "7 days" under "Lifetime from now"
  Then the screen reads "Expires" with the date seven days from today
  And the screen shows the same address as before
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-127] A member replaces a link after confirming, and the old address stops working
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  Given the member's album "Beach" has a public link
  When the member opens the link screen, presses "Replace link", and confirms "Replace the link? The current link stops working, and the album is shared at a new one."
  Then the screen shows a new address with the same expiry
  And the old address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-128] A member stops sharing after confirming, and the album loses its mark
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  Given the member's album "Beach" has a public link
  When the member opens the link screen, presses "Stop sharing", and confirms "Stop sharing? Anyone holding the link loses access."
  Then the screen offers "Create link" again
  And the Albums tab no longer shows "Shared" on "Beach"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-129] A member finds a link made in web Photos on the phone
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "an answer that arrives after the member moved on › shows the album's link although a change elsewhere fails while the screen reads it (PHOTOS-MOB-129)"
  # Result: passing since 2026-12-11 (unit, 2cc2860)
  # Coverage: partial. The test adds the link to a fake cloud and checks its address, not its expiry.
  Given the member made a link to the album "Beach" in web Photos
  When the member opens "Beach" on the phone and presses "Share link…"
  Then the link screen shows the same address and expiry as web Photos
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-139] A member who stops sharing an album that got two links ends both
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "an album that got two links › has none once the member stops sharing (PHOTOS-MOB-139)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  Given the member made a link to the album "Beach" on the phone and another one in web Photos, before either showed the other's link
  When the member opens the link screen of "Beach" on the phone, presses "Stop sharing", and confirms
  Then the screen offers "Create link" again
  And each link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-140] A member whose album got two links reads when the last one ends
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "an album that got two links › shows the link that stays open longest (PHOTOS-MOB-140)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  Given the member's album "Beach" has a link that expires tomorrow and a link that never expires
  When the member opens the link screen of "Beach" on the phone
  Then the screen reads "Never expires" and shows the address of that link
```

### When a link change fails

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-134] A member whose "Stop sharing" fails tries again, and the link stops
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "trying a failed link change again › stops the link, and makes no new one, after a failed stop (PHOTOS-MOB-134)"
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "trying a failed link change again › says after a failed stop that sharing may still be on, and never that it stopped (PHOTOS-MOB-134)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  # Coverage: partial. The test reads a fake cloud's links; no test opens the link's address.
  Given the member's album "Beach" has a public link
  And the phone loses its connection while the link screen of "Beach" is open
  When the member presses "Stop sharing" and confirms
  Then the screen says "Sharing may still be on." and offers "Try again"
  When the phone has a connection again and the member presses "Try again"
  Then the screen offers "Create link" again
  And the link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-135] A member whose "Create link" lost its answer tries again and has one link
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "trying a failed link change again › keeps one link when the first attempt made it and lost its answer (PHOTOS-MOB-135)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  Given the member has the link screen of the album "Beach" open
  And the phone loses its connection right after it sent the request for a link
  When the member presses "Create link", and presses "Try again" once the phone has a connection again
  Then the screen shows the link's address
  And "Beach" has no other link
```

```gherkin
@mobile @cloud
Scenario Outline: [PHOTOS-MOB-136] A member whose change to a link fails tries again, and the change takes effect
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "trying a failed link change again › replaces the link after a failed replacement, and makes no second one (PHOTOS-MOB-136)"
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "trying a failed link change again › gives the link its new lifetime after a failed change, at the same address (PHOTOS-MOB-136)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  Given the member's album "Beach" has a public link that expires in 30 days
  And the phone loses its connection while the link screen of "Beach" is open
  When the member <change>, and presses "Try again" once the phone has a connection again
  Then the screen shows <result>
  And "Beach" has no other link

  Examples:
    | change                                  | result                                                |
    | presses "Replace link" and confirms     | a new address with the same expiry                    |
    | picks "7 days" under "Lifetime from now" | the same address, expiring seven days from the change |
```

```gherkin
@mobile @cloud
Scenario Outline: [PHOTOS-MOB-381] A member whose link change loses the end of its answer tries again, and the change takes effect once
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "a link change whose answer breaks off › says the cloud isn't answering after Create link, and makes one link on Try again (PHOTOS-MOB-381)"
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "a link change whose answer breaks off › says sharing may still be on after Stop sharing, and stops the link on Try again (PHOTOS-MOB-381)"
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "a link change whose answer breaks off › says the cloud isn't answering after Replace link, and leaves one new address on Try again (PHOTOS-MOB-381)"
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "a link change whose answer breaks off › says the cloud isn't answering after a new lifetime, and keeps the address on Try again (PHOTOS-MOB-381)"
  # Result: passing since 2026-12-15 (unit, 02440a7)
  # Note: PHOTOS-MOB-134, PHOTOS-MOB-135 and PHOTOS-MOB-136 cover a connection that drops before any answer arrives. Here the cloud carries out the change, and its answer breaks off midway.
  Given the member's album "Beach" has <links>
  And the member has the link screen of "Beach" open
  And the connection drops after part of the answer to the member's next change has arrived, and the cloud has carried out the change
  When the member <change>
  Then the screen says <message> and offers "Try again"
  When the connection holds again and the member presses "Try again"
  Then the screen shows <result>
  And "Beach" has <count>

  Examples:
    | links                                 | change                                   | message                       | result                                                | count       |
    | no public link                        | presses "Create link"                    | "The cloud isn't answering."  | the link's address                                    | one link    |
    | a public link                         | presses "Stop sharing" and confirms      | "Sharing may still be on."    | "Create link"                                         | no link     |
    | a public link that expires in 30 days | presses "Replace link" and confirms      | "The cloud isn't answering."  | a new address with the same expiry                    | one link    |
    | a public link that expires in 30 days | picks "7 days" under "Lifetime from now" | "The cloud isn't answering."  | the same address, expiring seven days from the change | one link    |
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-142] A member who moved on to an album's link screen does not see a photo's failed link there
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "an answer that arrives after the member moved on › shows no trouble with a photo's link on the next album's screen, and publishes nothing there (PHOTOS-MOB-142)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  Given the member pressed "Create link" for "IMG_0042.jpg" on a slow connection and closed the link screen
  When the member opens the link screen of the album "Beach", and the link to "IMG_0042.jpg" then fails
  Then the link screen of "Beach" still offers "Title visitors see" and "Create link"
  And "Beach" has no link
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-143] A member who closes the link screen before a stop fails is told that sharing may still be on
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "an answer that arrives after the member moved on › tells a member who closed the screen that sharing may still be on (PHOTOS-MOB-143)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  Given the member's album "Beach" has a public link
  And the phone's connection is slow
  When the member presses "Stop sharing", confirms, and closes the link screen, and the phone then loses its connection
  Then a message names "Beach" and says "Sharing may still be on."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-148] A member who closes the link screen before a new link's answer gets lost is told that the link may not have been created
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "an answer that arrives after the member moved on › never says for certain that a link was not created, because its answer got lost (PHOTOS-MOB-148)"
  # Result: passing since 2026-12-11 (unit, fb7796a)
  # Coverage: partial. The test checks the message and the link in a fake cloud, not the link screen afterwards.
  Given the member has the link screen of the album "Beach" open
  And the phone loses its connection right after it sent the request for a link
  When the member presses "Create link" and closes the link screen
  Then a message names "Beach" and says "The link may not have been created."
  And the link screen of "Beach" shows the link once the phone has a connection again
```

### When links are unavailable

```gherkin
@mobile
Scenario: [PHOTOS-MOB-130] A member on a phone that never signed in is told links need the cloud
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; device (`maestro`): `photos-mobile/maestro/link-signed-out.yaml` on an Android 17 emulator.
  # Note: Albums keep working on a phone that never signs in. Only links need the cloud.
  Given the phone has never signed in to a deployment
  When the member opens the link screen for a photo
  Then the screen says "Links need the cloud. Sign in to make one."
```

```gherkin
@mobile
Scenario: [PHOTOS-MOB-131] A member with no network connection is told links need one, and can try again
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  Given the member's phone signed in earlier and now has no network connection
  When the member opens the link screen for the album "Beach"
  Then the screen says "Links need a connection." and offers "Try again"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-144] A member whose cloud is busy reads that the cloud is not answering, and can try again
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/link-actions.test.tsx › "trying a failed link change again › says that a busy cloud is not answering, and offers Try again (PHOTOS-MOB-144)"
  # Result: passing since 2026-12-11 (unit, 0fa3b28)
  Given the member's phone has a connection, and the cloud turns requests away because it is busy
  When the member opens the link screen for the album "Beach"
  Then the screen says "The cloud isn't answering." and offers "Try again"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-132] A member whose Photos was never approved to publish is told whom to ask
  # Intent: confirmed
  # Note: Coverage: Unit (`test`): `photos-mobile/__tests__/public-links.test.ts` against a fake of the platform's routes, and `photos-mobile/__ui_tests__/link-sheet.test.tsx` for the screen; no test reaches a real cloud.
  # Note: An album or photo that already has a link still shows it, so the member can stop it (PHOTOS-SHARE-044).
  Given the cloud operator installed Photos without approving public links
  When the member opens the link screen for the album "Beach" on the phone
  Then the screen says "Photos wasn't approved to publish links. Ask whoever runs Starkeep."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-133] A member whose deployment runs no cloud Photos is not offered links that visitors cannot open
  # Intent: unclear Q93
  # Note: A visitor opens a link in cloud Photos, so a deployment without cloud Photos has nowhere to show one. The phone cannot yet tell such a deployment apart, so the phone offers "Create link" on every deployment.
  Given the cloud operator registered Photos for phones only, without cloud Photos
  When the member presses "Share" on a photo
  Then the share sheet offers "Add to album" and no "Create link"
```
