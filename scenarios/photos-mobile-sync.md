# Photos on the phone: imports, background backup, and the phone's own previews

This file specifies what Photos on an Android phone brings in from the phone's camera roll, how the phone backs photos up while Photos is closed and while it is open, how soon an open Photos shows a change from another device, which network, battery, and storage conditions hold that work back, the previews the phone makes and keeps for its own photos, and what an update of Photos or of the cloud does to the phone's library and its syncs. Every scenario has the member as its actor, except where a title names the cloud operator. Photos on the phone needs no sign-in for the photos the phone holds, and signing in buys sync with the member's deployment.

The scenario conventions live in [README.md](README.md).

Related files:

- [photos-mobile.md](photos-mobile.md): the first-run screen, the photo access prompt, the grid and the viewer, sign-in, and the Settings screen's Sync and Storage sections, including when the open app uploads and "Sync now"
- [photos-import-and-processing.md](photos-import-and-processing.md): the details read from each file on the computer, and the info rows the phone shares with the web
- [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md): how photos from the phone look in cloud Photos
- starkeep-core [sync.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md): photos reaching the member's other devices
- starkeep-core [uploads-and-file-bytes.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md): upload order, large videos, retries, and files awaiting upload
- starkeep-core [residency-and-stand-ins.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md): which sizes a phone keeps under its ceilings, and freeing up space
- starkeep-core [common-data.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md): deletion, the trash window, and restore

## What an import brings in

### Photos and videos from the camera roll

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-001] A member sees a photo that a messaging app saved on the phone appear in Photos
  # Intent: confirmed
  # Note: Photos brings in every photo and video that Android lists in the phone's media library, whichever app saved it.
  Given Photos on the member's phone has imported the camera roll before
  And a messaging app saved a photo that a friend sent to the member
  When the member opens Photos
  Then the grid shows the friend's photo beside the photos the phone's camera took
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-002] A member finds no audio recordings from the phone in Photos
  # Intent: confirmed
  Given Photos on the member's phone has imported the camera roll before
  And the member recorded a voice clip with the phone's recorder app
  When the member opens Photos
  Then the grid does not show the voice clip
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-003] A member whose phone holds years of photos is offered the photos older than two weeks
  # Intent: unclear
  # Test: photos-mobile/__ui_tests__/photos-notices.test.tsx › "a phone that holds years of photos, after its first import › offers a way to add the photos older than two weeks (PHOTOS-MOBSYNC-003)"
  # Test: photos-mobile/__tests__/import.test.ts › "importing against a watermark > imports the reach on a first look, and nothing older"
  # Coverage: partial. The screen test runs over a mocked library, and the import test checks the two-week reach apart from the screen.
  Given the member's phone holds photos from the last five years
  And the member chose "Import without signing in" when Photos first ran on the phone, and allowed Photos to read the phone's photos
  When the member opens Photos after the first import finishes
  Then the grid shows the photos that appeared on the phone in the last two weeks
  And Photos offers the member a way to add the older photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-004] A member whose phone took 300 photos in the last two weeks sees all of them without reopening Photos
  # Intent: unclear
  # Test: photos-mobile/__ui_tests__/foreground-work.test.tsx › "a phone that took 300 photos in the last two weeks › shows all 300 photos while the member keeps Photos open for five minutes (PHOTOS-MOBSYNC-004)"
  # Coverage: partial. The test stands in for the library's import pass and counts the photos imported, not the grid's tiles. It starts with the library open, after the dialog and the permission.
  Given the member's phone took 300 photos in the last two weeks
  And the member chose "Import without signing in" when Photos first ran on the phone
  When the member chooses "Import" in the dialog that follows, allows Photos to read the phone's photos when Android asks, and keeps Photos open for five minutes
  Then the grid shows all 300 photos
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-005] A member sees a 400 MB video recorded on the phone in Photos, with its poster frame
  # Intent: confirmed
  # Note: The upload of a large video is BYTES-014 and BYTES-016 in starkeep-core's uploads-and-file-bytes.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md). The tile's play mark and length are PHOTOS-MOB-013 in photos-mobile.md.
  Given Photos on the member's phone has imported the camera roll before
  And the member recorded a 400 MB video with the phone's camera app
  When the member opens Photos
  Then the grid shows the video's tile with a frame from the video
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-006] A member sees a photo larger than 64 MB from the phone in Photos
  # Intent: confirmed
  # Test: photos-mobile/__tests__/import.test.ts › "assets hashed by the native streaming digest > imports a 70 MB panorama, a still above the in-memory ceiling (PHOTOS-MOBSYNC-006)"
  # Coverage: partial. The test checks the record the grid's tile comes from, not the tile.
  Given Photos on the member's phone has imported the camera roll before
  And the member's camera app saved a 70 MB panorama photo
  When the member opens Photos
  Then the grid shows the panorama
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-007] A member finds a video recorded on the phone at the moment it was recorded
  # Intent: confirmed
  # Note: The phone reads the recording moment from the video itself, as the computer does (PHOTOS-IMPORT-019 in photos-import-and-processing.md).
  Given Photos on the member's phone has imported the camera roll before
  And the member copied onto the phone today a video the member recorded in 2019
  When the member opens Photos and scrolls to the member's photos from 2019
  Then the video sits among the photos and videos from 2019
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-008] A member sees a portrait video from the phone in a portrait tile in cloud Photos
  # Intent: confirmed
  # Note: The phone records the video's displayed size rather than the size of its stored frame. The computer's path is PHOTOS-IMPORT-020 in photos-import-and-processing.md.
  Given the member's phone is signed in
  And the member recorded a video with the phone held upright, and the phone has sent it to the cloud
  When the member opens cloud Photos and scrolls to the video
  Then the video's tile is taller than it is wide
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-009] A member finds a HEIC photo taken on the phone among the photos taken the same day
  # Intent: confirmed
  # Test: photos-mobile/__tests__/import.test.ts › "where a new HEIC photo sits in the grid > puts a HEIC photo taken a moment ago at the top of the grid, with today's photos (PHOTOS-MOBSYNC-009)"
  Given Photos on the member's phone has imported the camera roll before
  And the member's camera app saves photos as HEIC files
  And the member took a photo a moment ago
  When the member opens Photos
  Then the new photo sits at the top of the grid with the other photos taken today
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-010] A member who copies a photo from the computer to the phone sees it once in Photos
  # Intent: confirmed
  # Note: The same file under the same name is one photo everywhere. A copy saved under another name is a second photo that shares the stored file (SYNC-005 in starkeep-core's sync.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md)).
  Given the member's phone is signed in, and the phone's grid shows a beach photo that the member added on the computer as "beach.jpg"
  When the member copies the same "beach.jpg" from the computer onto the phone, and opens Photos
  Then the grid shows the beach photo once
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-040] A member reads where a video recorded on the phone was taken
  # Intent: confirmed
  # Note: The rows the info sheet shows are PHOTOS-IMPORT-021 in photos-import-and-processing.md.
  Given the member allowed Photos to read the phone's photos
  And the member recorded a video in a park with the phone's camera app, with the camera saving locations
  When the member opens the video in Photos and opens its info sheet
  Then the info sheet shows a "Location" row with the park's coordinates
```

### Photos edited or removed in another app

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-011] A member who edits a photo in another app sees the edited version in Photos
  # Intent: confirmed
  Given Photos on the member's phone imported a photo the member took
  When the member crops the photo in an editing app that saves over the original, and opens Photos
  Then the grid shows the cropped photo
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-012] A member who edits a photo in another app keeps the version from before the edit in Photos
  # Intent: unclear
  # Note: The earlier version opens from the cloud, because the phone no longer holds its file.
  Given the member's phone is signed in, and a photo the member took has reached the cloud
  When the member crops the photo in an editing app that saves over the original, and opens Photos
  Then the grid also shows the photo as it was before the crop
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-013] A member who removes an uploaded photo from the camera roll still sees it in Photos
  # Intent: confirmed
  # Note: A photo removed from the camera roll before its original uploaded is BYTES-011 in starkeep-core's uploads-and-file-bytes.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/uploads-and-file-bytes.md). The computer keeps a removed watched file the same way (LDS-053 in starkeep-core's local-data-server.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/local-data-server.md)). Deleting the photo in Photos removes it from the library (PHOTOS-MOB-047 in photos-mobile.md).
  Given the member's phone is signed in, and a photo the member took has reached the cloud
  When the member deletes the photo in the phone's gallery app, and opens Photos
  Then the grid still shows the photo
  And the photo opens in the viewer
```

### Deleted photos

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-014] A member who deletes a phone photo in cloud Photos does not see it return on the phone
  # Intent: confirmed
  # Note: A deletion made on the phone is PHOTOS-MOB-047 to PHOTOS-MOB-050 in photos-mobile.md. A deletion reaching the member's devices is SHARED-110 in starkeep-core's common-data.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/common-data.md).
  Given the member's phone is signed in, and a photo the member took has reached the cloud
  And the member deleted the photo in cloud Photos, and the photo has left the phone's grid
  And the photo's file is still in the phone's camera roll
  When the member opens Photos on the phone the next day
  Then the grid does not show the photo
```

### After a reinstall

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-015] A member who reinstalls Photos and signs in first sees each photo once
  # Intent: confirmed
  # Note: Clearing Photos' storage in Android's settings starts the phone from the same fresh library. The first-run screen and the wait for the library are PHOTOS-MOB-003 and PHOTOS-MOB-086 in photos-mobile.md.
  Given the member's phone took 50 photos last week, and they all reached the member's cloud library
  And the member reinstalled Photos on the phone, signed in from the first-run screen, and waited for the library to arrive
  When the member allows Photos to read the phone's photos when Android asks, and scrolls through last week in the grid
  Then the grid shows each of the 50 photos once
  And cloud Photos shows each of the 50 photos once
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-016] A member who reinstalls Photos and signs in first does not see deleted photos come back
  # Intent: confirmed
  Given the member deleted 3 photos that the phone took last week in Photos on the signed-in phone, and their files stayed in the camera roll
  And the member reinstalled Photos on the phone, signed in from the first-run screen, and waited for the library to arrive
  When the member allows Photos to read the phone's photos when Android asks, and scrolls through last week in the grid
  Then the grid does not show the 3 photos
  And cloud Photos does not show the 3 photos
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-017] A member who reinstalls Photos and imports before the library arrives does not see deleted photos come back
  # Intent: unclear
  # Test: photos-mobile/__tests__/mobile-import-sync.test.ts › "a phone reinstalled after its member deleted a photo > keeps the deleted photo away after an import that ran before the library arrived (PHOTOS-MOBSYNC-017)"
  # Coverage: partial. The test deletes one photo rather than three, and checks the phone's and the cloud's records rather than the two grids.
  Given the member deleted 3 photos that the phone took last week in Photos on the signed-in phone, and their files stayed in the camera roll
  And the member reinstalled Photos on the phone, signed in, chose "Import without waiting" before the library arrived, and allowed Photos to read the phone's photos
  When the member waits until the library has arrived, and scrolls through last week in the grid
  Then the grid does not show the 3 photos
  And cloud Photos does not show the 3 photos
```

## While Photos is closed

### Background backup

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-018] A member sees a photo taken with Photos closed on the computer within five minutes
  # Intent: confirmed
  # Note: Android starts Photos' background work up to a minute after the camera saves a photo. When Android allows the work depends on how recently the member used Photos (PHOTOS-MOBSYNC-020). A photo taken on a phone reaching the computer is SYNC-002 in starkeep-core's sync.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md).
  Given the member's phone is signed in and on Wi-Fi, with Battery Saver off
  And the member used Photos on the phone earlier today
  And Photos runs on the member's computer, signed in to the same deployment
  When the member takes a photo with the phone's camera app and leaves Photos closed
  Then Photos on the computer shows the photo within five minutes
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-019] A member who takes 100 photos with Photos closed finds all of them on the computer the next morning
  # Intent: confirmed
  # Note: Each background window brings in up to 20 photos, the oldest first, so a large batch takes several windows.
  Given the member's phone is signed in, and the member used Photos on the phone earlier today
  And Photos runs on the member's computer, signed in to the same deployment
  When the member takes 100 photos in an evening with Photos closed, and leaves the phone charging on Wi-Fi overnight
  Then Photos on the computer shows all 100 photos the next morning
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-020] A member who has not opened Photos for days still sees a new photo on the computer within an hour
  # Intent: unclear
  # Review: Suspected defect STA-221, not yet observed. The photo can wait until the member next opens Photos or charges the phone. Android's scheduling over days cannot be observed in any tier; the work request's constraints match the scenario (photos-mobile/modules/starkeep-media-trigger/android/src/test/java/app/starkeep/mediatrigger/MediaTriggerWorkerTest.kt › "the request triggers on images and video, and asks for no network, charging or idle phone (PHOTOS-MOBSYNC-020)").
  Given the member's phone is signed in and on Wi-Fi, with Battery Saver off
  And the member has not opened Photos on the phone for a week
  And Photos runs on the member's computer, signed in to the same deployment
  When the member takes a photo with the phone's camera app and leaves Photos closed
  Then Photos on the computer shows the photo within an hour
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-021] A member whose Wi-Fi stopped answering during a backup sees later photos reach the computer once it works again
  # Intent: confirmed
  # Note: A background window gives up on a stalled connection when the window ends, and the next window starts afresh.
  Given the member's phone is signed in, and the member used Photos on the phone earlier today
  And the phone's Wi-Fi stopped answering, while still connected, during a background backup
  And Photos runs on the member's computer, signed in to the same deployment
  When the member takes another photo with Photos closed after the Wi-Fi works again
  Then Photos on the computer shows the new photo within five minutes
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-432] A member who left Photos closed overnight finds a photo added on the computer on the phone with no network
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a phone whose Photos was closed overnight > shows the computer's photo the next morning with no network (PHOTOS-MOBSYNC-432)"
  # Test: photos-mobile/__ui_tests__/foreground-work.test.tsx › "an open Photos on a cloud that offers change notices › holds no connection in the background, and one again after a return (PHOTOS-MOBSYNC-432)"
  # Coverage: partial. The test runs the background work itself, and no test waits for Android to start it.
  # Note: Photos' background work asks the cloud for changes at most every 15 minutes, and Android decides when the work runs. On mobile data the photo's files wait for Wi-Fi.
  Given the member's phone is signed in and on Wi-Fi, with Battery Saver off
  And the member used Photos on the phone earlier today, and Photos is closed now
  When the member adds a photo on the computer, and leaves the phone charging on Wi-Fi overnight
  And the member opens Photos on the phone the next morning with no network connection
  Then the phone's grid shows the photo
```

### Battery Saver and power

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-022] A member whose phone is in Battery Saver finds photos taken with Photos closed stay off the computer while Battery Saver is on
  # Intent: confirmed
  # Note: Battery Saver stops Android from giving Photos network access in the background. Opening Photos on Wi-Fi sends the photo (PHOTOS-MOBSYNC-032).
  Given the member's phone is signed in and on Wi-Fi, with Battery Saver on
  And Photos runs on the member's computer, signed in to the same deployment
  When the member takes a photo with the phone's camera app, leaves Photos closed, and keeps Battery Saver on all afternoon
  Then Photos on the computer does not show the photo that afternoon
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-023] A member whose phone is in Battery Saver learns that the phone's backup is paused
  # Intent: unclear
  # Test: photos-mobile/__ui_tests__/photos-notices.test.tsx › "a signed-in phone in Battery Saver › says in Settings that photos taken while Photos is closed wait until Battery Saver is off (PHOTOS-MOBSYNC-023)"
  Given the member's phone is signed in, with Battery Saver on
  When the member opens Settings in Photos
  Then Photos says that photos taken while Photos is closed wait until Battery Saver is off
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-024] A member whose phone stays below half battery sees its new photos on the computer offline at 1280 pixels at most
  # Intent: confirmed
  # Note: The phone makes the sizes up to 1280 pixels on any battery, and the 2560-pixel and canonical sizes only while charging or above half battery. Opening the photo on the phone makes the screen's size at once (PHOTOS-MOBSYNC-037). Cloud Photos makes a size itself once the original has reached the cloud (PHOTOS-SHARE-064 in photos-sharing-and-cloud.md).
  Given the member's phone is signed in and on Wi-Fi, unplugged all day with the battery below half and Battery Saver off
  And Photos runs on the member's computer, signed in to the same deployment with the default ceilings, and the computer stays online all day
  And the member took a 4000-pixel photo with the phone, and has not opened it on the phone or in cloud Photos
  When the member opens the photo in Photos on the computer that evening with the computer offline
  Then the computer shows the photo at 1280 pixels at most
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-025] A member whose phone charged overnight sees its new photos on the computer offline at 2560 pixels
  # Intent: confirmed
  Given the member's phone is signed in, and the member took a 4000-pixel photo with the phone while the battery was below half
  And Photos runs on the member's computer, signed in to the same deployment with the default ceilings
  And the phone charged overnight on Wi-Fi, and the computer stayed online overnight
  When the member opens the photo in Photos on the computer the next morning with the computer offline
  Then the computer shows the photo at 2560 pixels
```

### Mobile data

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-026] A member whose phone is on mobile data finds a photo taken with Photos closed stays off the computer while on mobile data
  # Intent: unclear
  # Note: The photo goes up at the phone's first background window on Wi-Fi, or when the member taps "Sync now" (PHOTOS-MOB-073 in photos-mobile.md). Captions sync over mobile data (PHOTOS-MOB-045). A blurred preview shows only while a file that exists is loading (PHOTOS-IMPORT-025 in photos-import-and-processing.md). The photo can hold an empty place on the computer for a moment before the grid closes the gap (PHOTOS-SHARE-065 in photos-sharing-and-cloud.md).
  # Note: Photos on the computer shows the photo once sync downloads a file for it to the computer. A file that has reached the cloud but not the computer does not show the photo yet.
  # Note: Coverage: E2e (`test:e2e`): `photos/e2e/photos-app.spec.ts` › "a photo whose files have not reached the computer" covers the computer's side, with a record whose bytes are not on the computer. No test drives the phone.
  Given the member's phone is signed in and on mobile data, and the member used Photos on the phone earlier today
  And Photos runs on the member's computer, signed in to the same deployment
  When the member takes a photo with Photos closed, and keeps the phone on mobile data all afternoon
  Then Photos on the computer does not show the photo that afternoon, not even as a blurred preview
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-027] A member whose phone uses another phone's hotspot finds new photos stay off the computer while on the hotspot
  # Intent: confirmed
  # Test: photos-mobile/__tests__/device-state.test.ts › "network > treats a Wi-Fi network that Android marks metered, such as another phone's hotspot, as metered (PHOTOS-MOBSYNC-027)"
  # Coverage: partial. The test checks the phone's decision to upload, not what the computer shows.
  # Note: The photo can hold an empty place on the computer for a moment before the grid closes the gap (PHOTOS-SHARE-065 in photos-sharing-and-cloud.md).
  # Note: Coverage: E2e (`test:e2e`): `photos/e2e/photos-app.spec.ts` › "a photo whose files have not reached the computer" covers the computer's side, with a record whose bytes are not on the computer. No test drives the phone.
  Given the member's phone is signed in and joined the hotspot of another phone, and the member used Photos on the phone earlier today
  And Photos runs on the member's computer, signed in to the same deployment
  When the member takes a photo with Photos closed, and keeps the phone on the hotspot all afternoon
  Then Photos on the computer does not show the photo that afternoon, not even as a blurred preview
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-028] A member with Photos open on mobile data sees a photo added on the computer within a minute when the phone gets no change notices
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a cloud from before change notices > shows a photo from the computer within a minute on mobile data (PHOTOS-MOBSYNC-028)"
  # Coverage: partial. The test runs over a fake cloud and a scripted network, and checks the photos that the grid lists, not the tiles.
  # Note: PHOTOS-MOBSYNC-433 states how soon the photo arrives with change notices. The phone downloads the grid's small previews over any network. The full-size photo waits for Wi-Fi. A photo with no preview in the cloud stays off the grid (PHOTOS-MOBSYNC-041). Implementation gap: when the photo's preview record reaches the phone before the preview's file reaches the cloud, the tile's one download fails, and the grid shows the photo's blurred preview until the member leaves Photos and comes back.
  Given the member's phone is signed in and on mobile data
  And the cloud runs a version from before change notices
  And a photo the member added on the computer shows in cloud Photos with its thumbnail
  When the member keeps Photos open on the phone without tapping "Sync now"
  Then the phone's grid shows the photo's thumbnail within a minute
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-041] A member with Photos open on mobile data does not see a photo that has no preview in the cloud
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-network.test.ts › "a phone that joins Wi-Fi with Photos open > shows a photo that has no preview in the cloud, and not before (PHOTOS-MOBSYNC-041)"
  # Test: photos-mobile/__ui_tests__/full-photos.test.tsx › "a phone that joins Wi-Fi with Photos open › shows a photo of a camera's size that has no preview in the cloud (PHOTOS-MOBSYNC-041)"
  # Coverage: partial. The tests script the network, and check the photos that the grid lists, not the tiles.
  # Note: "Sync now" on mobile data brings a small photo at once (PHOTOS-MOB-073 in photos-mobile.md), and a photo of a camera's size still waits for Wi-Fi. PHOTOS-MOBSYNC-485 states which of these photos arrive on Wi-Fi. A blurred preview shows only while a file that exists is loading (PHOTOS-IMPORT-025 in photos-import-and-processing.md).
  Given the member's phone is signed in and on mobile data
  And the cloud holds the original of a photo added on the computer, but none of its previews
  When the member keeps Photos open on the phone for five minutes without tapping "Sync now"
  Then the phone's grid does not show the photo, not even as a blurred preview
  And the grid shows the photo once the phone joins Wi-Fi
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-485] A member on Wi-Fi who scrolls to a photo without a preview sees the photo
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/full-photos.test.tsx › "a member on Wi-Fi who scrolls › to a photo without a preview sees the photo at its place (PHOTOS-MOBSYNC-485)"
  # Coverage: partial. The test checks which file the grid gives the tile, and draws no picture. No test opens the photo in the viewer.
  # Note: The phone downloads the full photo, because no smaller file exists, and shows the photo's preview once one reaches the cloud. A photo added in the last five minutes waits, because its previews usually follow.
  # Note: The phone does not download a GIF or AVIF photo in full (PHOTOS-MOBSYNC-645), a camera raw photo (PHOTOS-MOBSYNC-487) or a TIFF photo.
  Given the member uploaded a 4 MB photo from 2015 in cloud Photos yesterday, and nobody has scrolled to it since
  And the member's phone is signed in and on Wi-Fi, with Photos open
  When the member scrolls to 2015 in the phone's grid and waits
  Then the photo's tile shows the picture, not only a blurred preview
  And the photo opens on the whole screen
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-486] A member who adds 2,000 photos on the computer finds that the phone did not download them all in full
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/full-photos.test.tsx › "2,000 photos from the computer whose previews take twenty minutes › leave the phone with previews, and with few of the photos in full (PHOTOS-MOBSYNC-486)"
  # Test: photos-mobile/__tests__/waiting-photos.test.ts › "an import of a photo every ten seconds, with nobody at the phone > downloads at most one windowful an hour when the previews take six minutes (PHOTOS-MOBSYNC-486)"
  # Test: photos-mobile/__tests__/waiting-photos.test.ts › "an import of a photo every ten seconds, with nobody at the phone > downloads at most one windowful an hour when the phone's clock runs ten minutes ahead (PHOTOS-MOBSYNC-486)"
  # Coverage: partial. The tests count the photos that a fake cloud sends in full, and measure no storage.
  # Note: The phone downloads a photo in full only near the tiles on screen (PHOTOS-MOBSYNC-485). While nobody scrolls, it downloads at most one screen and one page of them in an hour. A scroll, a pull on the grid, "Sync now" or a return to Photos brings the next ones at once.
  Given the member's phone is signed in and on Wi-Fi, with Photos open at the top of the grid
  When the member adds 2,000 photos of about 4 MB each on the computer, and leaves the phone untouched until all their previews are in the cloud
  Then the phone's grid shows the photos
  And Photos' storage details in Android's app settings show that Photos grew by less than 2 GB, although the photos hold 8 GB
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-487] A member whose cloud holds a camera raw photo without a preview does not see the photo on the phone
  # Intent: unclear
  # Test: photos-mobile/__tests__/waiting-photos.test.ts › "a file that the phone never downloads by itself > is image/dng"
  # Coverage: partial. The test checks that the phone downloads no such file, and draws no grid.
  # Note: The phone may be unable to draw a camera raw file, which often holds 25 MB or more. A computer with Photos makes previews of the photo, and the phone then shows them (PHOTOS-IMPORT-034 in photos-import-and-processing.md).
  Given the member uploaded the camera raw photo "IMG_0042.DNG" in cloud Photos yesterday, and the cloud holds no preview of it
  And the member's phone is signed in and on Wi-Fi, with Photos open
  When the member scrolls to the photo's date in the phone's grid
  Then the grid does not show the photo
  And the phone does not download the file
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-645] A member whose cloud holds a large GIF without a preview sees the GIF on the phone only once a preview exists
  # Intent: unclear
  # Test: photos-mobile/__ui_tests__/full-photos.test.tsx › "a GIF without a preview › stays off the grid on Wi-Fi, with no download, until its preview is in the cloud (PHOTOS-MOBSYNC-645)"
  # Coverage: partial. The test checks which photos the grid lists and which files the phone asks for, and draws no picture.
  # Note: The phone's image library decodes a GIF at its full size, also for a small tile, and a few large ones fill the memory that Android gives Photos. The same holds for AVIF photos. A GIF of at most 640 pixels on its long side shows without a preview, and so does one of up to 1280 pixels unless it is nearly square. A GIF that a sync brought to the phone, such as one of 1000 × 1000 pixels, has a blurred tile that opens the GIF.
  Given the member uploaded the GIF "fireworks.gif" of 4000 × 3000 pixels in cloud Photos yesterday, and the cloud holds no preview of it
  And the member's phone is signed in and on Wi-Fi, with Photos open
  When the member scrolls to the GIF's date in the phone's grid
  Then the grid does not show the GIF
  And the phone does not download the file
  And the grid shows the GIF once a computer with Photos has made its preview
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-489] A member whose phone cannot draw a photo without a preview reads "Cannot be displayed" on its tile
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/full-photos.test.tsx › "a full photo that the phone cannot draw › reads "Cannot be displayed" on its tile, until a preview is here (PHOTOS-MOBSYNC-489)"
  # Coverage: partial. The test reports the picture's failure itself, and decodes no file.
  # Note: Web Photos uses the same words (PHOTOS-IMPORT-035 in photos-import-and-processing.md). What the viewer reads is PHOTOS-MOB-029 in photos-mobile.md.
  Given the cloud holds a damaged photo that the member added on the computer yesterday, and no preview of it
  And the member's phone is signed in and on Wi-Fi, with Photos open
  When the member scrolls to the photo's place in the phone's grid and waits
  Then the photo's tile reads "Cannot be displayed"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-450] A member whose phone leaves Wi-Fi with Photos open receives no more waiting files over mobile data
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-network.test.ts › "a phone that leaves Wi-Fi with Photos open > downloads no more files over mobile data, and the rest on Wi-Fi (PHOTOS-MOBSYNC-450)"
  # Coverage: partial. The test counts the files that the phone asks a fake cloud for, over a scripted network.
  # Note: A file that was already on its way may still finish. A sync that the member started with "Sync now" on mobile data goes on, and PHOTOS-MOBSYNC-451 states the case of a tap on Wi-Fi. PHOTOS-MOB-430 in photos-mobile.md states the same for files that the phone sends. The previews that the grid shows still load over any network (PHOTOS-MOBSYNC-028).
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And 200 photos that the member added on the computer are downloading to the phone
  When the phone leaves Wi-Fi for mobile data, and the member keeps Photos open without touching it
  Then within a minute the phone downloads no more of the waiting files
  And the waiting files arrive once the phone is on Wi-Fi again
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-451] A member who tapped "Sync now" on Wi-Fi and then leaves Wi-Fi receives no more waiting files over mobile data
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-network.test.ts › "a phone that leaves Wi-Fi with Photos open > downloads no more files of a sync that the member tapped for on Wi-Fi (PHOTOS-MOBSYNC-451)"
  # Test: photos-mobile/__tests__/open-app-sync.test.ts › "an exchange that brings files when the phone leaves Wi-Fi > gives a tap on Wi-Fi no right to mobile data when it starts before Photos read the move off Wi-Fi (PHOTOS-MOBSYNC-451)"
  # Coverage: partial. The test counts the files that the phone asks a fake cloud for, over a scripted network.
  # Note: A tap on Wi-Fi decides nothing about mobile data. A tap on mobile data moves the files at once (PHOTOS-MOB-073 in photos-mobile.md). A file that was already on its way may still finish.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And the member tapped "Sync now", and 200 photos that the member added on the computer are downloading to the phone
  When the phone leaves Wi-Fi for mobile data
  Then within a minute the phone downloads no more of the waiting files
  And the waiting files arrive once the phone is on Wi-Fi again, without another tap
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-453] A member who taps "Sync now" just after the phone left Wi-Fi receives the waiting files over mobile data
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-sync.test.ts › "an exchange that brings files when the phone leaves Wi-Fi > keeps the right to mobile data of a tap that waits and came after the phone left Wi-Fi, when the event comes late (PHOTOS-MOBSYNC-453)"
  # Coverage: partial. The test scripts the network and the exchanges, and checks what the tap's exchange may move.
  # Note: The tap counts as a tap on mobile data although Photos had not yet noticed the move off Wi-Fi. PHOTOS-MOBSYNC-451 states a tap that came on Wi-Fi.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And 200 photos that the member added on the computer are downloading to the phone
  When the phone leaves Wi-Fi for mobile data, and the member taps "Sync now" at once
  Then the waiting files go on downloading over mobile data
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-070] A member who adds many photos on the computer keeps the phone's grid while they are on their way
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/library-reload.test.tsx › "the grid while newer photos wait for their files › keeps every photo it showed, through many syncs (PHOTOS-MOBSYNC-070)"
  # Test: photos-mobile/__ui_tests__/library-reload.test.tsx › "the grid while newer photos wait for their files › keeps every photo it showed when the files of the newest ones arrive (PHOTOS-MOBSYNC-070)"
  # Note: The new photos stay off the grid until one of their files can show (PHOTOS-MOBSYNC-041).
  Given the member has Photos open on the phone, and the grid shows the member's library
  When the member adds 1,000 photos on the computer, and the phone learns of them before any of their previews reaches the cloud
  Then the phone's grid keeps every photo it showed before
  And the new photos appear above them as their previews reach the cloud
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-071] A member whose photos are all still on their way sees no message on the phone that the library is empty
  # Intent: unclear
  # Test: photos-mobile/__ui_tests__/waiting-photos.test.tsx › "photos that all wait for their files › leave the grid without a message that the library is empty (PHOTOS-MOBSYNC-071)"
  # Note: Web Photos follows the same rule (PHOTOS-SHARE-070 in photos-sharing-and-cloud.md).
  Given the member's only two photos were added on the computer
  And the phone knows both photos, and no file of either one has reached the cloud yet
  When the member opens Photos on the phone
  Then the grid shows no message
  And the grid shows each photo once one of its previews reaches the cloud
```

### A nearly full phone

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-029] A member whose phone is nearly full still sees new photos reach the computer
  # Intent: unclear
  # Note: Sending a photo takes no space on the phone, so a full phone still backs up. The phone also makes no previews while less than a tenth of it is free, so what the computer shows before the member frees space is in doubt.
  Given the member's phone is signed in and on Wi-Fi, with less than a tenth of its storage free
  And the member used Photos on the phone earlier today
  And Photos runs on the member's computer, signed in to the same deployment
  When the member takes a photo with Photos closed
  Then Photos on the computer shows the photo within five minutes
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-030] A member whose phone is nearly full finds that Photos takes no more space while open
  # Intent: unclear
  # Test: photos-mobile/__ui_tests__/foreground-work.test.tsx › "a signed-in phone on Wi-Fi with less than a tenth of its storage free › downloads no previews while the member keeps Photos open (PHOTOS-MOBSYNC-030)"
  # Test: photos-mobile/__ui_tests__/full-photos.test.tsx › "a phone on Wi-Fi with less than a tenth of its storage free › downloads no photo in full while the member keeps Photos open (PHOTOS-MOBSYNC-030)"
  # Coverage: partial. The tests check that the open app's syncs download no files, and that the grid downloads no photo in full. No test measures the space Photos takes, or the sizes the phone makes for its own photos.
  Given the member's phone is signed in and on Wi-Fi, with less than a tenth of its storage free
  And the member added 2,000 photos on the computer, and they show in cloud Photos
  When the member opens Photos on the phone and keeps it open for an hour
  Then Photos' storage details in Android's app settings show that Photos grew by a few megabytes at most
```

## While Photos is open

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-031] A member who opens Photos sees a photo taken while Photos was closed at the top of the grid
  # Intent: confirmed
  # Note: Opening Photos brings in new photos with or without a network connection, and whether or not the phone ever signed in.
  Given Photos on the member's phone has imported the camera roll before, and the member last used Photos an hour ago
  And the member took a photo with the phone's camera app while Photos was closed
  When the member opens Photos
  Then the new photo appears at the top of the grid within a few seconds
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-032] A member who opens Photos on Wi-Fi sees a photo taken while Photos was closed on the computer within a minute
  # Intent: confirmed
  # Note: On mobile data, opening Photos sends the photo only when the member taps "Sync now" (PHOTOS-MOB-072 and PHOTOS-MOB-073 in photos-mobile.md).
  Given the member's phone is signed in and on Wi-Fi, and the member last used Photos an hour ago
  And the member took a photo with the phone's camera app while Photos was closed, and the computer does not show it yet
  And Photos runs on the member's computer, signed in to the same deployment
  When the member opens Photos on the phone
  Then Photos on the computer shows the photo within a minute
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-033] A member who returns to Photos within a minute sees a photo just taken without pulling down
  # Intent: unclear
  # Test: photos-mobile/__ui_tests__/foreground-work.test.tsx › "a member who returns to Photos within a minute › sees the photo just taken in the grid within a few seconds, without pulling down (PHOTOS-MOBSYNC-033)"
  # Coverage: partial. The test stands in for the library's import pass and checks the import, not the grid's tile.
  Given the member opened Photos on the phone a moment ago
  When the member switches to the phone's camera app, takes a photo, and returns to Photos within 30 seconds
  Then the new photo appears at the top of the grid within a few seconds
```

```gherkin
@mobile @cloud
Scenario Outline: [PHOTOS-MOBSYNC-034] A member with Photos open on Wi-Fi sees a photo added on the computer within a minute when the phone gets no change notices
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a cloud from before change notices > shows a photo from the computer within a minute on Wi-Fi (PHOTOS-MOBSYNC-034)"
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a phone that gets no notices any more > shows a photo within a minute on a Wi-Fi that blocks the notice address (PHOTOS-MOBSYNC-034)"
  # Coverage: partial. The tests run over a fake cloud and a scripted network, and check the photos that the grid lists, not the tiles.
  # Note: Without change notices, an open Photos asks the cloud for changes every 30 seconds. PHOTOS-MOBSYNC-433 states how soon the photo arrives with change notices. On mobile data the photo arrives the same way (PHOTOS-MOBSYNC-028), unless the cloud holds none of its previews (PHOTOS-MOBSYNC-041).
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And <situation>
  And a photo the member added on the computer has just appeared in cloud Photos
  When the member keeps Photos open on the phone without touching it
  Then the phone's grid shows the photo within a minute

  Examples:
    | situation                                                                |
    | the cloud runs a version from before change notices                      |
    | the phone's Wi-Fi blocks the address of the cloud's change notices       |
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-035] A member with Photos open sees a photo that another app saves appear in the grid within ten seconds
  # Intent: confirmed
  Given the member has Photos open on the phone
  And the member's messaging app saves the photos the member receives to the phone
  When the member keeps Photos open while a photo from a friend arrives in the messaging app
  Then the grid shows the friend's photo within ten seconds
```

### Change notices

A change notice is the cloud's message to a device that something changed, so the device asks for the change at once. An open Photos listens for change notices while the phone is signed in and the cloud offers them. The platform's side of change notices is in starkeep-core's [sync.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md).

```gherkin
@mobile @cloud
Scenario Outline: [PHOTOS-MOBSYNC-433] A member with Photos open sees a photo added on the computer within about ten seconds with change notices
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a photo from the computer, with Photos open and listening > shows within ten seconds on Wi-Fi (PHOTOS-MOBSYNC-433)"
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a photo from the computer, with Photos open and listening > shows within ten seconds on mobile data (PHOTOS-MOBSYNC-433)"
  # Coverage: partial. A fake cloud sends the notices over a scripted network, and the tests check the photos that the grid lists, not the tiles. No test covers a registration for phones only.
  # Note: The photo's thumbnail reaches the cloud a moment after the photo itself, and the grid shows the photo once the thumbnail can load (PHOTOS-MOBSYNC-041). During a large import the photos arrive in batches, at most 30 seconds apart. SYNC-402 in starkeep-core's sync.md states the same for two computers.
  Given the member's phone is signed in and on <network>, with Photos open
  And the cloud offers change notices, and <registration>
  When the member adds a photo on the computer, without touching the phone
  Then the phone's grid shows the photo within about ten seconds after the photo's thumbnail reached the cloud

  Examples:
    | network     | registration                                                       |
    | Wi-Fi       | runs cloud Photos                                                  |
    | mobile data | runs cloud Photos                                                  |
    | Wi-Fi       | has Photos registered for phones only, with no cloud Photos        |
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-434] A cloud operator finds an idle open Photos with change notices asking the cloud for changes only once per channel every fifteen minutes
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "an idle Photos that listens > asks only at each renewal of its connection, once per channel, for an hour (PHOTOS-MOBSYNC-434)"
  # Coverage: partial. The test counts the phone's requests at a fake cloud, not in the cloud data server's logs.
  # Note: Photos on the phone has two channels, Drive's and its own. The one exchange per channel is the catch-up at each renewal of the phone's notice connection. SYNC-401 in starkeep-core's sync.md states the same for a computer.
  Given a member's phone is signed in and online, with Photos open on the screen
  And the cloud offers change notices
  And nobody changes anything in the member's library, and no file waits to upload
  When the cloud operator reads the cloud data server's logs for an hour
  Then the logs hold one exchange from the phone on each of its channels about every fifteen minutes
  And the logs hold no other exchange from the phone
```

```gherkin
@mobile @cloud
Scenario Outline: [PHOTOS-MOBSYNC-435] A member who returns to Photos sees the changes made meanwhile within about ten seconds
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/foreground-work.test.tsx › "a member who returns to Photos on a signed-in phone › gets the changes made meanwhile, after 30 seconds as after an hour (PHOTOS-MOBSYNC-435)"
  # Coverage: partial. The test checks that Photos asks for the changes and reads the library again within a second of the return, not the tile.
  # Note: Photos listens for change notices only while it is open, so it asks for every change it missed on each return.
  Given the member's phone is signed in and on Wi-Fi, and the cloud offers change notices
  And the member switched from Photos to another app <time> ago
  And a photo the member added on the computer meanwhile shows in cloud Photos with its thumbnail
  When the member returns to Photos
  Then the phone's grid shows the photo within about ten seconds, without a pull down

  Examples:
    | time       |
    | 30 seconds |
    | an hour    |
```

```gherkin
@mobile @cloud
Scenario Outline: [PHOTOS-MOBSYNC-436] A member whose open Photos lost its connection sees the changes made meanwhile within a minute of being online again
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "an open Photos that lost its connection > shows a photo from meanwhile within a minute after five minutes offline (PHOTOS-MOBSYNC-436)"
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "an open Photos that lost its connection > shows a photo from meanwhile within a minute after a move to mobile data (PHOTOS-MOBSYNC-436)"
  # Coverage: partial. A fake cloud sends the notices over a scripted network, and the tests check the photos that the grid lists, not the tiles.
  # Note: Until the phone listens for change notices again, Photos asks for changes every 30 seconds, as without change notices (PHOTOS-MOBSYNC-034).
  Given the member's phone is signed in, with Photos open, and the cloud offers change notices
  And <interruption>
  And a photo the member added on the computer meanwhile shows in cloud Photos with its thumbnail
  When the phone is online again and the member keeps Photos open without touching it
  Then the phone's grid shows the photo within a minute

  Examples:
    | interruption                                                           |
    | the phone had no network connection for five minutes                   |
    | the phone left Wi-Fi and moved to mobile data                          |
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-437] A member whose deployment was busy when a photo arrived still sees the photo within a minute of the deployment answering again
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a deployment that turns the phone away for a minute > still brings the photo of that minute, within a minute of answering again (PHOTOS-MOBSYNC-437)"
  # Coverage: partial. A fake cloud turns the phone away, and the test checks the photos that the grid lists, not the tiles.
  # Note: PHOTOS-MOBSYNC-056 states that a photo taken on the phone while the cloud upgrades reaches the member's other devices afterwards.
  Given the member's phone is signed in and on Wi-Fi, with Photos open, and the cloud offers change notices
  And the member's deployment is busy and turns away the phone's requests for a minute
  And a photo the member added on the computer reached the cloud with its thumbnail during that minute
  When the deployment answers again and the member keeps Photos open without touching it
  Then the phone's grid shows the photo within a minute
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-438] A member whom a cloud operator signed out of all devices sees no later change on a phone left open with Photos
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a member whom a cloud operator signed out of all devices > sees no later caption on a phone left open, which asks for nothing more (PHOTOS-MOBSYNC-438)"
  # Coverage: partial. A scripted sign-in service refuses the phone, and the test reads the caption from the phone's library, not from the screen.
  # Note: Settings then says that the sign-in ended (PHOTOS-MOB-067 in photos-mobile.md). ACCESS-419 in starkeep-core's users-and-access.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md) states when the cloud stops sending change notices to the phone and refuses to renew them.
  Given the member's phone is signed in and on Wi-Fi, with Photos open, and the cloud offers change notices
  And a cloud operator chose "Sign out all devices" for the member fifteen minutes ago
  And the member has signed in to cloud Photos again, but not on the phone
  When the member changes a photo's caption in cloud Photos
  Then the phone still shows the photo's old caption an hour later, with Photos left open
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-439] A member with Photos open gets change notices after a cloud operator updates the cloud, without a restart or a new sign-in
  # Intent: confirmed
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a cloud from before change notices > gives an open Photos notices within fifteen minutes of its update (PHOTOS-MOBSYNC-439)"
  # Coverage: partial. A fake cloud starts to offer notices, and no test updates a real cloud.
  # Note: SYNC-407 in starkeep-core's sync.md states the same for a computer.
  Given the member's phone runs a version of Photos that listens for change notices, and syncs with a cloud from before change notices
  And the member has Photos open on the phone
  When the cloud operator updates the cloud to a version that offers change notices
  Then within fifteen minutes a photo the member adds on the computer shows on the phone within about ten seconds after its thumbnail reached the cloud
  And the member neither restarted Photos nor signed in again
```

### A connection that goes silent

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-475] A member with Photos open sees a new photo although the download of an earlier one got no answer
  # Intent: confirmed
  # Test: photos-mobile/__tests__/lost-answer.test.ts › "a download that gets no answer > keeps a photo that comes after it out of the grid for less than five minutes (PHOTOS-MOBSYNC-475)"
  # Test: photos-mobile/modules/starkeep-network/android/src/test/java/app/starkeep/network/NetworkLimitsTest.kt › "ends a request that gets no answer"
  # Coverage: partial. The cloud is a fake one in the test process, and no test restarts a router.
  # Note: Photos gives up on a file after one minute without a single byte.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And the phone was downloading a photo's file when the member's router restarted and forgot the phone's open connections
  When the member adds another photo on the computer after the router is back
  Then the phone's grid shows the new photo within five minutes
  And the member did not have to restart Photos
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-476] A member receives a photo whole after a router restart cut its download off halfway
  # Intent: confirmed
  # Test: photos-mobile/__tests__/lost-answer.test.ts › "a download that gets no answer > brings a photo whole whose file stopped halfway (PHOTOS-MOBSYNC-476)"
  # Test: photos-mobile/modules/starkeep-network/android/src/test/java/app/starkeep/network/NetworkLimitsTest.kt › "ends a download that stops halfway"
  # Coverage: partial. The cloud is a fake one in the test process, and no test restarts a router.
  # Note: The phone downloads the file again from the start.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And half of a photo's file had reached the phone when the member's router restarted and forgot the phone's open connections
  When the member keeps Photos open after the router is back, without touching it
  Then the phone's grid shows the photo within five minutes
  And the photo is complete when the member opens it
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-477] A member on a slow connection plays a video whose download takes twenty minutes
  # Intent: confirmed
  # Test: photos-mobile/modules/starkeep-network/android/src/test/java/app/starkeep/network/NetworkLimitsTest.kt › "brings a slow download that lasts several limits whole"
  # Coverage: partial. The test runs the network client alone, with short times, and plays no video.
  # Note: The length of a download has no limit while bytes keep arriving. What the play button reads meanwhile is PHOTOS-MOB-033 in photos-mobile.md.
  Given the member's library holds a video from the member's computer whose copies are not on the phone
  And the phone's connection is so slow that the video needs twenty minutes to arrive
  When the member opens the video, taps the play button and keeps Photos open
  Then the video plays once it has arrived
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-478] A member on a slow connection finds a video from the phone on the computer after an upload of an hour
  # Intent: confirmed
  # Test: photos-mobile/modules/starkeep-media-hash/android/src/test/java/app/starkeep/mediahash/RangeUploadTest.kt › "sends the whole range to a receiver that pauses for longer than the limit on the answer"
  # Coverage: partial. The test sends one part of a file to a slow receiver on the same machine, for seconds and with a short limit. No phone, no cloud and no computer take part, so nothing asserts the other parts, an hour's upload or the video on the computer.
  # Note: The length of an upload has no limit while bytes keep leaving the phone.
  Given the member recorded a 400 MB video with the phone's camera app
  And the phone is signed in and on Wi-Fi, on a connection so slow that the video needs an hour to upload
  When the member keeps Photos open until Settings shows no more files to upload
  Then the video plays on the member's computer after the computer syncs
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-479] A member whose photo reached the cloud without an answer to the phone finds the photo once on the computer
  # Intent: confirmed
  # Test: photos-mobile/__tests__/lost-answer.test.ts › "an upload whose answer gets lost > goes up once, and the member's computer shows the photo once (PHOTOS-MOBSYNC-479)"
  # Coverage: partial. The cloud is a fake one in the test process, and no test restarts a router.
  # Note: The phone asks the cloud before it sends a file again, and sends nothing when the cloud holds the file.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And the phone had sent the whole file of a new photo when the member's router restarted, so the cloud's answer never reached the phone
  When the member keeps Photos open after the router is back
  Then within five minutes the Sync section in Settings lists the photo's file no longer as waiting to upload
  And Photos on the member's computer shows the photo once after the computer syncs
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-481] A member who locked the phone during a download finds the remaining photos arriving after unlocking it
  # Intent: confirmed
  # Test: photos-mobile/__tests__/lost-answer.test.ts › "a download that gets no answer > holds back no other photo after the member left and came back (PHOTOS-MOBSYNC-481)"
  # Coverage: partial. The cloud is a fake one, and no test puts a phone to sleep.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And 200 photos that the member added on the computer are downloading to the phone
  When the member locks the phone for an hour, and then unlocks it with Photos still in front
  Then further photos appear in the phone's grid within five minutes
  And all 200 photos arrive while the member keeps Photos open
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-482] A member whose Wi-Fi lost the internet for twenty minutes sees waiting photos arrive within five minutes of its return
  # Intent: confirmed
  # Test: photos-mobile/__tests__/lost-answer.test.ts › "a connection that carries nothing for a while and then works again > holds back the waiting photos for less than five minutes after an outage of twenty (PHOTOS-MOBSYNC-482)"
  # Coverage: partial. The cloud is a fake one, and the test scripts the outage.
  # Note: The phone stays connected to the Wi-Fi all the time, so nothing tells Photos about the outage.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And 200 photos that the member added on the computer were downloading when the Wi-Fi lost its internet connection
  When the internet connection returns after twenty minutes, and the member keeps Photos open without touching it
  Then further photos appear in the phone's grid within five minutes
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-484] A member whose connection pauses for two minutes during a download gets the photo by a second download
  # Intent: confirmed
  # Test: photos-mobile/__tests__/lost-answer.test.ts › "a connection that carries nothing for a while and then works again > brings the photo by a second download after two minutes (PHOTOS-MOBSYNC-484)"
  # Coverage: partial. The cloud is a fake one, and the test scripts the pause.
  # Note: Photos gives up on a file after one minute without a single byte, and downloads it again from the start.
  Given the member's phone is signed in and on Wi-Fi, with Photos open
  And half of a photo's file has reached the phone
  When the member's Wi-Fi loses its internet connection for two minutes
  Then the phone's grid shows the photo within five minutes of its return
```

## The phone's own previews and storage

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-036] A member sees the phone's own photos as sharp tiles with no network and no other device
  # Intent: confirmed
  # Note: The phone makes the sizes its grid needs from its own photos, on any battery. The blurred version a tile shows first is PHOTOS-MOB-016 in photos-mobile.md.
  Given the member chose "Import without signing in" when Photos first ran on the phone, and Photos imported the camera roll
  And the phone has no network connection
  When the member scrolls through the grid
  Then each tile shows a sharp picture of its photo within a few seconds of scrolling into view
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-037] A member opens a photo the phone took and sees it sharp at the screen's size with no network
  # Intent: confirmed
  # Note: A photo whose file is not on the phone needs the network for sizes above the phone's ceiling (RESIDENCY-005 in starkeep-core's residency-and-stand-ins.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md)).
  Given Photos on the member's phone imported a photo the member took with the phone's camera app
  And the phone has no network connection
  When the member opens the photo in the viewer
  Then the viewer shows the photo sharp at the full size of the screen
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-038] A member finds none of Photos' previews in the phone's gallery apps
  # Intent: confirmed
  Given Photos on the member's phone has made previews of the phone's photos and of photos from the member's other devices
  When the member opens the phone's gallery app
  Then the gallery shows the member's own photos and none of Photos' smaller copies
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-039] A member finds that Photos takes far less space than the camera roll it shows
  # Intent: confirmed
  # Note: Photos reads the camera roll's files where they are and never copies them. Freeing up space never touches the camera roll (RESIDENCY-040 in starkeep-core's residency-and-stand-ins.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/residency-and-stand-ins.md)).
  Given the camera roll on the member's phone holds 20 GB of photos and videos, and Photos imported all of them
  When the member opens Photos' storage details in Android's app settings
  Then the storage details show Photos using a small fraction of 20 GB
```

## After an update

### The phone's library

```gherkin
@mobile @local @cloud
Scenario: [PHOTOS-MOBSYNC-050] A member keeps every photo on the phone after the Photos update that records upgrades
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library from before upgrade records > keeps every photo, and sends the ones not yet synced (PHOTOS-MOBSYNC-050)"
  # Coverage: partial. The tests run the upgrade on Node's SQLite. A hand run on an Android emulator kept every photo (2026-12-12, 95b6de4), signed out, so no run syncs from a phone.
  # Note: The first launch of the new version marks the phone's database with the upgrades it already holds. It changes no photo.
  Given a member's phone runs a version of Photos from before upgrade records, with photos not yet synced
  When the member updates Photos and opens it
  Then Photos shows every photo it showed before
  And the photos not yet synced reach the member's computer after the phone and then the computer sync
```

```gherkin
@mobile @local @cloud
Scenario: [PHOTOS-MOBSYNC-051] A member who opens Photos after an update that changes its stored data finds every photo
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > keeps every photo, and photos taken afterwards reach the member's computer (PHOTOS-MOBSYNC-051)"
  # Coverage: partial. The tests move a library of release 1 to the common data layout on Node's SQLite and a fake file system. An Android emulator ran an injected upgrade signed out (2026-12-12, 95b6de4), and no device ran this one.
  # Note: Photos copies the phone's database before an upgrade that renames or moves stored data. The copy stays until a later launch shows the library.
  Given the new version of Photos holds an upgrade that changes the phone's stored data
  When the member opens Photos for the first time after the update
  Then Photos shows every photo it showed before the update
  And photos taken on the phone after the update reach the member's computer
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-052] A member whose phone closed Photos during an upgrade finds every photo once at the next launch
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > that a stop interrupts > shows every photo once, whichever write the stop came at (PHOTOS-MOBSYNC-052)"
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > that a stop interrupts > shows every photo once after a stop right before the files moved (PHOTOS-MOBSYNC-052)"
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > that a stop interrupts > shows every photo once after a stop right after the files moved (PHOTOS-MOBSYNC-052)"
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > that a stop interrupts > finds the files after a power cut that lost the folder's new name (PHOTOS-MOBSYNC-052)"
  # Coverage: partial. The tests stop the move to the common data layout at each write, on Node's SQLite and a fake file system. An Android emulator stopped an injected upgrade (2026-12-12, 95b6de4), and no device stopped this one.
  Given the phone closed Photos while Photos was upgrading its data
  When the member opens Photos again
  Then Photos shows every photo it showed before the update, once
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-057] A member whose phone is too full for an upgrade opens the library after freeing space
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > and its safety copy > changes nothing on a phone too full for it, and opens once there is room (PHOTOS-MOBSYNC-057)"
  # Test: photos-mobile/__ui_tests__/library-problem.test.tsx › "asks for space, and shows every photo after the member frees it and tries again (PHOTOS-MOBSYNC-057)"
  # Note: Photos copies its database before an upgrade that renames or moves stored data, and the copy and the upgrade each need about the database's size. The photos in the camera roll stay untouched.
  Given the new version of Photos holds an upgrade that changes the phone's stored data
  And the phone has too little free space for a copy of Photos' database
  When the member opens Photos for the first time after the update
  Then Photos shows "Free up space on this phone." with the buttons "Try again" and "Continue without a copy"
  When the member frees space and presses "Try again"
  Then Photos shows every photo it showed before the update
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-065] A member whose phone is too full for the copy opens the library without the copy
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > and its safety copy > that the member goes on without > leaves the upgrade whole and makes no copy (PHOTOS-MOBSYNC-065)"
  # Test: photos-mobile/__ui_tests__/library-problem.test.tsx › "goes on without a copy once the member says so, and for that try alone (PHOTOS-MOBSYNC-065, PHOTOS-MOBSYNC-066)"
  # Coverage: partial. The tests run the upgrade on Node's SQLite and a fake file system. A device session on 2026-12-12 saw the outcome on emulators with Android 17 and Android 12.
  # Note: The choice holds for one try. The copy guards only against an upgrade that finishes and turns out to be wrong, because the upgrade itself finishes whole or not at all.
  Given the new version of Photos holds an upgrade that changes the phone's stored data
  And Photos shows "Free up space on this phone.", because the phone has too little free space for a copy of Photos' database
  And the phone has enough free space for the upgrade itself
  When the member presses "Continue without a copy"
  Then Photos shows every photo, album and caption it showed before the update
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-066] A member whose phone is too full even without the copy keeps the library and both choices
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > and its safety copy > that the member goes on without > leaves the library as it was when the upgrade has no room either, and asks again (PHOTOS-MOBSYNC-066)"
  # Test: photos-mobile/__ui_tests__/library-problem.test.tsx › "goes on without a copy once the member says so, and for that try alone (PHOTOS-MOBSYNC-065, PHOTOS-MOBSYNC-066)"
  # Coverage: partial. The test limits the size of the database in place of a full disk. A device session on 2026-12-12 saw the outcome on emulators with Android 17 and Android 12 and a full storage.
  Given Photos shows "Free up space on this phone.", because the phone has too little free space for an upgrade
  When the member presses "Continue without a copy"
  Then Photos shows "Free up space on this phone." again, with "Try again" and "Continue without a copy"
  When the member frees space and presses "Try again"
  Then Photos shows every photo it showed before the update
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-059] A member whose phone has no space left learns why Photos does not open, and opens it after freeing space
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-problem.test.ts › "libraryProblemOf > asks the phone when SQLite words a full disk as a broken file"
  # Test: photos-mobile/__ui_tests__/library-problem.test.tsx › "asks for space when the phone is too full to open the library, and opens it once there is room (PHOTOS-MOBSYNC-059)"
  # Coverage: partial. The tests hand Photos the error of a full disk. A hand run on a full Android emulator showed the message once (2026-12-12, 95b6de4); defects STA-382 and STA-383 come from that session.
  # Note: Photos cannot open its library without writing to the phone. The photos in the camera roll stay untouched.
  Given the phone has no free space left
  When the member opens Photos
  Then Photos shows "Free up space on this phone." and a "Try again" button
  When the member frees space and presses "Try again"
  Then Photos shows every photo it showed before
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-060] A member finds previews, albums, captions and motion photos as before after the Photos update that renames the phone's stored data
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > keeps previews, albums, captions and motion photos, without a network connection (PHOTOS-MOBSYNC-060)"
  # Coverage: partial. The tests run the upgrade on Node's SQLite and a fake file system, and draw no screen. A device session on 2026-12-12 saw the outcome on emulators with Android 17 and Android 12, with up to 4,019 photos, after a stop on both and after power cuts on Android 17.
  # Note: The update moves Photos' files on the phone and renames what its database calls them. The photos in the camera roll stay where they are.
  Given a member's phone holds an album, a caption, a motion photo, and a photo from the member's computer
  And the phone has no network connection
  When the member updates Photos to the version that renames the phone's stored data and opens it
  Then every photo shows its preview at once
  And the album holds the same photos, and the caption reads the same
  And the motion photo plays its clip
  And the photo from the computer opens in full size
```

```gherkin
@mobile @local @cloud
Scenario: [PHOTOS-MOBSYNC-061] A member who signs in for the first time after the update that renames the phone's stored data finds the phone's photos on the computer
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library whose member never signed in > shows every photo once after the first sign-in, and sends them all (PHOTOS-MOBSYNC-061)"
  # Coverage: partial. The tests run the upgrade on Node's SQLite and a fake file system, and no device ran it. A fake cloud stands in for the cloud and the computer.
  Given a member used Photos on the phone without signing in
  And the member updated Photos to the version that renames the phone's stored data
  When the member signs in on the phone
  Then Photos on the phone shows every photo it showed before, once
  And Photos on the member's computer shows every photo after the phone and then the computer sync
```

```gherkin
@mobile @local @cloud
Scenario: [PHOTOS-MOBSYNC-062] A large video that the phone had sent in part before the update reaches the member's computer whole
  # Intent: confirmed
  # Test: photos-mobile/__tests__/multipart-sessions.test.ts › "an upload that was partly sent before the update to the common data layout > sends the whole video under its new name (PHOTOS-MOBSYNC-062)"
  # Coverage: partial. The test uploads to a fake cloud, and no test plays the video on a computer.
  # Note: The upload starts again from the first part, because the update renames the file that the parts belong to.
  Given the phone had sent a part of a large video to the cloud
  When the member updates Photos to the version that renames the phone's stored data
  And the cloud runs the same sync version
  Then the whole video reaches the cloud
  And the video plays on the member's computer after the computer syncs
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-063] A member who skipped a version of Photos finds every photo after one update
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library from before upgrade records > runs both releases' upgrades in one launch, and changes nothing but names (PHOTOS-MOBSYNC-063)"
  # Coverage: partial. The tests run the upgrade on Node's SQLite and a fake file system, and no device ran it.
  # Note: The first launch runs every upgrade that the phone's library lacks, in order.
  Given a member's phone runs a version of Photos from before upgrade records
  When the member updates Photos to the version that renames the phone's stored data and opens it
  Then Photos shows every photo, album and caption it showed before
```

```gherkin
@mobile @local @cloud
Scenario: [PHOTOS-MOBSYNC-064] A member who deleted a photo on the phone before the update that renames the phone's stored data finds it gone on the computer too
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > takes a photo that was deleted before the update off the member's computer (PHOTOS-MOBSYNC-064)"
  # Coverage: partial. The test writes the deletion into a library of release 1 and runs the upgrade on Node's SQLite. A fake cloud stands in for the cloud and the computer, and no device ran it.
  Given a member deleted a synced photo on the phone, and the phone has not synced since
  When the member updates Photos to the version that renames the phone's stored data
  And the phone and then the computer sync
  Then Photos on the phone and on the computer shows every photo but the deleted one
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-067] A member opens the library after the update that renames the phone's stored data although one preview's file cannot move
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > opens when one file cannot move, and moves that file once it can (PHOTOS-MOBSYNC-067)"
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > sends a preview that waited for the cloud, once its file can move (PHOTOS-MOBSYNC-067)"
  # Coverage: partial. The tests refuse one file's move on a fake file system, and draw no screen. A device session on 2026-12-12 refused the move of one preview on an emulator with Android 17, and counted the files.
  Given the phone's storage fails to move the file of one preview
  When the member updates Photos to the version that renames the phone's stored data and opens it
  Then Photos shows every photo it showed before the update
  When the phone's storage works again and the member opens Photos again
  Then that photo shows its preview too
```

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-068] A member finds every photo and preview after the phone could not move its stored files at the first try of the update that renames them
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > stays as it was while the phone has no room for a new folder, and opens whole afterwards (PHOTOS-MOBSYNC-068)"
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > stays as it was while the phone has no room for a file's new name, and opens whole afterwards (PHOTOS-MOBSYNC-068)"
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > stays as it was while the phone cannot read the old folder, and opens whole afterwards (PHOTOS-MOBSYNC-068)"
  # Coverage: partial. The tests break a fake file system in three ways, and draw no screen. A device session on 2026-12-12 saw the full phone on an emulator with Android 17. No device ran an unreadable folder.
  # Note: The library stays shut meanwhile, because it would otherwise open without any preview.
  Given the phone has no room to move its stored files, or cannot read their folder
  When the member updates Photos to the version that renames the phone's stored data and opens it
  Then Photos says that it cannot open the library, or asks the member to free up space
  When the phone has room and reads the folder again, and the member opens Photos again
  Then Photos shows every photo and preview it showed before the update
```

```gherkin
@mobile @local @cloud
Scenario: [PHOTOS-MOBSYNC-069] A member with Android 12 finds the whole library after the update that renames the phone's stored data, and can sign in
  # Intent: confirmed
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library whose member never signed in > needs no folder for temporary files to upgrade, copy and sign in (PHOTOS-MOBSYNC-069)"
  # Coverage: partial. The test runs on Node's SQLite, which finds a folder for its temporary files, and checks that SQLite keeps them in memory instead. A fake cloud stands in for the cloud and the computer. A device session on 2026-12-12 saw the update on an emulator with Android 12, with 44, 64 and 4,019 photos. No device with Android 12 has signed in.
  # Note: Android 12, the oldest version that Photos supports, gives SQLite no folder for temporary files.
  Given a member's phone runs Android 12
  And Photos on the phone holds hundreds of photos from before any sign-in
  When the member updates Photos to the version that renames the phone's stored data and opens it
  Then Photos shows every photo it showed before the update
  When the member signs in on the phone
  Then Photos on the member's computer shows every photo after the phone and then the computer sync
```

### Sync versions

The phone and the cloud sync only when both run the same sync version. Photos shows "Update required" while they differ, and the phone's own photos stay available.

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-053] A member whose phone runs a newer sync version than the cloud sees "Update required" in Photos, naming the cloud
  # Intent: confirmed
  # Test: photos-mobile/__tests__/sync-version.test.ts › "sync versions that differ > name the cloud when the phone is newer, and hold nothing on the phone back (PHOTOS-MOBSYNC-053)"
  # Test: photos-mobile/__ui_tests__/update-banner.test.tsx › "a phone and a cloud on different sync versions › show that the cloud needs an update, over every photo and the new ones (PHOTOS-MOBSYNC-053)"
  # Coverage: partial. A fake cloud names its sync version, and no test updates a real cloud or a real phone.
  # Note: Photos learns the cloud's sync version from the cloud, so a phone with no network connection shows no banner.
  Given the cloud runs sync version 1
  And the member updated Photos on the phone to a version with sync version 2
  When the member opens Photos with a network connection
  Then Photos shows a banner "Update required" that says "The cloud needs an update."
  And Photos still shows every photo on the phone and takes in new ones from the camera roll
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-054] A member whose phone runs an older sync version than the cloud sees "Update required" in Photos, naming Photos
  # Intent: confirmed
  # Test: photos-mobile/__tests__/sync-version.test.ts › "sync versions that differ > name Photos when the cloud is newer, and hold nothing on the phone back (PHOTOS-MOBSYNC-054)"
  # Test: photos-mobile/__ui_tests__/update-banner.test.tsx › "a phone and a cloud on different sync versions › show that Photos needs an update, over every photo and the new ones (PHOTOS-MOBSYNC-054)"
  # Coverage: partial. A fake cloud names its sync version, and no test updates a real cloud or a real phone.
  Given the cloud runs sync version 2
  And the member's phone runs a version of Photos with sync version 1
  When the member opens Photos with a network connection
  Then Photos shows a banner "Update required" that says "Update Photos."
  And Photos still shows every photo on the phone and takes in new ones from the camera roll
```

```gherkin
@mobile @local @cloud
Scenario: [PHOTOS-MOBSYNC-055] A member's photos taken while the phone waited for an update reach the member's computer once the versions match
  # Intent: confirmed
  # Test: photos-mobile/__tests__/sync-version.test.ts › "sync versions that differ > send the photos taken meanwhile once the cloud updates, with Photos left open (PHOTOS-MOBSYNC-055)"
  # Test: photos-mobile/__tests__/sync-version.test.ts › "sync versions that differ > send the photos taken meanwhile once Photos updates (PHOTOS-MOBSYNC-055)"
  # Test: photos-mobile/__tests__/library-upgrade.test.ts › "a library of release 1 > waits for the cloud's update, takes in photos meanwhile, and sends everything afterwards (PHOTOS-MOBSYNC-055)"
  # Test: photos-mobile/__ui_tests__/update-banner.test.tsx › "a phone and a cloud on different sync versions › show nothing once the cloud updates, within two minutes and with Photos left open (PHOTOS-MOBSYNC-055)"
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a listening phone whose own photo has to wait > sends it once the cloud runs the phone's sync version (PHOTOS-MOBSYNC-055)"
  # Coverage: partial. A fake cloud names its sync version, and no test updates a real cloud or a real phone.
  # Note: When the cloud was the side to update, the banner leaves an open Photos within two minutes, without a restart.
  Given Photos on the member's phone shows "Update required"
  And the member took photos with the phone since
  When the side the banner named updates
  Then the banner goes away
  And Photos on the member's computer shows the new photos after the phone and then the computer sync
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-056] A member's phone keeps working while the cloud upgrades, and catches up afterwards without a restart
  # Intent: confirmed
  # Test: photos-mobile/__tests__/sync-version.test.ts › "a cloud that is upgrading > shows no version difference, and gets the photo afterwards with Photos left open (PHOTOS-MOBSYNC-056)"
  # Test: photos-mobile/__ui_tests__/update-banner.test.tsx › "no banner › shows while the cloud upgrades (PHOTOS-MOBSYNC-056)"
  # Test: photos-mobile/__tests__/open-app-notices.test.ts › "a listening phone whose own photo has to wait > sends it once the cloud's upgrade ends (PHOTOS-MOBSYNC-056)"
  # Note: SYNC-086 in starkeep-core's sync.md (https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/sync.md) states the same for the member's computer.
  Given the cloud operator's update set the cloud to upgrading for an upgrade that keeps the sync version
  And the member has Photos open on the phone
  When the member takes a photo with the phone
  Then Photos shows the photo and no "Update required"
  And the photo reaches the member's other devices after the upgrade ends, without a restart of Photos
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOBSYNC-058] A member who opens Settings while the sync versions differ reads there what needs an update
  # Intent: confirmed
  # Test: photos-mobile/__ui_tests__/update-banner.test.tsx › "a phone and a cloud on different sync versions › say the same in Settings after a tap on Sync now (PHOTOS-MOBSYNC-058)"
  Given Photos on the member's phone shows "Update required" with "The cloud needs an update."
  When the member opens Settings and taps "Sync now"
  Then the Sync section says "The cloud needs an update."
  And the button reads "Sync now" again
```
