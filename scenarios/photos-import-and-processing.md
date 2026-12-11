# Photos: import and processing

This file specifies how photos and videos get into Photos and what Photos makes from them: adding a photo in Photos, the previews Photos makes for photos that arrive from a watched folder or another device, the details Photos reads from each file, how grid tiles pick and upgrade their previews, the formats a computer or the cloud cannot read, and video posters and playback. The member uses Photos on a computer, cloud-served Photos in a browser, and the phone's info sheet. The local operator reads admin-web's Storage page to see what a computer keeps. Photos on a computer makes the previews for the photos it holds while Photos runs. Cloud-served Photos makes the smaller previews on demand for the photos on screen.

The scenario conventions live in [README.md](README.md).

Related files:

- [photos-library.md](photos-library.md): the library grid, the viewer and its sizes, the info panel, and captions
- [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md): albums, public links, cloud-served Photos, and tiles for files still awaiting upload
- [photos-mobile.md](photos-mobile.md): the phone's library, viewer, and info sheet
- [photos-mobile-sync.md](photos-mobile-sync.md): the phone's import, its own previews, and its uploads
- [photos-people.md](photos-people.md): face recognition and its scan
- starkeep-core [local-data-server.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/local-data-server.md): watched folders
- starkeep-core [common-data.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md): records, types, identical files, and capture-time order
- starkeep-core [residency-and-stand-ins.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md): which sizes each device keeps, and the stand-in standards
- starkeep-core [uploads-and-file-bytes.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md): upload order and files awaiting upload
- starkeep-core [sync.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md): photos and videos reaching the member's other devices

## Adding photos in Photos

Photos on a computer shows an "Add Photo" button in its toolbar. Cloud-served Photos shows the same button as "Upload Photo". Each adds one file that the member picks.

```gherkin
@local
Scenario: [PHOTOS-IMPORT-001] A member adds a photo with "Add Photo" and sees it in the library with its previews
  # Intent: confirmed
  # Note: Photos reads the photo's dimensions and camera details in the browser and records them right after it registers the photo, so the photo sorts at its date taken from the start. Photos on the computer makes the previews in the background, as for a photo from a watched folder (PHOTOS-IMPORT-006).
  Given the member has Photos open on a computer with Photos running
  When the member presses "Add Photo" and picks "beach.jpg"
  Then the button reads "Adding…" while the photo is added
  And "beach.jpg" appears in the library
  And the photo's tile shows its thumbnail once Photos has made it, without a reload
```

```gherkin
@cloud
Scenario: [PHOTOS-IMPORT-002] A member uploads a photo with "Upload Photo" in cloud Photos and sees it in the library with its previews
  # Intent: confirmed
  # Note: Cloud Photos makes the previews that the photos on screen need (PHOTOS-IMPORT-031). A computer running Photos does not make previews for this photo unless the computer holds its original.
  Given the member is signed in to cloud Photos in a browser
  When the member presses "Upload Photo" and picks "beach.jpg"
  Then the button reads "Uploading…" while the photo uploads
  And "beach.jpg" appears in the library
  And the photo's tile shows its thumbnail once cloud Photos has made it, without a reload
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-003] A member who adds a photo already in the library is told that nothing was added
  # Intent: confirmed
  # Note: The same bytes under another file name become a second photo, under the platform's rule for identical files (SHARED-012 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md), LDS-061 in local-data-server.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/local-data-server.md)).
  Given the member's library already holds "beach.jpg"
  When the member adds the same "beach.jpg" file again with "Add Photo" or "Upload Photo"
  Then Photos says "\"beach.jpg\" is already in your photos — nothing was added."
  And the library still shows one "beach.jpg"
  And the message goes away after five seconds, or when the member presses its "×" button
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-004] A member can add every kind of file Photos shows, videos and camera raw files included
  # Intent: unclear Q1
  # Test: photos/__tests__/add-photo.test.tsx › "adding a file with Add Photo > offers videos, camera raw and BMP files, and adds a picked video as a video (PHOTOS-IMPORT-004)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-195
  # Fails with: add-photo.test.tsx › "adding a file with Add Photo > offers videos, camera raw and BMP files, and adds a picked video as a video (PHOTOS-IMPORT-004)": the chooser offers .bmp: expected [ '.jpg', '.jpeg', '.png', …(6) ] to include '.bmp'; with the chooser check skipped: expected 'image/jpeg' to match /^video\//
  # Defect: STA-195. The file chooser offers only JPEG, PNG, GIF, WebP, HEIC, HEIF, AVIF and TIFF files, and a video picked through "All files" registers as a JPEG photo.
  Given the member's library shows videos and camera raw photos
  When the member presses "Add Photo" or "Upload Photo"
  Then the file chooser offers videos, camera raw files, and BMP files beside JPEG, PNG, GIF, WebP, HEIC, HEIF, AVIF, and TIFF photos
  And a video the member picks appears in the library as a video
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-005] A member whose add fails reads what went wrong in plain words
  # Intent: unclear Q2
  # Test: photos/__tests__/add-photo.test.tsx › "adding a file with Add Photo > says in plain words that the file could not be added and can be tried again (PHOTOS-IMPORT-005)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-196
  # Fails with: add-photo.test.tsx › "adding a file with Add Photo > says in plain words that the file could not be added and can be tried again (PHOTOS-IMPORT-005)": expected 'S3 PUT failed: 403 Forbidden' not to match /S3|PUT|403|Forbidden/
  # Defect: STA-196. The alert above the library reads "S3 PUT failed: 403 Forbidden".
  Given the member's computer, or the cloud, cannot take new files at the moment
  When the member adds "beach.jpg" with "Add Photo" or "Upload Photo"
  Then Photos says in plain words that "beach.jpg" could not be added and that the member can try again
  And the library shows no "beach.jpg"
```

## Photos that arrive from elsewhere

Photos on a computer makes the previews in the background while Photos runs, whether or not the member has Photos open in a browser. Photos starts a pass when Photos starts and whenever anything in the library changes, such as a file landing in a watched folder or a photo arriving from the member's phone. Nothing makes previews on a computer while Photos is stopped there.

```gherkin
@local
Scenario: [PHOTOS-IMPORT-006] A member who copies photos into a watched folder finds their thumbnails ready without having opened Photos
  # Intent: confirmed
  # Note: The photos join the library through the watched folder (LDS-048 in starkeep-core's local-data-server.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/local-data-server.md)). A photo from the member's phone arrives with the phone's own previews (photos-mobile-sync.md), and Photos on the computer makes no previews for a photo whose original is not on the computer.
  Given Photos is running on the member's computer
  And no browser tab has Photos open
  When the member copies photos into a watched folder
  And the member later opens Photos
  Then each new photo's tile shows its thumbnail as soon as the grid loads
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-007] A member who adds photos while Photos is stopped gets their previews once Photos starts
  # Intent: confirmed
  # Note: Photos starts a pass when it starts, so the previews get made without anyone opening Photos in a browser. A pass that Photos' last stop interrupted resumes where it stopped. Starting Photos from admin-web is the local operator's action (APP-LIFE-054 in starkeep-core's app-lifecycle.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/app-lifecycle.md)).
  Given the member copied photos into a watched folder while Photos was stopped on the member's computer
  And the local operator has since started Photos again from its card in admin-web
  And no browser tab has had Photos open since then
  When the member opens Photos once Photos has run for a while
  Then each new photo's tile shows its thumbnail as soon as the grid loads
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-008] A member who adds many photos at once sees small thumbnails for all of them before any larger size
  # Intent: confirmed
  # Note: The first stage also reads each photo's dimensions and camera details. Photos makes the sizes of two photos at a time and leaves half of the computer's cores free. When videos arrive with the photos, their posters and playable copies come last (PHOTOS-IMPORT-046).
  Given Photos is running on the member's computer
  When the member copies a few thousand photos into a watched folder
  And the member keeps Photos open while Photos makes their previews
  Then every new photo's tile shows a blurred preview and then its thumbnail before any new photo opens sharp in the viewer
  And every new photo then opens sharp in a viewer that fills an ordinary laptop screen, before any new photo opens sharp on a larger high-density screen
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-046] A member who adds many photos and videos at once sees the videos' poster frames only after every photo's sizes
  # Intent: unclear Q3
  # Note: Photos makes a video's poster frames together with its playable copy, in the last stage of a pass.
  Given Photos is running on the member's computer
  When the member copies a few thousand photos and a few videos into a watched folder
  And the member keeps Photos open while Photos makes their previews
  Then each new video's tile shows its play mark and a spinner, with no poster frame, while the photos' tiles fill in
  And each new video's tile shows its poster frame only once every new photo opens sharp in the viewer on every screen
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-009] A member sees a Live Photo added to a watched folder as one photo, not a photo and a separate clip
  # Intent: unclear Q4
  # Test: photos/e2e/photos-system-flows.spec.ts › "a Live Photo copied into a watched folder › shows as one photo, with no separate tile for its clip (PHOTOS-IMPORT-009)"
  # Result: failing since 2026-12-11 (e2e, d97b16d): fails as expected, STA-197
  # Fails with: photos/e2e/photos-system-flows.spec.ts › "a Live Photo copied into a watched folder › shows as one photo, with no separate tile for its clip (PHOTOS-IMPORT-009)": expect(locator).toHaveCount(expected) failed; the clip's tile, locator('[data-testid="photo-tile"][data-record-id="<the clip's record>"]'); Expected: 0; Received: 1
  # Defect: STA-197. Photos shows "IMG_0042.MOV" as a tile of its own beside the tile for "IMG_0042.HEIC".
  # Coverage: partial. The test copies stand-in bytes named "IMG_0042.HEIC" and "IMG_0042.MOV"; no test copies a real Live Photo's files.
  Given the member has an iPhone Live Photo exported as "IMG_0042.HEIC" and "IMG_0042.MOV"
  When the member copies both files into a watched folder
  Then Photos shows one tile for "IMG_0042.HEIC"
  And the library shows no separate video tile for "IMG_0042.MOV"
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-010] A member sees a photo whose previews failed on one pass get its thumbnail on a later pass
  # Intent: confirmed
  # Note: Any later change to the library starts the next pass, and so does a restart of Photos from admin-web. One failed photo does not stop the pass, and the previews already made stay. A photo in a format the computer cannot read is not tried again (PHOTOS-IMPORT-035).
  Given Photos on the member's computer failed to make a photo's previews because the computer ran short of memory
  When the member later copies another photo into a watched folder
  Then the failed photo's tile shows its thumbnail once Photos' next pass reaches it
```

## Photo details read from the file

Photos reads a photo's dimensions and camera details from the file itself: when Photos adds the photo, when Photos on a computer first makes its previews, or when the member opens the photo's info panel and nobody has read the file yet. Photos reads a video's dimensions, length, and recording date from its container when Photos on a computer makes the video's previews.

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-011] A member sees the camera details Photos read from a photo in the info panel
  # Intent: confirmed
  # Note: A detail the file does not carry has no row, apart from the five core rows (PHOTOS-IMPORT-023).
  Given the member's photo "PXL_1.jpg" was taken on a Google Pixel 5 at f/1.7, 1/120 s, ISO 100, with its location recorded
  When the member opens the photo and shows its info panel
  Then the panel shows "Camera" as "Google Pixel 5", "Aperture" as "f/1.7", "Exposure" as "1/120s", and "ISO" as "100"
  And the panel shows the lens and the location the camera recorded
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-012] A member who opens the info panel of a photo whose details nobody has read sees them fill in
  # Intent: confirmed
  # Note: Photos reads the file in the browser and records what it found, so later opens on any device show the details. A photo whose file carries no camera details is read once and not again. Videos are not read this way; their details come from Photos on a computer.
  Given the member's library holds a photo whose camera details no device has read yet
  When the member opens the photo and shows its info panel
  Then the panel first shows the details already known
  And the panel then shows the photo's dimensions and camera details without the member reopening it
  And opening the panel again later shows the same details at once
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-013] A member finds a photo in the library at the date it was taken, not the date it was added
  # Intent: confirmed
  # Note: The library's order by capture time is SHARED-035 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md). A photo from a watched folder sorts by its date added until Photos on the computer reads its details in the first stage of its next pass (PHOTOS-IMPORT-008).
  Given the member's photo "PXL_1.jpg" was taken on 4 April 2019
  When the member adds the photo to the library today
  And the member opens Photos once Photos has read the photo's details
  Then the photo sits among the member's photos from April 2019, not among today's photos
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-014] A member sees the same date taken for a photo whichever computer or cloud read the file
  # Intent: confirmed
  # Note: Photos takes the time zone from the file's own offset tags and never from the time zone of the device that reads the file. Which time zone the panel prints the moment in is PHOTOS-IMPORT-016.
  Given the member's photo was taken at 10:29:21 in a place six hours behind UTC, and the file records that offset
  And the member's computers are set to different time zones
  When the member opens the photo's info panel on each computer and in cloud Photos
  Then every one of them shows a date taken that names the same moment, 10:29:21 at UTC−6, whichever time zone it prints the moment in
  And the photo sits at the same place in the library on each of them
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-015] A member sees a photo whose file names no time zone dated as if taken at UTC−4
  # Intent: confirmed
  # Suboptimal: The fallback time zone should be a library-wide setting that every device reads, so a member who lives elsewhere gets dates in the member's own time zone.
  # Note: UTC−4 is US Eastern daylight time. Photos never uses GPS or the reading device's time zone to fill the gap, so every device agrees.
  Given the member's photo records 10:29:21 on 4 April 2026 as its time taken, with no time zone
  When the member adds the photo to the library on any of the member's devices or in cloud Photos
  Then every device shows a date taken for the photo that names the moment 10:29:21 at UTC−4
  And every device places the photo at that same moment in the library
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-016] A member reads a photo's date taken in the info panel as the camera's clock showed it
  # Intent: unclear Q5
  # Test: photos/__tests__/photo-info-panel.test.tsx › "the web info panel > shows the date taken as the camera's clock showed it, at the offset the file records (PHOTOS-IMPORT-016)"
  # Test: photos-mobile/__tests__/info-fields.test.ts › "the info sheet's date taken > shows the date taken as the camera's clock showed it, at the offset the file records (PHOTOS-IMPORT-016)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-198
  # Fails with: photo-info-panel.test.tsx › "the web info panel > shows the date taken as the camera's clock showed it, at the offset the file records (PHOTOS-IMPORT-016)": expected '2026-04-04 16:29:21' to be '2026-04-04 10:29:21'
  # Fails with: info-fields.test.ts › "the info sheet's date taken > shows the date taken as the camera's clock showed it, at the offset the file records (PHOTOS-IMPORT-016)": expected '2026-04-04 16:29:21' to be '2026-04-04 10:29:21'
  # Defect: STA-198. The panel shows "2026-04-04 16:29:21", the moment in UTC with no zone, on the web and on the phone.
  Given the member's photo was taken at 10:29:21 on 4 April 2026 in a place six hours behind UTC, and the file records that offset
  When the member opens the photo's info panel
  Then the panel shows "Date taken" as "2026-04-04 10:29:21"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-017] A member sees no date taken for a photo whose file states none
  # Intent: unclear Q6
  # Test: photos/__tests__/photo-info-panel.test.tsx › "the web info panel > shows the date taken row with no value for a screenshot whose file states no time taken (PHOTOS-IMPORT-017)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-199
  # Fails with: photo-info-panel.test.tsx › "the web info panel > shows the date taken row with no value for a screenshot whose file states no time taken (PHOTOS-IMPORT-017)": expected '2026-11-30 08:15:00' to be ''
  # Defect: STA-199. The web panel shows the date the photo was added under "Date taken".
  # Note: The test asserts this scenario as written. Q6 recommends instead that the panel leaves the "Date taken" row out, as on the phone; an answer that picks it rewrites this scenario, its test and the `# Defect:` text in one commit.
  Given the member's screenshot carries no time taken in its file
  When the member opens the screenshot's info panel in Photos on the web
  Then the panel shows the "Date taken" row with no value
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-018] A member sees a photo stored sideways upright, in a tile of the upright shape
  # Intent: confirmed
  # Note: The info panel's "Orientation" row shows "Rotated 90° CW" (PHOTOS-IMPORT-022). A photo marked to turn 180° keeps its stored shape.
  Given the member's camera stored a portrait photo as a 4000 × 3000 frame marked to turn 90° clockwise
  When the member opens Photos
  Then the photo's tile shows the photo upright
  And the tile has the photo's upright portrait shape, taller than it is wide
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-019] A member finds a video in the library at the date the camera recorded it, not the date it was last saved
  # Intent: confirmed
  # Note: Photos prefers the QuickTime recording date, which carries a real time zone, over the container's general creation time, which an editing app rewrites.
  Given the member recorded a video on an iPhone in 2019
  And an editing app re-saved the video in 2026
  And Photos is running on the member's computer
  When the member copies the video into a watched folder
  And the member opens Photos once the video shows its poster frame
  Then the video sits among the member's photos and videos from 2019
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-020] A member sees a portrait video upright, in a portrait tile
  # Intent: confirmed
  Given the member recorded a portrait video on a phone, which stores it as a landscape frame marked to turn
  And Photos is running on the member's computer
  When the member copies the video into a watched folder
  And the member opens Photos once Photos has made the video's poster frame
  Then the video's tile is taller than it is wide
  And its poster frame shows the scene upright
```

## How a photo's details read

Photos on the web shows a photo's details in the viewer's info panel, and the phone shows them in its info sheet. Both list the same rows, in the same order and format, and each draws them its own way.

```gherkin
@local @cloud @mobile
Scenario: [PHOTOS-IMPORT-021] A member reads a photo's details in the same order on the web and on the phone
  # Intent: confirmed
  # Note: Photos offers the member no way to give a photo a title, so neither surface shows a "Title" row.
  Given the member's photo carries every detail Photos reads
  When the member opens the photo's details in Photos on the web and on the phone
  Then both list the rows in this order: "Filename", "Dimensions", "Megapixels", "MIME type", "File size", "Date taken", "Camera", "Aperture", "Exposure", "ISO", "Lens", "Orientation", "Location"
```

```gherkin
@local @cloud @mobile
Scenario Outline: [PHOTOS-IMPORT-022] A member reads a photo's dimensions, megapixels, file size, camera, aperture, orientation, and location in Photos' own format
  # Intent: confirmed
  # Note: The "Exposure" row prints what the device that read the file recorded. Photos on a computer and in the cloud record "1/120s". The date taken's format is PHOTOS-IMPORT-016.
  Given the member's photo has <fact>
  When the member opens the photo's details in Photos on the web or on the phone
  Then the "<row>" row reads "<value>"

  Examples:
    | fact                                        | row         | value                 |
    | a 4000 by 3000 pixel frame                  | Dimensions  | 4000 × 3000px         |
    | a 4000 by 3000 pixel frame                  | Megapixels  | 12.0 MP               |
    | a file of 2,097,152 bytes                   | File size   | 2.0 MB                |
    | a file of 1,536 bytes                       | File size   | 1.5 KB                |
    | the camera make Google and model Pixel 5    | Camera      | Google Pixel 5        |
    | an aperture of f/1.7                        | Aperture    | f/1.7                 |
    | an orientation that turns it 90° clockwise  | Orientation | Rotated 90° CW        |
    | the location 47.1234567, -122.7654321       | Location    | 47.12346, -122.76543  |
```

```gherkin
@cloud
Scenario: [PHOTOS-IMPORT-023] A member sees a blank "Dimensions" row in the web info panel for a photo whose size no device could read
  # Intent: confirmed
  # Test: photos/__tests__/photo-info-panel.test.tsx › "the web info panel > shows the dimensions row with no value and no megapixels row for a photo whose size nobody read (PHOTOS-IMPORT-023)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-200
  # Fails with: photo-info-panel.test.tsx › "the web info panel > shows the dimensions row with no value and no megapixels row for a photo whose size nobody read (PHOTOS-IMPORT-023)": expected '0 × 0px' to be ''
  # Defect: STA-200. The "Dimensions" row reads "0 × 0px".
  # Note: The web panel always keeps its five core rows, "Filename", "Dimensions", "MIME type", "File size", and "Date taken", with a blank value when one is unknown, and leaves out every other unknown row.
  Given the member uploaded "IMG_0042.HEIC" through "Upload Photo" in cloud Photos, in a browser that cannot show HEIC files
  And no device has made previews for the photo
  When the member opens the photo's info panel in cloud Photos
  Then the panel shows the "Dimensions" row with no value
  And the panel shows no "Megapixels" row
```

```gherkin
@mobile
Scenario: [PHOTOS-IMPORT-024] A member sees the phone's info sheet leave out every detail nobody has read
  # Intent: confirmed
  Given the member's library holds a photo whose file name, MIME type, and file size are known, and whose other details no device has read yet
  When the member opens the photo's info sheet on the phone
  Then the sheet shows only "Filename", "MIME type", and "File size"
```

## Previews in the grid

Photos keeps a ladder of preview sizes for each photo, smallest first, and makes only the sizes below the photo's own size. Each grid tile asks for the smallest size that covers the tile on screen, counted in the screen's real pixels. The sizes themselves are provisional and may change.

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-025] A member sees a blurred preview of a new photo before its thumbnail loads
  # Intent: confirmed
  # Note: The blurred version rides with the photo's other details, so it costs no extra download. Photos records it in the first stage of a pass, before any preview size (PHOTOS-IMPORT-008).
  Given the member's library holds a photo whose thumbnail has not loaded on this screen yet
  And Photos has read the photo once, so it knows its colours and shape
  When the member scrolls the photo into view
  Then the tile shows a blurred version of the photo at once
  And the thumbnail replaces the blurred version when it loads
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-026] A member sees each tile sharp at its size on screen, on a high-density screen too
  # Intent: confirmed
  # Note: The tile needs 540 pixels on its long edge, and Photos rounds up to the next size it makes. The tile asks for its preview only once it comes near the screen. A photo turned by its orientation is measured in its upright shape.
  Given the member views the grid on a screen with three device pixels to each CSS pixel
  And a landscape photo's tile is 180 by 120 CSS pixels
  When the tile loads
  Then the tile shows the photo's 640-pixel preview, not the 320-pixel one
  And a taller row of tiles shows a larger preview of the same photo
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-027] A member sees a tile show a smaller size while the right size is made, and then sharpen in place
  # Intent: confirmed
  # Note: A tile never fetches a size larger than the one it needs as a stand-in. In cloud Photos the tile asks the cloud to make the missing size (PHOTOS-IMPORT-031). On a computer, Photos' background pass makes it.
  Given the member's photo has its smallest preview sizes, but not the size its tile needs
  When the member scrolls the photo into view
  Then the tile shows the largest smaller size at once
  And the tile switches to the right size once it exists, without going blank or blurred in between
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-028] A member sees a small photo's own image in its tile before any preview exists
  # Intent: confirmed
  Given the member's photo file is 512 KB or smaller
  And Photos has made no preview for it yet
  When the member scrolls the photo into view
  Then the tile shows the photo itself
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-029] A member sees a spinner, not a large photo's full original, in its tile while its previews are made
  # Intent: confirmed
  # Note: When Photos has already read the photo's colours and shape, the blurred version shows under the spinner (PHOTOS-IMPORT-025).
  Given the member's photo file is larger than 512 KB
  And Photos has made no preview size for it yet
  When the member scrolls the photo into view
  Then the tile shows a spinner, not the photo itself
  And the tile shows the thumbnail once Photos has made it, without a reload
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-030] A member sees a tile whose image failed to load keep its preview and spinner, and load on a later try
  # Intent: confirmed
  # Note: Photos tries again after 5 seconds, doubling the wait up to one minute, and resets the wait whenever any tile on screen fills in.
  Given a tile's image fails to load because of a brief network error
  When the member keeps the grid open
  Then the tile keeps its blurred version and spinner and shows no broken-image icon
  And the tile shows its image after a later try, within 90 seconds of the network working again
```

```gherkin
@cloud
Scenario: [PHOTOS-IMPORT-031] A member who opens cloud Photos sees previews for photos that no computer has processed
  # Intent: confirmed
  # Note: Cloud Photos makes only the sizes the screen asks for, plus the two smallest sizes, a few photos at a time. The cloud reads JPEG, PNG, WebP, and AVIF photos (PHOTOS-IMPORT-036 covers the rest). A photo that a computer without Photos added through Drive takes the same path.
  Given the member uploaded JPEG photos larger than 512 KB through cloud Photos, and no computer running Photos holds their originals
  When the member opens cloud Photos and scrolls to the photos
  Then each tile on screen shows a spinner first, and then its thumbnail without a reload
  And a photo the member opens in the viewer shows a sharp image once cloud Photos has made the viewer's size
```

```gherkin
@cloud
Scenario: [PHOTOS-IMPORT-032] A member sees a tile whose preview the busy cloud could not make fill in later without a reload
  # Intent: unclear Q7
  # Test: photos/__tests__/photo-thumbnail-renditions.test.tsx › "a preview the busy cloud could not make at first > fills in once the deployment has room, without a reload (PHOTOS-IMPORT-032)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-201
  # Fails with: photo-thumbnail-renditions.test.tsx › "a preview the busy cloud could not make at first > fills in once the deployment has room, without a reload (PHOTOS-IMPORT-032)": the preview was asked for only once: expected 1 to be greater than 1
  # Defect: STA-201. Photos asks for the preview once, never again after the busy answer, so the tile keeps its spinner until the member reloads the page.
  Given the member opens cloud Photos on photos that have no previews yet
  And the deployment is too busy to make one tile's preview at the first request
  When the member keeps cloud Photos open
  Then that tile shows its thumbnail once the deployment has room, without a reload
```

## Photos the computer or the cloud cannot read

Photos on a computer reads HEIC and HEIF photos only on a Mac, through the Mac's own decoder. Photos reads a camera raw file through the full-size JPEG preview that the camera stores inside it. Cloud Photos reads only JPEG, PNG, WebP, and AVIF photos. A photo whose previews a computer or a phone already made shows those previews everywhere, whatever the format.

```gherkin
@local
Scenario: [PHOTOS-IMPORT-033] A member on a Mac sees HEIC photos from a watched folder with their previews
  # Intent: confirmed
  # Note: The previews reach the cloud with the computer's other files, so cloud Photos shows the same photos with their previews.
  Given Photos is running on the member's Mac
  When the member copies iPhone photos saved as HEIC files into a watched folder
  And the member opens Photos in a browser that cannot show HEIC files itself, once Photos' pass has reached the photos
  Then each HEIC photo's tile shows its thumbnail
  And the viewer shows each photo sharp at its larger sizes
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-034] A member sees a camera raw photo as the camera's own full-size preview
  # Intent: confirmed
  # Note: Photos takes the largest preview inside the file and skips the small thumbnail the camera also stores. Camera raw files are typed as images (SHARED-005 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)).
  Given Photos is running on the member's computer
  And the member's camera stores a full-size JPEG preview inside each raw file
  When the member copies the camera's DNG files into a watched folder
  And the member opens Photos
  Then each raw photo's tile and the viewer show the picture the camera showed on its own screen
  And the viewer's largest size is no larger than the camera's preview
```

```gherkin
@local
Scenario Outline: [PHOTOS-IMPORT-035] A member sees "Cannot be displayed" and an accurate explanation on a photo the computer cannot read, for a HEIC photo off a Mac and a raw file with no preview
  # Intent: unclear Q8
  # Test: photos/__tests__/photo-thumbnail-renditions.test.tsx › "nothing here can derive it > explains on this computer why the photo cannot be shown, and promises no fix this computer will not make (PHOTOS-IMPORT-035)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-202
  # Fails with: photo-thumbnail-renditions.test.tsx › "nothing here can derive it > explains on this computer why the photo cannot be shown, and promises no fix this computer will not make (PHOTOS-IMPORT-035)": image/heic: expected 'This photo is stored in a format this…' not to match /fix this automatically|machine that …/i; the raw row alone: image/nef: the same
  # Defect: STA-202. In both rows the explanation says that the server cannot read the format, and that opening Photos on the machine that holds the photo, or on the mobile app, will fix it automatically.
  Given Photos is running on the member's computer
  And the member copied <photo> into a watched folder
  When the member opens Photos once Photos' pass has reached the photo
  Then the photo's tile shows "Cannot be displayed" and a round "i" button
  And pressing the button explains that <reason>, and that the photo itself is safe and unchanged
  And the explanation promises no fix that this computer will not make

  Examples:
    | photo                                         | reason                                         |
    | a HEIC photo, on a computer that is not a Mac | this computer cannot read HEIC photos          |
    | a raw file that holds no JPEG preview          | the file holds no picture that Photos can show |
```

```gherkin
@cloud
Scenario: [PHOTOS-IMPORT-036] A member sees "Cannot be displayed" and an accurate explanation in cloud Photos on a photo nothing can make previews for
  # Intent: unclear Q9
  # Test: photos/__tests__/photo-thumbnail-renditions.test.tsx › "nothing in cloud Photos can derive it > explains that cloud Photos cannot read HEIC photos, and promises no fix that no device will make (PHOTOS-IMPORT-036)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-202
  # Fails with: photo-thumbnail-renditions.test.tsx › "nothing in cloud Photos can derive it > explains that cloud Photos cannot read HEIC photos, and promises no fix that no device will make (PHOTOS-IMPORT-036)": expected 'This photo is stored in a format this…' not to match /fix this automatically|machine that …/i
  # Defect: STA-202. The explanation says that opening Photos on the machine that holds the photo, or on the mobile app, will fix it automatically, although no machine holds a photo uploaded through cloud Photos.
  Given the member uploaded "IMG_0042.HEIC" through "Upload Photo" in cloud Photos
  And no device has made previews for the photo
  When the member scrolls the photo into view in cloud Photos
  Then the photo's tile shows "Cannot be displayed" and a round "i" button
  And pressing the button explains that cloud Photos cannot read HEIC photos, and that the photo itself is safe and unchanged
  And the explanation promises no fix that no device will make
```

## Videos

Photos on a computer makes each video's poster frames and its playable copy, a smaller WebM file that every current browser plays. No other device makes them: a phone has no video encoder, and the cloud makes no video previews. Photos on a computer therefore fetches a video's original from the cloud when the computer lacks it, which no still photo gets.

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-037] A member sees a video in the grid as a poster frame with a play mark
  # Intent: confirmed
  # Note: The play mark shows on a video's tile before the poster arrives too, and the poster replaces the empty tile without a reload. Poster frames stay on every device offline (RESIDENCY-002 and RESIDENCY-006 in starkeep-core's residency-and-stand-ins.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md)).
  Given the member's library holds a video that Photos on a computer has processed
  When the member opens Photos
  Then the video's tile shows a frame from the video with a white play mark over it
  And a still photo's tile shows no play mark
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-038] A member plays a video on the computer that holds it before its playable copy exists
  # Intent: confirmed
  # Note: Once the playable copy exists, the viewer plays the copy instead. Seeking works because every file answer supports ranges (SHARED-101 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)).
  Given the member copied an MP4 video recorded in H.264 into a watched folder a moment ago
  And Photos has not made the video's playable copy yet
  When the member opens the video in Photos on that computer
  Then the video plays from the original, with the player's controls
```

```gherkin
@cloud
Scenario: [PHOTOS-IMPORT-039] A member plays a video in cloud Photos from its playable copy
  # Intent: confirmed
  # Note: Cloud Photos plays only the playable copy and never streams the original, which may be far larger. A visitor's public link to a video plays the same copy once it exists, and the original until then (SHARED-153 and SHARED-212 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md)).
  Given Photos on the member's computer made a video's playable copy, and the copy reached the cloud
  When the member opens the video in cloud Photos
  Then the video plays with the player's controls
  And the member can skip to any point in the video
```

```gherkin
@cloud
Scenario: [PHOTOS-IMPORT-040] A member sees "Video data is syncing…" over the poster while cloud Photos has no playable copy yet
  # Intent: confirmed
  Given the member's video shows its poster frame in cloud Photos
  And its playable copy, which a computer running Photos made, has not reached the cloud yet
  When the member opens the video in cloud Photos
  Then the viewer shows the poster frame with "Video data is syncing…" along the bottom of the viewer
  And the viewer offers no play button
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-041] A member whose browser cannot play a video's original learns that the video is waiting for its playable copy
  # Intent: unclear Q10
  # Test: photos/__tests__/video-player.test.tsx › "VideoPlayer > says the video plays once Photos has made a copy this browser can play, then plays the copy (PHOTOS-IMPORT-041)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-203
  # Fails with: video-player.test.tsx › "VideoPlayer > says the video plays once Photos has made a copy this browser can play, then plays the copy (PHOTOS-IMPORT-041)": expected 'Video data is syncing…' to match /copy this browser can play/i
  # Defect: STA-203. The viewer shows "Video data is syncing…", although the video's file sits on this computer and nothing is syncing.
  Given the member copied an iPhone video recorded in HEVC into a watched folder on a computer
  And the member's browser cannot play HEVC video
  And Photos has not made the video's playable copy yet
  When the member opens the video in Photos on that computer
  Then the viewer says that the video will play once Photos has made a copy this browser can play
  And the viewer plays the copy once it exists, without the member reopening the video
```

```gherkin
@local @cloud
Scenario: [PHOTOS-IMPORT-042] A member plays a phone video in cloud Photos once a computer running Photos has made its playable copy
  # Intent: confirmed
  # Note: Photos on the computer fetches the video's original from the cloud, makes the poster frames and the playable copy, and sends them back to the cloud. A phone video shows on the computer while its upload runs (SYNC-013 in starkeep-core's sync.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md)). How long a video's upload takes from the phone is BYTES-014 in starkeep-core's uploads-and-file-bytes.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md).
  Given Photos is running on the member's computer
  And the member's phone finished uploading a video that the member recorded on it
  When the member opens the video in cloud Photos after Photos on the computer has had time to make its playable copy
  Then the video plays with the player's controls
```

```gherkin
@cloud
Scenario: [PHOTOS-IMPORT-043] A member with no computer running Photos learns why phone videos do not play in cloud Photos
  # Intent: unclear Q11
  # Test: photos/__tests__/video-player.test.tsx › "VideoPlayer in cloud Photos > says a phone video becomes playable once Photos runs on one of the member's computers (PHOTOS-IMPORT-043)"
  # Result: failing since 2026-12-11 (unit, df32e8b): fails as expected, STA-204
  # Fails with: video-player.test.tsx › "VideoPlayer in cloud Photos > says a phone video becomes playable once Photos runs on one of the member's computers (PHOTOS-IMPORT-043)": expected 'Video data is syncing…' to match /once Photos runs on (one of )?your c…/i
  # Defect: STA-204. The viewer shows "Video data is syncing…" with no end.
  # Note: The test asserts this scenario as written. Q11 recommends instead that cloud Photos makes the playable copy itself; an answer that picks it rewrites this scenario, its test and the `# Defect:` text in one commit.
  Given the member uses Photos on a phone and in the cloud, and no computer of the member's runs Photos
  And the member's phone finished uploading a video
  When the member opens the video in cloud Photos
  Then the viewer says that the video becomes playable here once Photos runs on one of the member's computers
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-044] A member whose computer lacks the video tools learns why videos get no previews there
  # Intent: unclear Q12
  # Test: photos/e2e/photos-system-flows.spec.ts › "a computer without ffmpeg › says the computer needs ffmpeg, and shows video tiles with their play mark and no spinner (PHOTOS-IMPORT-044)"
  # Result: failing since 2026-12-11 (e2e, d97b16d): fails as expected, STA-205
  # Fails with: photos/e2e/photos-system-flows.spec.ts › "a computer without ffmpeg › says the computer needs ffmpeg, and shows video tiles with their play mark and no spinner (PHOTOS-IMPORT-044)": expect(locator).toContainText(expected) failed; locator('body'); Expected pattern: /\bffmpeg\b/i; Received string: "PhotosAlbumsAdd Photo⚙"; and for each video tile, getByTestId('tile-loading-spinner'): Expected: 0; Received: 1
  # Defect: STA-205. Photos says nothing about ffmpeg, and each video tile keeps its play mark and a spinner with no poster.
  Given Photos is running on a computer that has no ffmpeg installed
  When the member copies videos into a watched folder
  And the member opens Photos
  Then Photos says that this computer needs ffmpeg to make video posters and playable copies
  And the video tiles show their play mark without an endless spinner
```

```gherkin
@local
Scenario: [PHOTOS-IMPORT-045] A local operator finds that a phone video's original does not stay on the computer after Photos made its playable copy
  # Intent: unclear Q13
  # Result: no test yet
  # Defect: STA-206. The original stays on the computer until the local operator runs "Free up space", although the computer's video ceiling keeps no original.
  # Note: starkeep-core's RESIDENCY-145 holds the test that showed the defect, because a phone's upload reaches the computer only through a cloud, and the local stack of tier 2 has none. One answer settles Q13 and starkeep-core Q66, the question of RESIDENCY-145.
  Given Photos is running on the local operator's computer
  And nobody changed the computer's ceilings, and "Keep originals here" is off
  And a member's phone uploaded a video, and Photos on the computer made the video's playable copy
  When the local operator opens the Storage page
  Then the Videos row of the ceilings table does not count the video's original under "Originals here"
```
