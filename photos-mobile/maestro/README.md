# Device flows

These Maestro flows drive the app on an Android emulator or phone, through Android's own share sheet. Vitest and Jest cannot reach that sheet. Each flow starts from a fresh install. Every flow in the table imports the camera roll without signing in, and section "The signed-in flow" describes the one that signs in. Each flow names the scenarios in `scenarios/photos-mobile.md` that it covers.

| Flow | Covers |
| --- | --- |
| `share-sheet.yaml` | The strip, Photos' buttons, ticking a neighbor, "Add to album" with "New album", and the bottom bar |
| `albums.yaml` | Making, filling, renaming, covering, emptying and deleting an album |
| `album-picker.yaml` | Searching the album picker and adding to an album from it |
| `link-signed-out.yaml` | The link screen on a phone that never signed in |
| `video.yaml` | Sending a short video as itself |
| `video-too-large.yaml` | A video over 100 MB opening the link screen instead |

## Running them

1. Start an emulator on Android 15 or later. The strip needs Android 15, and the flows were written on a Pixel 8 profile running Android 17 (API 37). Tile taps use screen fractions, so another screen shape may need different points.
2. Load the test library with `./push-media.sh`, which needs `ffmpeg` and `adb`. The flows expect its order: the large video first, the newest photo second, and the short video last.
3. Install a debug build and start Metro (`pnpm android`), or install a release build.
4. Run `pnpm test:device` from `photos-mobile`, or run one flow with `maestro test maestro/share-sheet.yaml`.
5. Stop the emulator with `adb shell sync && adb emu kill`. An emulator stopped by a signal can lose the files `push-media.sh` pushed.

Files in `subflows/` are steps the flows share, and a directory run skips them. A directory run skips `signed-in/` as well, so `pnpm test:device` needs no cloud.

## The signed-in flow

`signed-in/arrival.yaml` signs a member in on a real test cloud and waits for a photo that only the cloud held. The suite `../e2e-aws/signed-in.test.ts` runs the flow with `pnpm test:device:cloud`. The suite creates the member, uploads the photo to cloud Photos, runs the flow, and deletes the member after a pass. A failed run keeps the member.

No live cloud accepts an Android emulator. The flow needs a disposable test cloud that starkeep-core prepared for emulators, and a starkeep-core checkout that holds the preparation. Core's `e2e-aws/README.md`, section "A test cloud for Android emulators", explains what the preparation changes and what ends it.

1. Set `STARKEEP_CORE_DIR` to the core checkout, or keep the checkout beside this repository as `starkeep-core`. Set `STARKEEP_AWS_E2E_REGION` in `.env.local` at the root of this repository to the test cloud's region.
2. Prepare the test cloud, with Photos installed on it. A prefix starts with `sktest`.

   ```bash
   STARKEEP_AWS_TESTS=1 STARKEEP_AWS_STACK_PREFIX=<prefix> \
     pnpm --dir "$STARKEEP_CORE_DIR/e2e-aws" exec tsx src/app-cloud-run.ts install \
     --app-dir <this repository>/photos --emulators
   ```

3. Start one emulator with Google Play, connected to the internet, and install Photos on it, by steps 1 and 3 above. The flow needs no test library. With several emulators, name one in `ANDROID_SERIAL`. The suite refuses a real phone, because the flow deletes Photos' data on the device.
4. Run the suite from `photos-mobile`:

   ```bash
   STARKEEP_AWS_TESTS=1 STARKEEP_AWS_STACK_PREFIX=<prefix> pnpm test:device:cloud
   ```

Without `STARKEEP_AWS_TESTS=1`, the suite skips itself. On a cloud without the preparation, the suite stops before the flow and names the command that prepares the cloud.

The suite holds the prefix's run lock while it works, and never installs, updates or tears down the cloud. During the flow, Chrome on the emulator skips its first-run screen, and the flow ends the login session that Chrome holds for the test cloud.

Maestro writes every text it types into its logs. The suite therefore collects Maestro's output in a temporary folder, copies it without the member's password to `~/.local/state/starkeep-e2e/<prefix>/device-flows/`, and deletes the temporary folder. A run that something kills midway can leave the temporary folder `photos-device-flow-…` behind, with the password of that run's member. `maestro test` on the flow by hand gets no such treatment.

`pnpm typecheck:e2e` checks the suite's types against the linked core checkout.

## What the flows cannot see

- **Toasts.** "Added 2 photos to Party" is a toast, which Maestro does not read. The flows check the album's size instead.
- **A receiving app's draft.** The emulator's messaging apps need setting up first. The flows stop at the share sheet's "Sharing 2 images".
- **Links to a real cloud.** No flow makes a link on a signed-in phone. `link-signed-out.yaml` covers only the signed-out link screen.
- **A real phone's key hardware.** An emulator makes its key in software, and only a prepared test cloud accepts the key.

A debug build shows React Native's warning banner over the viewer's footer. `subflows/open-photo.yaml` dismisses the banner before it presses anything there.
