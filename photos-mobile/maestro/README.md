# Device flows

These Maestro flows drive the app on an Android emulator or phone, through Android's own share sheet. Vitest and Jest cannot reach that sheet. Each flow starts from a fresh install that imports the camera roll without signing in, and each flow names the scenarios in `scenarios/photos-mobile.md` that it covers.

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

Files in `subflows/` are steps the flows share, and a directory run skips them.

## Snapshots of Photos' data

A device session that must start from known data, such as a check before and after an upgrade, runs `scripts/device-data.sh` from `photos-mobile` against a debug build:

- `scripts/device-data.sh snapshot <folder>` copies Photos' data into `<folder>/data` and writes the file count and the byte total to `<folder>/check.txt`. The script refuses while Photos runs, and its message names `adb shell am force-stop app.starkeep.photos` as the way to stop Photos.
- `scripts/device-data.sh restore <folder>` stops Photos, writes the snapshot back and counts the files on the device. A count that differs from `check.txt`, such as after a folder refused writes, exits non-zero with both counts.
- `scripts/device-data.sh compare <a> <b>` lists the files that differ between two passed snapshots. A snapshot without a passed check is refused, so a reported difference means that Photos changed its data.

`--package` or `PHOTOS_PACKAGE` names another build's package, and `--device` or `ANDROID_SERIAL` names the device when adb sees several. Checks that need a signed-in real phone belong to STA-385.

## What the flows cannot see

- **Toasts.** "Added 2 photos to Party" is a toast, which Maestro does not read. The flows check the album's size instead.
- **A receiving app's draft.** The emulator's messaging apps need setting up first. The flows stop at the share sheet's "Sharing 2 images".
- **Links to a real cloud.** Signing the emulator in to a deployment needs a cloud with Photos installed. These flows cover only the signed-out link screen.

A debug build shows React Native's warning banner over the viewer's footer. `subflows/open-photo.yaml` dismisses the banner before it presses anything there.
