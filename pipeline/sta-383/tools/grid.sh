#!/bin/bash
# grid.sh <label> [keep] - video of a launch; time until the visible grid stops changing
T=$(cd "$(dirname "$0")" && pwd); S=${STA383_DIR:?set STA383_DIR to a scratch folder}; mkdir -p "$S/runs"; P=app.starkeep.photos; cd $S
adb shell am force-stop $P; [ -z "$2" ] && adb shell pm trim-caches 999G; sleep 1
adb shell "screenrecord --size 540x1200 --bit-rate 12M --time-limit 11 /data/local/tmp/v.mp4 & sleep 1; monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; wait"
adb pull /data/local/tmp/v.mp4 runs/$1.mp4 >/dev/null; "${PYTHON:-python}" "$T/gridtime.py" $1
