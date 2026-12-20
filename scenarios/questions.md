# Questions

Questions about intended behaviour that the developer-operator has not yet decided, then decided questions. Each question names its scenarios on a `Scenarios:` line, and each of those scenarios carries `# Intent: unclear`. The owner review document holds each open question's context, options and the full text of its scenarios.

## Open

### Q1. Which files should "Add Photo" and "Upload Photo" let a member add?

Scenarios: [PHOTOS-IMPORT-004] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: Every kind of file the library shows, each as what it is.

### Q2. What should a member read when adding a photo fails?

Scenarios: [PHOTOS-IMPORT-005] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: A plain sentence naming the file, and that the member can try again.

### Q3. When many photos and videos arrive at once, should the videos' poster frames wait until every photo's sizes are made?

Scenarios: [PHOTOS-IMPORT-046] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: A video's poster frame appears as soon as it is made.

### Q4. Should a Live Photo's two files appear as one photo?

Scenarios: [PHOTOS-IMPORT-009] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: One tile per Live Photo.

### Q5. Which time should the info panel show as a photo's date taken?

Scenarios: [PHOTOS-IMPORT-016] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: The time the camera's clock showed.

### Q6. What should the web info panel show as "Date taken" for a file that records no time taken?

Scenarios: [PHOTOS-IMPORT-017] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: Leave the "Date taken" row out, as on the phone.

### Q7. Should a tile whose preview the busy cloud could not make fill in later without a reload?

Scenarios: [PHOTOS-IMPORT-032] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: The tile fills in on its own once the deployment has room.

### Q8. What should a computer's "Cannot be displayed" explanation say about a photo it cannot read?

Scenarios: [PHOTOS-IMPORT-035] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: The real reason, with no promise of a fix that will not come.

### Q9. What should cloud Photos' "Cannot be displayed" explanation say about a HEIC photo nothing can make previews for?

Scenarios: [PHOTOS-IMPORT-036] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: The real reason, with no promise of a fix that will not come.

### Q10. What should the viewer say when the browser cannot play a video's original and its playable copy is not made yet?

Scenarios: [PHOTOS-IMPORT-041] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: Say that a playable copy is being made, and play it once it exists.

### Q11. What should cloud Photos say about a phone video when no computer of the member's runs Photos?

Scenarios: [PHOTOS-IMPORT-043] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: Cloud Photos makes the playable copy itself.

### Q12. What should Photos tell a member whose computer lacks the tools that make video previews?

Scenarios: [PHOTOS-IMPORT-044] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: Say that the computer needs ffmpeg, with no endless spinner.

### Q13. Should a phone video's original stay on the computer after Photos made the playable copy from it?

Scenarios: [PHOTOS-IMPORT-045] in [photos-import-and-processing.md](photos-import-and-processing.md)

Recommendation: The original leaves once the playable copy is made. The answer to starkeep-core Q66 settles this question too.

### Q14. Where in the grid should photos with no date taken appear?

Scenarios: [PHOTOS-LIB-005] in [photos-library.md](photos-library.md)

Recommendation: By the date added, among the dated photos.

### Q15. Under which day should the grid place a photo taken in another time zone?

Scenarios: [PHOTOS-LIB-013] in [photos-library.md](photos-library.md)

Recommendation: Under the day it was taken where it was taken.

### Q16. Where should photos with no date taken appear when date headings are on?

Scenarios: [PHOTOS-LIB-014] in [photos-library.md](photos-library.md)

Recommendation: Follow the answer to Q14.

### Q17. What should an empty library say?

Scenarios: [PHOTOS-LIB-016] in [photos-library.md](photos-library.md)

Recommendation: Name the ways photos arrive on each surface.

### Q18. What should a member read when the library cannot load?

Scenarios: [PHOTOS-LIB-019] in [photos-library.md](photos-library.md)

Recommendation: A plain sentence that Photos cannot reach the library right now.

### Q19. What should a member see after opening a saved link to a photo the library no longer holds?

Scenarios: [PHOTOS-LIB-037] in [photos-library.md](photos-library.md)

Recommendation: The grid, with a note that the photo is no longer in the library.

### Q20. How soon should a newly added large photo show sharp in the viewer on a computer?

Scenarios: [PHOTOS-LIB-052] in [photos-library.md](photos-library.md)

Recommendation: Sharp within a few seconds.

### Q21. What should the viewer show for a photo that cannot be displayed?

Scenarios: [PHOTOS-LIB-053] in [photos-library.md](photos-library.md)

Recommendation: "Cannot be displayed" and the grid's explanation.

### Q22. What should a member learn after typing a caption longer than 2,000 characters on the web?

Scenarios: [PHOTOS-LIB-061] in [photos-library.md](photos-library.md)

Recommendation: The box stops at 2,000 characters with a counter, as on the phone.

### Q23. Where should cloud Photos' delete question tell a member to restore a photo?

Scenarios: [PHOTOS-LIB-065] in [photos-library.md](photos-library.md)

Recommendation: Name a restore place this member can reach, such as a Trash in Photos.

### Q24. What should happen when a delete in the viewer fails?

Scenarios: [PHOTOS-LIB-066] in [photos-library.md](photos-library.md)

Recommendation: Stay on the photo, with a plain message.

### Q25. Should a restored photo get its caption back?

Scenarios: [PHOTOS-LIB-068] in [photos-library.md](photos-library.md)

Recommendation: Yes: a restore brings the caption back.

### Q26. What should Settings in Photos on a computer say about archive quality?

Scenarios: [PHOTOS-LIB-070] in [photos-library.md](photos-library.md)

Recommendation: Explain and link to admin-web's Storage page.

### Q27. What should Settings in cloud Photos say about archive quality?

Scenarios: [PHOTOS-LIB-071] in [photos-library.md](photos-library.md)

Recommendation: The same sentence, with no link.

### Q28. Should a member be able to set a 10 MB cover in cloud Photos?

Scenarios: [PHOTOS-LIB-076] in [photos-library.md](photos-library.md)

Recommendation: Yes: the same cover limit everywhere.

### Q29. Should Photos on the phone offer to add the photos older than two weeks?

Scenarios: [PHOTOS-MOBSYNC-003] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Yes: Photos offers a way to add older photos.

### Q30. Should all 300 recent photos appear while the member keeps Photos open?

Scenarios: [PHOTOS-MOBSYNC-004] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Yes: all of them while Photos stays open.

### Q31. Should Photos keep the version of a photo from before another app edited it?

Scenarios: [PHOTOS-MOBSYNC-012] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Show the edit, and keep the earlier version reachable from it.

### Q32. Should photos the member deleted come back after an early import on a reinstalled phone?

Scenarios: [PHOTOS-MOBSYNC-017] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: No: deleted photos stay deleted.

### Q33. How soon should a new photo reach the computer when the member has not opened Photos on the phone for days?

Scenarios: [PHOTOS-MOBSYNC-020] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Within an hour.

### Q34. Should Photos tell a member that Battery Saver pauses the phone's backup?

Scenarios: [PHOTOS-MOBSYNC-023] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Yes: Settings says that backup waits for Battery Saver.

### Q35. Should a nearly full phone still send new photos to the computer?

Scenarios: [PHOTOS-MOBSYNC-029] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Yes: a full phone still backs up.

### Q36. Should Photos take more space on a nearly full phone while it is open?

Scenarios: [PHOTOS-MOBSYNC-030] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: No: a few megabytes at most.

### Q37. Should a photo just taken appear when the member returns to Photos within a minute?

Scenarios: [PHOTOS-MOBSYNC-033] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Yes, within a few seconds.

### Q38. What should the dialog before an early import say?

Scenarios: [PHOTOS-MOB-007] in [photos-mobile.md](photos-mobile.md)

Recommendation: Follow the answer to Q32.

### Q39. What should a tile's mark say when the phone holds nothing of the photo?

Scenarios: [PHOTOS-MOB-018] in [photos-mobile.md](photos-mobile.md)

Recommendation: A cloud mark that explains itself.

### Q40. What should the viewer say when a photo is not on the phone and there is no network?

Scenarios: [PHOTOS-MOB-030] in [photos-mobile.md](photos-mobile.md)

Recommendation: "This photo is not on this phone. Connect to a network to view it."

### Q41. What should the viewer say when a video not on the phone cannot play offline?

Scenarios: [PHOTOS-MOB-034] in [photos-mobile.md](photos-mobile.md)

Recommendation: Say that the video needs a network connection.

### Q42. How should the phone's caption field show the 2,000-character limit?

Scenarios: [PHOTOS-MOB-042] in [photos-mobile.md](photos-mobile.md)

Recommendation: Keep 2,000 characters, with a counter.

### Q43. Should a member caption photos on a phone that is not signed in?

Scenarios: [PHOTOS-MOB-044] in [photos-mobile.md](photos-mobile.md)

Recommendation: Yes: captions work without signing in.

### Q44. Where should the phone's delete question tell a member to restore a photo?

Scenarios: [PHOTOS-MOB-051] in [photos-mobile.md](photos-mobile.md)

Recommendation: Name a restore place this member can reach, as in Q23.

### Q45. What should the sign-in screen say for an address that is not a Starkeep deployment?

Scenarios: [PHOTOS-MOB-057] in [photos-mobile.md](photos-mobile.md)

Recommendation: Say that the address is not a Starkeep deployment.

### Q46. What should the sign-in screen say when the phone is offline?

Scenarios: [PHOTOS-MOB-058] in [photos-mobile.md](photos-mobile.md)

Recommendation: Say that the phone is offline.

### Q47. What should Photos say on a deployment where no cloud operator registered Photos for phones?

Scenarios: [PHOTOS-MOB-059] in [photos-mobile.md](photos-mobile.md)

Recommendation: Say that Photos is not set up for phones, and whom to ask.

### Q48. What should Photos say on a deployment that predates phone sign-in?

Scenarios: [PHOTOS-MOB-060] in [photos-mobile.md](photos-mobile.md)

Recommendation: Say that the deployment needs an update, and whom to ask.

### Q49. What should a member be able to do on a phone whose library belongs to another account?

Scenarios: [PHOTOS-MOB-064] in [photos-mobile.md](photos-mobile.md)

Recommendation: Offer a step in Photos, such as resetting the phone's library.

### Q50. What should "Sign out" do while a sync runs?

Scenarios: [PHOTOS-MOB-066] in [photos-mobile.md](photos-mobile.md)

Recommendation: Stop the sync and sign out.

### Q51. What should Settings say when a cloud operator ended the member's sign-in?

Scenarios: [PHOTOS-MOB-067] in [photos-mobile.md](photos-mobile.md)

Recommendation: A plain sentence, and "Sign in".

### Q52. What should the Sync section say while a busy deployment turns away uploads for a minute?

Scenarios: [PHOTOS-MOB-074] in [photos-mobile.md](photos-mobile.md)

Recommendation: "Uploading 3 files (12 MB)", with no alarm.

### Q53. What should "Sync now" say when the phone is offline?

Scenarios: [PHOTOS-MOB-076] in [photos-mobile.md](photos-mobile.md)

Recommendation: Say that the phone is offline.

### Q54. What should "Sync now" do while the deployment is busy for a minute?

Scenarios: [PHOTOS-MOB-077] in [photos-mobile.md](photos-mobile.md)

Recommendation: Keep trying quietly, and finish with no error.

### Q55. Should Settings explain what a ceiling decides?

Scenarios: [PHOTOS-MOB-080] in [photos-mobile.md](photos-mobile.md)

Recommendation: Yes, in one plain sentence.

### Q56. Should a member who lowers the phone's photo ceiling be able to free the space the larger sizes took?

Scenarios: [PHOTOS-MOB-082] in [photos-mobile.md](photos-mobile.md)

Recommendation: The phone frees the space on its own.

### Q57. What should the Face recognition panel say about where faces and names go?

Scenarios: [PHOTOS-PEOPLE-002] in [photos-people.md](photos-people.md)

Recommendation: Say what stays and what leaves when the member shares.

### Q58. What should the panel say when the face model download fails?

Scenarios: [PHOTOS-PEOPLE-010] in [photos-people.md](photos-people.md)

Recommendation: A plain sentence and "Try again".

### Q59. Should faces in newly added photos be found without pressing "Scan now"?

Scenarios: [PHOTOS-PEOPLE-020] in [photos-people.md](photos-people.md)

Recommendation: Yes: new photos are scanned on their own.

### Q60. What should the Scan card say after Photos restarted during a scan?

Scenarios: [PHOTOS-PEOPLE-022] in [photos-people.md](photos-people.md)

Recommendation: The scan resumes on its own.

### Q61. What should "Scan now" do while Photos is still making previews?

Scenarios: [PHOTOS-PEOPLE-023] in [photos-people.md](photos-people.md)

Recommendation: Start the scan on its own once the previews are made.

### Q62. What should happen to a running scan when new photos need previews?

Scenarios: [PHOTOS-PEOPLE-024] in [photos-people.md](photos-people.md)

Recommendation: Wait, then continue on its own.

### Q63. Should the scan count videos?

Scenarios: [PHOTOS-PEOPLE-027] in [photos-people.md](photos-people.md)

Recommendation: Count only photos.

### Q64. Should a deleted photo's faces leave People at once?

Scenarios: [PHOTOS-PEOPLE-029] in [photos-people.md](photos-people.md)

Recommendation: Yes, at once.

### Q65. Should face boxes stay on when the member steps to the next photo?

Scenarios: [PHOTOS-PEOPLE-034] in [photos-people.md](photos-people.md)

Recommendation: The boxes stay on.

### Q66. What should People do when a member gives a second group a name already in use?

Scenarios: [PHOTOS-PEOPLE-040] in [photos-people.md](photos-people.md)

Recommendation: Offer to merge.

### Q67. Should a member be able to pick from every face of a large group when splitting?

Scenarios: [PHOTOS-PEOPLE-046] in [photos-people.md](photos-people.md)

Recommendation: Show every face.

### Q68. Should names survive a rebuild of the groups?

Scenarios: [PHOTOS-PEOPLE-049] in [photos-people.md](photos-people.md)

Recommendation: Names move to the new group holding most of their faces.

### Q69. What should happen to faces and names when a member turns face detection off?

Scenarios: [PHOTOS-PEOPLE-052] in [photos-people.md](photos-people.md)

Recommendation: Ask whether to keep or delete them.

### Q70. Should "Delete data" remove Photos' face groups and names?

Scenarios: [PHOTOS-PEOPLE-054] in [photos-people.md](photos-people.md)

Recommendation: Yes: "Delete data" removes faces and names.

### Q71. What should People do with a group name too long to share?

Scenarios: [PHOTOS-PEOPLE-063] in [photos-people.md](photos-people.md)

Recommendation: Keep the name, and say that it is too long to share.

### Q72. Should a member be able to stop sharing names while face detection is off?

Scenarios: [PHOTOS-PEOPLE-064] in [photos-people.md](photos-people.md)

Recommendation: Yes: sharing can always be turned off.

### Q73. Should Photos keep trying to share face labels after the data server failed for a moment?

Scenarios: [PHOTOS-PEOPLE-065] in [photos-people.md](photos-people.md)

Recommendation: Yes: the labels arrive once the server answers.

### Q74. What should the album name field do with a name longer than 200 characters?

Scenarios: [PHOTOS-SHARE-005] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Keep the first 200 characters, as the other dialogs do.

### Q75. What should the "New album" form do when saving fails?

Scenarios: [PHOTOS-SHARE-007] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Keep the name, and say that saving failed.

### Q76. What should happen when one photo of a selection is already in 32 albums?

Scenarios: [PHOTOS-SHARE-016] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md), [PHOTOS-MOB-107] in [photos-mobile.md](photos-mobile.md)

Recommendation: Add what fits, and name the photo that is full.

### Q77. What should Photos say when removing a photo from an album fails?

Scenarios: [PHOTOS-SHARE-017] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Say that the removal failed.

### Q78. Should deleting a shared album while offline still turn its public link off?

Scenarios: [PHOTOS-SHARE-021] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md), [PHOTOS-MOB-112] in [photos-mobile.md](photos-mobile.md)

Recommendation: Yes: the link turns off once the computer reaches the cloud.

### Q79. Should an album change made on another device appear without a reload?

Scenarios: [PHOTOS-SHARE-025] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Yes, without a reload.

### Q80. Should a reload inside an album return to the same album?

Scenarios: [PHOTOS-SHARE-026] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Yes: the address names the album.

### Q81. Should a member be able to change the title visitors see on an existing link?

Scenarios: [PHOTOS-SHARE-041] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Yes, with the same address.

### Q82. What should the link dialog say on a computer with no cloud?

Scenarios: [PHOTOS-SHARE-043] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Say that public links need a cloud, with no "Try again".

### Q83. What should the link dialog say when Photos was never approved to publish links?

Scenarios: [PHOTOS-SHARE-044] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Say whom to ask.

### Q84. Should the link dialog on a computer say that photos added there appear after they sync?

Scenarios: [PHOTOS-SHARE-045] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Yes.

### Q85. Should the link dialog say that visitors can save the photos they see?

Scenarios: [PHOTOS-SHARE-046] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Yes.

### Q86. Should an album page retry loading the next photos on its own?

Scenarios: [PHOTOS-SHARE-051] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Retry on its own.

### Q87. Should photos keep loading on an album page open for more than an hour?

Scenarios: [PHOTOS-SHARE-052] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Yes: photos keep loading.

### Q88. What should a visitor see on an album whose photos are all still uploading?

Scenarios: [PHOTOS-SHARE-053] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Say that five photos are on their way.

### Q89. Should a link to one video start playing on its own?

Scenarios: [PHOTOS-SHARE-060] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Wait for the visitor's click.

### Q90. Should a link page retry on its own after a dropped connection?

Scenarios: [PHOTOS-SHARE-059] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Retry on its own.

### Q91. Should a link's chat preview show the album's title and a photo?

Scenarios: [PHOTOS-SHARE-061] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: The album's title, with no photo.

### Q92. How should a member fill an empty album on the phone?

Scenarios: [PHOTOS-MOB-102] in [photos-mobile.md](photos-mobile.md)

Recommendation: The empty album says to add photos from a photo's Share button.

### Q93. Should the phone offer public links on a deployment that runs no cloud Photos?

Scenarios: [PHOTOS-MOB-133] in [photos-mobile.md](photos-mobile.md)

Recommendation: No: the share sheet offers albums only.

### Q94. What should an album or the library show while all its photos wait for their files?

Scenarios: [PHOTOS-SHARE-069], [PHOTOS-SHARE-070] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md), [PHOTOS-MOB-147] in [photos-mobile.md](photos-mobile.md), [PHOTOS-MOBSYNC-071] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Count every photo in the album, and show no empty message in the album or the library while photos wait.

### Q95. On a computer, should Photos hide a photo until sync downloads a file for it?

Scenarios: [PHOTOS-MOBSYNC-026] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Yes, and PHOTOS-MOBSYNC-026 states the delay until the next sync pass.

### Q121. Which change stays when two devices change one album before they sync?

Scenarios: [PHOTOS-SHARE-096] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: The later change wins the whole album, as today, so a rename made on an offline computer can give way to a later cover choice.

## Answered

### Q111. What should Photos do when the phone is too full to copy its library before an upgrade?

Scenarios: [PHOTOS-MOBSYNC-057], [PHOTOS-MOBSYNC-065], [PHOTOS-MOBSYNC-066] in [photos-mobile-sync.md](photos-mobile-sync.md)

Recommendation: Photos says "Free up space on this phone." with "Try again", and adds "Continue without a copy", so the member decides.

Answer: Option 3 (owner, 2026-12-12). Photos adds "Continue without a copy", and the member decides.

### Q116. Should Photos keep an album when a busy cloud cannot say whether the album has a public link?

Scenarios: [PHOTOS-MOB-138] in [photos-mobile.md](photos-mobile.md), [PHOTOS-SHARE-074], [PHOTOS-SHARE-083] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Photos keeps the album, says "The cloud isn't answering.", and the member deletes the album later.

Answer: Option 2 (owner, 2026-12-12). Photos asks "Delete anyway?" and warns that a link may stay live, and the member decides. The scenarios are suboptimal: Photos should later delete the album at once and stop the link in the background (STA-266).

### Q117. May one album or photo have several public links at once?

Scenarios: [PHOTOS-MOB-139], [PHOTOS-MOB-140], [PHOTOS-MOB-135] in [photos-mobile.md](photos-mobile.md), [PHOTOS-SHARE-071], [PHOTOS-SHARE-078], [PHOTOS-SHARE-079] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: No: one link. Photos shows the link that stays open longest, and "Stop sharing" stops all of them.

Answer: Option 1 (owner, 2026-12-12). An album or photo has one link.

### Q118. How soon must a photo that a member removes on the phone leave a public link?

Scenarios: [PHOTOS-MOB-145], [PHOTOS-MOB-146] in [photos-mobile.md](photos-mobile.md)

Recommendation: Photos sends the removal at once, on Wi-Fi and on mobile data, so visitors lose the photo within about a minute.

Answer: Option 1 (owner, 2026-12-12). Photos sends the removal at once.

### Q119. Should Photos tell a member that a link change failed after the member closed the link screen or dialog?

Scenarios: [PHOTOS-MOB-143], [PHOTOS-MOB-148] in [photos-mobile.md](photos-mobile.md), [PHOTOS-SHARE-075], [PHOTOS-SHARE-076] in [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md)

Recommendation: Yes: a dialog names the album or photo and says what may not have happened.

Answer: Option 1 (owner, 2026-12-12). Photos shows a dialog that names the album or photo.
