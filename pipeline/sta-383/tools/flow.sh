#!/bin/bash
# flow.sh <label> <launch|scroll|viewer> [keep]
T=$(cd "$(dirname "$0")" && pwd); S=${STA383_DIR:?set STA383_DIR to a scratch folder}; mkdir -p "$S/runs"; P=app.starkeep.photos; cd $S
adb shell am force-stop $P; [ -z "$3" ] && adb shell pm trim-caches 999G
adb logcat -c; D=10; [ $2 = scroll ] && D=20; [ $2 = viewer ] && D=45
adb shell "atrace -b 65536 -t $D dalvik > /data/local/tmp/t.txt" & A=$!; sleep 1
adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
if [ $2 = scroll ]; then sleep 2; adb shell 'for i in 1 2 3 4 5 6 7 8 9 10 11 12; do input swipe 540 2000 540 400 60; done; for i in 1 2 3 4 5 6 7 8 9 10 11 12; do input swipe 540 500 540 2000 60; done'; fi
if [ $2 = viewer ]; then sleep 5; adb shell 'input tap 800 550; sleep 3; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do input swipe 950 1200 100 1200 80; sleep 1.6; done'; fi
wait $A; adb exec-out screencap -p > runs/$1.png
adb pull /data/local/tmp/t.txt runs/$1.trace >/dev/null; adb logcat -d -v threadtime > runs/$1.log; python "$T/report.py" $1
