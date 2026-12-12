# STA-366 owner questions

## Needs an answer

## Proceeding on a recommendation

## Answered

### F110. Should Photos keep an album when a busy cloud cannot say whether the album has a public link? — STA-366, Provisional

Problem: A member deletes an album on a connected phone or in web Photos while the cloud turns requests away. Photos cannot learn whether visitors can still open the album.

A phone or a computer that cannot reach the cloud is a separate case, which STA-266 and question Q78 own. This question covers a cloud that answers with an error or does not answer in time.

- Option 1: Photos keeps the album, says "The cloud isn't answering.", and the member deletes the album later. A deleted album never leaves a live link. A member cannot delete any album while the cloud is broken.
- Option 2: Photos asks "Delete anyway?" and warns that a link may stay live. The member decides, and a link of a deleted album can stay live with no screen left to stop it from.
- Option 3: Photos deletes the album and stops the link later, in the background. The member waits for nothing, and Photos must remember links to stop, which is also the fix that Q78 asks for.
- Recommendation: Option 1, because it beats option 2 by leaving no live link behind. Option 3 can replace it once STA-266 has its fix.
- Scope: Provisional. Another answer changes "Delete album" in one function on the phone and one in web Photos, with PHOTOS-MOB-138 and PHOTOS-SHARE-074.
- Repository question: Q116 in `scenarios/questions.md`.

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-138] A member who deletes an album while the cloud is busy keeps the album and reads why
  # Intent: unclear Q116
  Given the member's album "Beach" has a public link
  And the phone has a connection, and the cloud turns requests away because it is busy
  When the member presses "Delete album" in the album's menu and confirms
  Then Photos says "The cloud isn't answering."
  And the Albums tab still lists "Beach"
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-074] A member who deletes an album while the cloud is busy keeps the album and reads why
  # Intent: unclear Q116
  Given the member's album "Beach" has a public link
  And the member's Photos reaches the cloud, and the cloud turns requests away because it is busy
  When the member opens "Beach" in web Photos, presses "Delete album", and confirms
  Then Photos says "The cloud isn't answering."
  And the Albums tab still lists "Beach"
```

Answer: Option 2 (owner, 2026-12-12): "Option 2, marked suboptimal, we will do option 3 later. The system should not block users from doing what they want because of a possible unknown side effect." STA-266 is the ticket for option 3. The scenarios above are the ones the owner read; `scenarios/` now states option 2.

### F111. May one album or photo have several public links at once? — STA-366, Provisional

Problem: A member whose album has two links sees one of them. "Stop sharing" ends one, and the album stays public.

Photos shows one link per album and per photo, on the phone and on the web. Two links arise when two devices each make one before either sees the other's, and they arose from the fault that STA-366 fixes. The platform allows any number.

- Option 1: An album or photo has one link. Photos shows the link that stays open longest. "Stop sharing" stops all of them, "Replace link" leaves one address, and a new lifetime applies to all. Nobody sees a list, and a second address never shows up by itself.
- Option 2: Photos lists every link, and each one has its own expiry and its own "Stop sharing". A member can give two groups separate links and stop one of them. Every link screen grows a list, and "Stop sharing" no longer ends sharing.
- Recommendation: Option 1, because "Stop sharing" then always ends sharing, which option 2 gives up.
- Scope: Provisional. Option 2 is a new feature on both link screens. The shared rules sit in `packages/photos-albums`.
- Repository question: Q117 in `scenarios/questions.md`.

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-139] A member who stops sharing an album that got two links ends both
  # Intent: unclear Q117
  Given the member made a link to the album "Beach" on the phone and another one in web Photos, before either showed the other's link
  When the member opens the link screen of "Beach" on the phone, presses "Stop sharing", and confirms
  Then the screen offers "Create link" again
  And each link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-140] A member whose album got two links reads when the last one ends
  # Intent: unclear Q117
  Given the member's album "Beach" has a link that expires tomorrow and a link that never expires
  When the member opens the link screen of "Beach" on the phone
  Then the screen reads "Never expires" and shows the address of that link
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-071] A member who stops sharing an album that got two links ends both
  # Intent: unclear Q117
  Given the member made a link to the album "Beach" in web Photos and another one on the phone, before either showed the other's link
  When the member opens the link dialog of "Beach" in web Photos, presses "Stop sharing", and confirms
  Then the dialog offers "Create link" again
  And each link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-135] A member whose "Create link" lost its answer tries again and has one link
  # Intent: unclear Q117
  Given the member has the link screen of the album "Beach" open
  And the phone loses its connection right after it sent the request for a link
  When the member presses "Create link", and presses "Try again" once the phone has a connection again
  Then the screen shows the link's address
  And "Beach" has no other link
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-078] A member who replaces the link of an album that got two links has one new address
  # Intent: unclear Q117
  Given the member made a link to the album "Beach" in web Photos and another one on the phone, before either showed the other's link
  When the member opens the link dialog of "Beach" in web Photos, presses "Replace link", and confirms
  Then the dialog shows a new address
  And each old address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-079] A member whose "Create link" lost its answer in web Photos tries again and has one link
  # Intent: unclear Q117
  Given the member pressed "Create link" in the link dialog of the album "Beach", and the answer got lost after the cloud made the link
  And the cloud then turns some requests away because it is busy
  When the member presses "Create link" again, as often as it takes
  Then the dialog shows the link's address
  And "Beach" has no other link
```

Answer: Option 1 (owner, 2026-12-12): "Option 1".

### F112. How soon must a photo that a member removes on the phone leave a public link? — STA-367, Provisional

Problem: A member removes a photo from a shared album, or deletes a shared photo, and visitors can still open the photo. The phone already shows the photo as gone.

Today the change waits for the next regular sync: up to 30 seconds while Photos stays open, and otherwise the next background window or the next launch. No scenario states a promise, and STA-367 only recommends one.

- Option 1: Photos sends the removal at once, on Wi-Fi and on mobile data. Visitors lose the photo within about a minute, which is the time the edge cache can keep answering. Each removal costs a few small requests.
- Option 2: The removal waits for the next regular sync. Visitors can open the photo for 30 seconds more while Photos stays open, and for 15 minutes to several hours when the member leaves Photos.
- Recommendation: Option 1, because a member who removes a photo from a public album wants the photo gone, and option 2 leaves the photo public for hours without a word.
- Remaining delay under option 1: Photos cannot finish the sync when the member swipes the app away, when Android suspends it before the sync ends, or when the phone has no connection. The removal then waits for the next background window, which Android grants after 15 minutes at the earliest and after hours on an idle phone, or for the next launch.
- Scope: Provisional. Option 2 removes the extra sync and both scenarios.
- Repository question: Q118 in `scenarios/questions.md`.

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-145] A member who removes a photo from a shared album on the phone takes it from visitors at once
  # Intent: unclear Q118
  Given the member's album "Beach" has a public link
  And the phone can reach the cloud, on Wi-Fi or on mobile data
  When the member removes "a.jpg" from "Beach" on the phone
  Then the link's address, opened two minutes later, shows "Beach" without "a.jpg"
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-146] A member who deletes a shared photo on the phone takes it from visitors at once
  # Intent: unclear Q118
  Given the member's album "Beach" has a public link and holds "a.jpg"
  And the phone can reach the cloud, on Wi-Fi or on mobile data
  When the member deletes "a.jpg" from the library on the phone
  Then the link's address, opened two minutes later, shows "Beach" without "a.jpg"
```

Answer: Option 1 (owner, 2026-12-12): "Provided this is already built, option 1." The entry "Removals already leave the phone at once" in `decisions.md` confirms that the code holds it.

### F113. Should Photos tell a member that a link change failed after the member closed the link screen or dialog? — STA-366, Provisional

Problem: A member presses "Stop sharing", closes the link screen, and the stop fails. The album stays public, and nothing says so. Web Photos has the same gap when the member closes the link dialog.

- Option 1: Photos shows a dialog that names the album or photo. The member learns that the link is still on, and the dialog can interrupt something else the member does by then.
- Option 2: Photos says nothing. The "Shared" mark on the album stays, and a single photo has no such mark.
- Recommendation: Option 1, because a link that stays live without the member knowing is the fault STA-366 describes, and option 2 hides it.
- Scope: Provisional. Option 2 removes one dialog on the phone and one in web Photos, with PHOTOS-MOB-143, PHOTOS-MOB-148, PHOTOS-SHARE-075 and PHOTOS-SHARE-076.
- Repository question: Q119 in `scenarios/questions.md`.

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-143] A member who closes the link screen before a stop fails is told that sharing may still be on
  # Intent: unclear Q119
  Given the member's album "Beach" has a public link
  And the phone's connection is slow
  When the member presses "Stop sharing", confirms, and closes the link screen, and the phone then loses its connection
  Then a message names "Beach" and says "Sharing may still be on."
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-075] A member who closes the link dialog before a stop fails is told that sharing may still be on
  # Intent: unclear Q119
  Given the member's album "Beach" has a public link
  And the member's connection to the cloud is slow
  When the member presses "Stop sharing" in the link dialog of "Beach", confirms, and closes the dialog, and the connection then drops
  Then a message names "Beach" and says "Sharing may still be on."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-148] A member who closes the link screen before a new link's answer gets lost is told that the link may not have been created
  # Intent: unclear Q119
  Given the member has the link screen of the album "Beach" open
  And the phone loses its connection right after it sent the request for a link
  When the member presses "Create link" and closes the link screen
  Then a message names "Beach" and says "The link may not have been created."
  And the link screen of "Beach" shows the link once the phone has a connection again
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-076] A member who closes the link dialog before a new link's answer gets lost is told that the link may not have been created
  # Intent: unclear Q119
  Given the member has the link dialog of the album "Beach" open in web Photos
  And the connection to the cloud drops right after Photos sent the request for a link
  When the member presses "Create link" and closes the dialog
  Then a message names "Beach" and says "The link may not have been created."
  And the link dialog of "Beach", opened again once Photos reaches the cloud, shows the link
```

Answer: Option 1 (owner, 2026-12-12): "Option 1".

### F114. May the public link fixes merge before anyone checks them on a real phone? — STA-366, Blocking

Problem: Three checks of the phone's public links need a phone that is signed in to a cloud: "Stop sharing" in airplane mode, a photo that leaves a shared album, and an album's link that another device made. The cloud lets only a real phone sign in, because it asks Android to prove that the hardware is genuine. The emulator cannot prove that, so none of the three checks ran. The unit tests cover the same cases against a stand-in cloud, and four reviews read the code.

- Option 1: Merge #93 without the three checks. You run them on your own phone, about five minutes, after the next Photos update reaches it. Until then a fault that only a real phone and a real cloud show together can reach members. Today's Photos has more faults of this kind, which #93 fixes.
- Option 2: Hold #93 until someone runs the checks on a real phone against the test cloud. The phone must not hold your own Photos, because the test build replaces the app. Photos' phone update for release 2 changes two of the same files, so that work waits too or builds on #93.
- Option 3: Give the cloud a setting that accepts emulators on test stacks. Later phone checks then run without you. The setting weakens a security check if it ever reaches a live cloud.
- Recommendation: Option 1, because #93 removes known ways to leave a link live by mistake, and waiting keeps those faults on members' phones.
- Scope: Blocking for the merge of #93 alone. The other work goes on.

Answer: Option 1 (owner, 2026-12-11): "Yes it can merge without trying on a real phone". The checks move to the owner's phone after the next Photos update.
