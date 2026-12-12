# STA-366 owner questions

## Needs an answer

## Proceeding on a recommendation

### F110. Should Photos keep an album when a busy cloud cannot say whether the album has a public link? — STA-366, Provisional

Problem: A member deletes an album on a connected phone while the cloud turns requests away. Photos cannot learn whether visitors can still open the album.

A phone with no connection is a separate case, which STA-266 and question Q78 own. This question covers a phone whose cloud answers with an error or does not answer in time.

- Option 1: Photos keeps the album, says "The cloud isn't answering.", and the member deletes the album later. A deleted album never leaves a live link. A member cannot delete any album on a connected phone while the cloud is broken.
- Option 2: Photos asks "Delete anyway?" and warns that a link may stay live. The member decides, and a link of a deleted album can stay live with no screen left to stop it from.
- Option 3: Photos deletes the album and stops the link later, in the background. The member waits for nothing, and Photos must remember links to stop, which is also the fix that Q78 asks for.
- Recommendation: Option 1, because it beats option 2 by leaving no live link behind. Option 3 can replace it once STA-266 has its fix.
- Scope: Provisional. Another answer changes "Delete album" in one function and PHOTOS-MOB-138.

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-138] A member who deletes an album while the cloud is busy keeps the album and reads why
  # Intent: unclear F110
  Given the member's album "Beach" has a public link
  And the phone has a connection, and the cloud turns requests away because it is busy
  When the member presses "Delete album" in the album's menu and confirms
  Then Photos says "The cloud isn't answering."
  And the Albums tab still lists "Beach"
```

Answer:

### F111. May one album or photo have several public links at once? — STA-366, Provisional

Problem: A member whose album has two links sees one of them. "Stop sharing" ends one, and the album stays public.

Photos shows one link per album and per photo, on the phone and on the web. Two links arise when two devices each make one before either sees the other's, and they arose from the fault that STA-366 fixes. The platform allows any number.

- Option 1: An album or photo has one link. Photos shows the link that stays open longest. "Stop sharing" stops all of them, "Replace link" leaves one address, and a new lifetime applies to all. Nobody sees a list, and a second address never shows up by itself.
- Option 2: Photos lists every link, and each one has its own expiry and its own "Stop sharing". A member can give two groups separate links and stop one of them. Every link screen grows a list, and "Stop sharing" no longer ends sharing.
- Recommendation: Option 1, because "Stop sharing" then always ends sharing, which option 2 gives up.
- Scope: Provisional. Option 2 is a new feature on both link screens. The shared rules sit in `packages/photos-albums`.

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-139] A member who stops sharing an album that got two links ends both
  # Intent: unclear F111
  Given the member made a link to the album "Beach" on the phone and, before the phone's link reached web Photos, another one in web Photos
  When the member opens the link screen of "Beach" on the phone, presses "Stop sharing", and confirms
  Then the screen offers "Create link" again
  And each link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

```gherkin
@mobile @cloud
Scenario: [PHOTOS-MOB-140] A member whose album got two links reads when the last one ends
  # Intent: unclear F111
  Given the member's album "Beach" has a link that expires tomorrow and a link that never expires
  When the member opens the link screen of "Beach" on the phone
  Then the screen reads "Never expires" and shows the address of that link
```

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-071] A member who stops sharing an album that got two links ends both
  # Intent: unclear F111
  Given the member made a link to the album "Beach" in web Photos and, before web Photos showed it on the phone, another one on the phone
  When the member opens the link dialog of "Beach" in web Photos, presses "Stop sharing", and confirms
  Then the dialog offers "Create link" again
  And each link's address, opened more than a minute later, shows "This link does not exist or was turned off."
```

Answer:

## Answered
