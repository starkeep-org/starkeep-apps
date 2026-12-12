# STA-377 owner questions

## Needs an answer

## Proceeding on a recommendation

### F120. Which change stays when two devices change one album before they sync? — STA-377, Merge-safe

Problem: A member renames an album on a computer without a connection, and later sets the album's cover in cloud Photos. After the computer syncs, the album has its old name again, and nothing tells the member.

Starkeep syncs an album's name, its cover and its deletion as one row, and the later change replaces the whole row. Two browsers on cloud Photos are not affected, and neither are two windows on one computer. The same rule lets a late rename on an offline computer bring back an album that the member deleted elsewhere, then without its photos.

- Option 1: The later change wins the whole album, as today. The member may have to repeat a rename or a cover choice, or delete an album again. The loss shows in the album list.
- Option 2: Photos keeps the name, the cover and the deletion apart, so each change survives. Photos needs a new table and moves the existing albums into it. A phone with an older Photos would show old names until its update.
- Recommendation: Option 1, because the loss is rare, visible and repaired with one press, while option 2 shows wrong names on every phone that has not updated.
- Scope: Merge-safe. Option 2 is a separate change of the data, and overturning the answer later costs the same as today.
- Repository question: Q121 in `scenarios/questions.md`.

```gherkin
@local @cloud
Scenario: [PHOTOS-SHARE-096] A member who renamed an album on an offline computer and then set its cover in cloud Photos finds the later change everywhere
  # Intent: unclear Q121
  Given the member renamed the album "Beach" to "Beach 2026" on a computer with no network connection
  And the member then set "sunset.jpg" as the cover of "Beach" in cloud Photos
  When the computer reconnects and syncs, and the member reopens Photos on both
  Then both show the album "Beach" with the cover "sunset.jpg"
```

Answer:

## Answered
