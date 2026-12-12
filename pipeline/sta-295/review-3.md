Reviewed head: 981b248e592c85519551c3701b695ce8ce8ab3ce

# STA-295 Photos mobile, release 1: review C

Reviewer: `revC-295a`, step 6, 2026-12-12. Scope: commit d10eac4 alone, PR #95. Each result names its source: **observed** in a run, or **code reading**. No device, emulator or simulator ran.

**No defect found, and no code changed.** On Android, the library opens after one more short read, and no answer of that read stops the library in this release. The main branch holds no `skill-profiles/write-self-code-review.md`, so no project checks applied.

## 1 and 2. Are these the right problems, and the right solution?

No concerns on Android. There, `Paths.availableDiskSpace` is `File.freeSpace`, which counts reserved blocks. `getFreeDiskStorageAsync` is `StatFs.availableBlocksLong`, which does not. Code reading of `expo-file-system` 57.0.7.

This release registers no breaking upgrade, so nothing reads the difference yet; release 2's upgrade does. No decision entry needs an owner question.

## 3. Is the design sound, and does it implement the intended behaviour?

Code reading of the native modules, unless the row says observed.

| Question | Android | iOS |
| --- | --- | --- |
| Can the read hang? | It makes one `StatFs` call and uses no network. It runs on the one thread that every Expo module shares. `loadSignedIn` reads the secure store on the same thread just before, so a blocked thread already stopped the library before this commit. | It asks the system for the capacity on Expo's shared serial queue. No timeout bounds it. |
| Can it be slow? | It waits for work already queued there, such as an AVIF encode when the library reopens. A first launch has no such work. | A report on Epic's forum gives about 70 ms on some devices. |
| Can it throw at once? | No. The function is `async`, so a missing native method also arrives as a rejection, and `catch` sets the difference to 0. The last new test observes a rejection. | The same. |
| Difference below zero | Only if `File.freeSpace` fails and answers 0. The check then counts too much space. | Usual, because the system counts files it can purge. The check then counts those files as free. |
| Null, then a number | `File.freeSpace` is never null. | `null - usable` is below zero, so the next number counts too high. |
| NaN | Neither source produces it. A NaN would pass the check, because `NaN < needed` is false. | The same. |

Every answer that is too high lets the upgrade go ahead. SQLite then refuses the copy on a full disk before any change, and Photos asks for space, as before d10eac4. Only an answer that is too low can hold the library back, and only at a breaking upgrade.

A background window pays for the same single read. The two sources read the same partition on Android, because Photos declares no install location and AOSP mirrors show that such an app does not move to adopted storage by default.

## 4. Is the test coverage strong enough?

- The tests fail without the change. I put back `platform.ts` from before d10eac4: 2 of the 3 new tests failed with "Received function did not throw", and the third passed, because it guards a missing answer. I then restored the file. Observed.
- The mocks answer as the real modules do: a synchronous number or null from `Paths`, and a promise that resolves to a number or rejects from the legacy module.
- No test or device run has read the two real sources. D3 in `plan.md` does, and the log line of `PhoneFullError` shows the resulting figure.

## 5 and 6. Is it as simple as it can be, and do the scenarios hold up?

No concerns. `pnpm check:scenarios`: 462 scenarios, 0 errors. PHOTOS-MOBSYNC-057 covers the behaviour, and no scenario needs a change.

## Declined

1. **The iOS answers need no code now.** `app.json` configures Android alone, and Photos' native modules have no iOS code, the sign-in key included. An iOS port should use `Paths` alone there, because the difference means purgeable files and not reserved blocks. A system answer of 0 would otherwise hold back a breaking upgrade at every try. I found reports of a 0 on macOS volumes only, and none on iOS.
2. **No timeout on the read.** The secure store read before it shares the thread and has none, so a timeout here would not let a blocked library open.

## Fixed, and For the user

None in either.
