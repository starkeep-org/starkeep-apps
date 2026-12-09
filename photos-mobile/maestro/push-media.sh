#!/bin/bash
# Fills the emulator's camera roll with the library the flows expect: ten
# photos, a 4-second video, and a 9-second video larger than the 100 MB the
# phone sends (PHOTOS-MOB-095). The large video sorts first in the grid and
# the short one last. Needs ffmpeg and adb.
set -euo pipefail

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

i=1
for color in red orange yellow green teal blue purple pink brown gray; do
  ffmpeg -loglevel error -y -f lavfi -i "color=c=$color:s=2400x1600" -frames:v 1 -q:v 3 \
    "$out/IMG_10$(printf %02d $i).jpg"
  i=$((i + 1))
done
ffmpeg -loglevel error -y -f lavfi -i testsrc=size=1280x720:rate=30 -t 4 -pix_fmt yuv420p "$out/VID_2001.mp4"
ffmpeg -loglevel error -y -f lavfi -i "nullsrc=s=1280x720:r=30,geq=random(1)*255:128:128" -t 9 \
  -c:v libx264 -b:v 110M -maxrate 110M -bufsize 220M -pix_fmt yuv420p \
  -metadata creation_time=2020-01-01T00:00:00Z "$out/VID_9001.mp4"

# The phone orders its camera roll by each file's modification time, which
# adb push keeps. Set the times the flows rely on instead of leaving them to
# how long each file took to make: the short video oldest, then the photos
# from IMG_1001 to IMG_1010, and the large video newest. The times sit in the
# last hour, because the app imports only the last 14 days of the camera roll
# (IMPORT_REACH_MS in src/media/import-cursor.ts).
stamp() { # seconds since the epoch -> touch -t format, on macOS or Linux
  date -r "$1" +%Y%m%d%H%M.%S 2>/dev/null || date -d "@$1" +%Y%m%d%H%M.%S
}
base=$(($(date +%s) - 3600))
touch -t "$(stamp "$base")" "$out/VID_2001.mp4"
for i in $(seq 1 10); do
  touch -t "$(stamp $((base + i * 60)))" "$out/IMG_10$(printf %02d "$i").jpg"
done
touch -t "$(stamp $((base + 20 * 60)))" "$out/VID_9001.mp4"

adb shell mkdir -p /sdcard/DCIM/Camera
for file in "$out"/*; do
  name=$(basename "$file")
  adb push "$file" "/sdcard/DCIM/Camera/$name" >/dev/null
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE \
    -d "file:///sdcard/DCIM/Camera/$name" >/dev/null
done
echo "Pushed $(ls "$out" | wc -l | tr -d ' ') files to /sdcard/DCIM/Camera."
# Write the files to the emulator's disk now. An emulator that stops before
# its storage syncs boots with empty files that the media store still lists.
adb shell sync
