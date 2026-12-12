#!/bin/bash
# fresh install + first import: first-import.sh <apk> <label> <seconds>
T=$(cd "$(dirname "$0")" && pwd); S=${STA383_DIR:?set STA383_DIR to a scratch folder}; mkdir -p "$S/runs"; P=app.starkeep.photos; cd $S
adb uninstall $P >/dev/null; adb install -r $1 | tail -1
for x in READ_MEDIA_IMAGES READ_MEDIA_VIDEO ACCESS_MEDIA_LOCATION POST_NOTIFICATIONS; do adb shell pm grant $P android.permission.$x 2>/dev/null; done
adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 6; adb shell input tap 540 2272; sleep 2; adb logcat -G 8M; adb logcat -c
adb shell "atrace -b 65536 -t $3 dalvik > /data/local/tmp/t.txt" & A=$!; sleep 1; adb shell input tap 880 1456; wait $A
adb pull /data/local/tmp/t.txt runs/$2.trace >/dev/null; adb logcat -d -v threadtime > runs/$2.log
python "$T/report.py" $2
