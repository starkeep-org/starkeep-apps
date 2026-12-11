# STA-295 Photos mobile, release 1 (PR A-apps)

- ID: STA-295
- Short name: Photos mobile release 1 (PR A-apps)
- Operator: amkoller
- Ticket: STA-295
- Size: normal
- Order: 1
- Step: 3 done (`plan.md`; scenarios PHOTOS-MOBSYNC-050…058; decisions in `decisions.md`; F100 open, Merge-safe)
- Next: 4 Implementation, from step A-0 of `plan.md`
- Blocked by: starkeep-apps #91 (the branch stacks on its head 18b64a7)
- PR: —
- IDs: PHOTOS-MOBSYNC-050…069 (050…058 used), F100…109 (F100 used), A100…109 (A100…A103 used), apps Q111…115
- Updated: 2026-12-11 18:11

## Request

The owner's request and the requirements of STA-295 live in starkeep-core, `pipeline/sta-295/` on `feat/sta-295-release-2`. This branch carries the slice "PR A-apps" of `requirements.md`, section "Slices": "Photos mobile adopts the phone ledger and runner, the baseline stamp, the `Starkeep-Sync-Version` header, the `/health` check and the "Update required" banner (R14, R21, R22). The change follows core's release 1, because committed app code uses published core."

Core's release 1 is on npm since 2026-12-10: `@starkeep/storage-adapter` 0.12.0, `@starkeep/storage-sqlite` 0.11.0, `@starkeep/sync-engine` 0.15.0 and `@starkeep/protocol-primitives` 0.15.0. Release 2 goes live only after this change reaches phones.
