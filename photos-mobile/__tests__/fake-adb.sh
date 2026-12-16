#!/bin/bash
# A stand-in for adb that `device-data.test.ts` puts first on PATH. It serves
# the folder FAKE_ADB_DATA as the app's data folder and answers the commands
# that `scripts/device-data.sh` sends:
#
#   shell "pidof <package>"           FAKE_ADB_PIDS, one entry per call ("-" for
#                                     no process); the last entry repeats
#   shell "am force-stop <package>"   logs the stop
#   shell|exec-out|exec-in "run-as <package> <command>"
#                                     runs <command> in FAKE_ADB_DATA; refuses
#                                     when FAKE_ADB_RELEASE=1 or the package is
#                                     not FAKE_ADB_PACKAGE
#
# FAKE_ADB_DROP names files, relative to FAKE_ADB_DATA, that an `exec-in`
# loses, as a folder that refuses writes would. FAKE_ADB_COPY_SKIP names one
# file that the `tar -cf` stream leaves out, as a copy cut short would. As adb itself, `exec-out` and
# `exec-in` report no exit status from the device. Every call lands in
# FAKE_ADB_STATE/calls.log.
set -u
state=${FAKE_ADB_STATE:?}
echo "$*" >>"$state/calls.log"

[ "${1:-}" = "-s" ] && shift 2
mode=${1:-}
shift
line="$*"

case "$line" in
  "pidof "*)
    n=$(($(cat "$state/pidof.count" 2>/dev/null || echo 0) + 1))
    echo "$n" >"$state/pidof.count"
    read -r -a pids <<<"${FAKE_ADB_PIDS:--}"
    index=$((n <= ${#pids[@]} ? n - 1 : ${#pids[@]} - 1))
    pid=${pids[$index]}
    [ "$pid" = "-" ] && exit 1
    echo "$pid"
    exit 0
    ;;
  "am force-stop "*)
    echo "${line#am force-stop }" >>"$state/force-stop.log"
    exit 0
    ;;
  "run-as "*)
    rest=${line#run-as }
    package=${rest%% *}
    command=${rest#"$package"}
    if [ "${FAKE_ADB_RELEASE:-}" = 1 ]; then
      echo "run-as: package not debuggable: $package" >&2
      status=1
    elif [ "$package" != "${FAKE_ADB_PACKAGE:-app.starkeep.photos}" ]; then
      echo "run-as: unknown package: $package" >&2
      status=1
    else
      if [ -n "${FAKE_ADB_COPY_SKIP:-}" ]; then
        command=${command/tar -cf -/tar -cf - --exclude=./$FAKE_ADB_COPY_SKIP}
      fi
      (cd "${FAKE_ADB_DATA:?}" && eval "$command")
      status=$?
      if [ "$mode" = exec-in ]; then
        for f in ${FAKE_ADB_DROP:-}; do rm -f "$FAKE_ADB_DATA/$f"; done
      fi
    fi
    [ "$mode" = shell ] && exit "$status"
    exit 0
    ;;
esac

echo "fake adb: no answer for: $mode $line" >&2
exit 2
