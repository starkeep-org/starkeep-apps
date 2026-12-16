#!/bin/bash
# A stand-in for adb that `device-data.test.ts` puts first on PATH. It serves
# the folder FAKE_ADB_DATA as the app's data folder and answers the commands
# that `scripts/device-data.sh` sends:
#
#   shell "pidof <package>"           FAKE_ADB_PIDS, one entry per call ("-" for
#                                     no process); the last entry repeats
#   shell "am force-stop <package>"   logs the stop
#   shell [-T]|exec-out "run-as <package> <command>"
#                                     runs <command> in FAKE_ADB_DATA; refuses
#                                     when FAKE_ADB_RELEASE=1, when the package
#                                     is not FAKE_ADB_PACKAGE, or when others may
#                                     read or write FAKE_ADB_DATA, as Android's
#                                     run-as does
#
# FAKE_ADB_DROP names files, relative to FAKE_ADB_DATA, that a `tar -x`
# loses, as a folder that refuses writes would. FAKE_ADB_COPY_SKIP names one
# file that the `tar -cf` stream leaves out, as a copy cut short would.
# FAKE_ADB_EXEC_OUT_NOISE is a line that `exec-out` prints before the
# command's output. As with adb itself, `exec-out` reports no exit status
# from the device and passes on its error messages with the output, while
# `shell` exits with the device command's status. From call number
# FAKE_ADB_OFFLINE_FROM on, every call fails as adb 37 does for a device
# that went away: `shell` prints "adb: <error>" and exits 1, and `exec-out`
# prints "error: <error>" and exits 255, both on standard error. A trailing
# `|| true` in a `shell` command works as on the device. Every call lands in
# FAKE_ADB_STATE/calls.log.
set -u
state=${FAKE_ADB_STATE:?}
echo "$*" >>"$state/calls.log"

[ "${1:-}" = "-s" ] && shift 2
mode=${1:-}
shift

if [ -n "${FAKE_ADB_OFFLINE_FROM:-}" ] && [ "$(wc -l <"$state/calls.log")" -ge "$FAKE_ADB_OFFLINE_FROM" ]; then
  if [ "$mode" = shell ]; then
    echo "adb: device offline" >&2
    exit 1
  fi
  echo "error: device offline" >&2
  exit 255
fi
[ "$mode" = shell ] && [ "${1:-}" = "-T" ] && shift
line="$*"
or_true=0
if [[ "$line" == *" || true" ]]; then
  or_true=1
  line=${line% || true}
fi

case "$line" in
  "pidof "*)
    n=$(($(cat "$state/pidof.count" 2>/dev/null || echo 0) + 1))
    echo "$n" >"$state/pidof.count"
    read -r -a pids <<<"${FAKE_ADB_PIDS:--}"
    index=$((n <= ${#pids[@]} ? n - 1 : ${#pids[@]} - 1))
    pid=${pids[$index]}
    [ "$pid" = "-" ] && exit $((1 - or_true))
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
    refusal=""
    others=$(ls -ld "${FAKE_ADB_DATA:?}" | cut -c8-10)
    if [ "${FAKE_ADB_RELEASE:-}" = 1 ]; then
      refusal="run-as: package not debuggable: $package"
    elif [ "$package" != "${FAKE_ADB_PACKAGE:-app.starkeep.photos}" ]; then
      refusal="run-as: unknown package: $package"
    elif [ "$others" != "---" ] && [ "$others" != "--x" ]; then
      refusal="run-as: $FAKE_ADB_DATA readable or writable by others"
    fi
    if [ -n "$refusal" ]; then
      if [ "$mode" = shell ]; then echo "$refusal" >&2; else echo "$refusal"; fi
      status=1
    else
      [ "$mode" = exec-out ] && [ -n "${FAKE_ADB_EXEC_OUT_NOISE:-}" ] && echo "$FAKE_ADB_EXEC_OUT_NOISE"
      # Android's toybox tar gives each extracted entry the archive's mode.
      command=${command/tar -xf -/tar -xpf -}
      if [ -n "${FAKE_ADB_COPY_SKIP:-}" ]; then
        command=${command/tar -cf -/tar -cf - --exclude=./$FAKE_ADB_COPY_SKIP}
      fi
      (cd "${FAKE_ADB_DATA:?}" && eval "$command")
      status=$?
      if [[ "$command" == *"tar -xpf -"* ]]; then
        for f in ${FAKE_ADB_DROP:-}; do rm -f "$FAKE_ADB_DATA/$f"; done
      fi
    fi
    [ "$mode" = shell ] && exit "$status"
    exit 0
    ;;
esac

echo "fake adb: no answer for: $mode $line" >&2
exit 2
