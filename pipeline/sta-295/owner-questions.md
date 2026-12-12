# Owner questions: STA-295 (Photos mobile, release 1)

## Needs an answer

## Proceeding on a recommendation

## Answered

### F100. What does Photos do when the phone is too full to copy its library before an upgrade? — STA-295, Provisional

Problem: A member whose phone is almost full updates Photos, and Photos cannot make the safety copy it makes before an upgrade that rewrites its stored data. The member either waits outside the library or goes on without the copy.

The copy needs as much space as Photos' database, not the photos: the photos stay in the camera roll, untouched, in every option. The upgrade itself finishes whole or not at all, so the copy only guards against a wrong upgrade. The release of this PR is the first whose upgrade rewrites stored data, so its members are the first to meet this.

- Option 1: Photos waits. It shows "Free up space on this phone." with "Try again", and opens the library once there is room. The member cannot see the library until then.
- Option 2: Photos upgrades without the copy. The member sees the library at once, but a wrong upgrade would then leave nothing to recover albums, captions and unsynced details from. The upgrade needs about the same space for itself, so on a full phone it would often fail anyway.
- Option 3: Photos shows the message of option 1 and adds "Continue without a copy". The member decides. The upgrade still finishes whole or not at all, and a phone without room for the upgrade itself comes back to the same message.
- Recommendation: Option 3, because the member keeps the choice, as the owner decided in F54 and F110, and the safe way stays the first one offered. The code holds option 3 today.
- Repository question: Q111 in `scenarios/questions.md`.
- Scope: Provisional for this PR; #95 merged with the question open. Option 1 reverts the commit that added the button, and option 2 also removes one check in `photos-mobile/src/db/upgrade-copy.ts`. The answer is due before PR C-apps ships, the first release with such an upgrade.

```gherkin
@mobile
Scenario: [PHOTOS-MOBSYNC-057] A member whose phone is too full for an upgrade opens the library after freeing space
  # Intent: confirmed
  # Note: Photos copies its database before an upgrade that renames or moves stored data, and the copy and the upgrade each need about the database's size. The photos in the camera roll stay untouched.
  Given the new version of Photos holds an upgrade that changes the phone's stored data
  And the phone has too little free space for a copy of Photos' database
  When the member opens Photos for the first time after the update
  Then Photos shows "Free up space on this phone." with the buttons "Try again" and "Continue without a copy"
  When the member frees space and presses "Try again"
  Then Photos shows every photo it showed before the update
```

PHOTOS-MOBSYNC-065 and 066 in `scenarios/photos-mobile-sync.md` state what "Continue without a copy" does.

Answer: Option 3 (owner, 2026-12-12): "F100 Option 3".
