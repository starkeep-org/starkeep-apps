#!/bin/bash
# Snapshots, restores and compares Photos' data on an Android emulator or
# phone, for a device session that must start from known data. Each command
# checks its own work and exits non-zero when the check fails, so a setup
# mistake shows at once instead of as lost data later.
#
#   device-data.sh [--package <id>] [--device <serial>] snapshot <folder>
#   device-data.sh [--package <id>] [--device <serial>] restore <folder>
#   device-data.sh compare <folder> <folder>
#
# snapshot  Refuses while Photos runs, copies the app's data folder (without
#           cache, code_cache and lib) into <folder>/data, and writes
#           <folder>/check.txt with the file count and the byte total. The
#           check passes only when Photos stayed stopped and the copy holds
#           what the device held.
# restore   Writes a passed snapshot back over the app's data and counts the
#           files and bytes on the device. A count that differs exits 1.
# compare   Lists the files that differ between two passed snapshots. Exits
#           0 when none differ and 1 when some do.
#
# The package comes from --package, then PHOTOS_PACKAGE, then the app's own
# id. The device comes from --device, then ANDROID_SERIAL, then the one device
# adb sees. SNAPSHOT_RETRIES (default 5) and SNAPSHOT_RETRY_DELAY (seconds,
# default 3) bound the wait for Photos to stop. The commands use `run-as`, so
# they need a debug build.
set -euo pipefail

# macOS tar would otherwise add AppleDouble files to what it streams.
export COPYFILE_DISABLE=1

usage() {
  sed -n '7,9p' "$0" | sed 's/^# *//' >&2
  exit 2
}

fail() {
  echo "device-data: $*" >&2
  exit 1
}

package=${PHOTOS_PACKAGE:-app.starkeep.photos}
device=${ANDROID_SERIAL:-}
while [ $# -gt 0 ]; do
  case "$1" in
    --package) [ $# -ge 2 ] || usage; package=$2; shift 2 ;;
    --device) [ $# -ge 2 ] || usage; device=$2; shift 2 ;;
    -*) usage ;;
    *) break ;;
  esac
done
[ $# -ge 1 ] || usage
command=$1
shift

adb_cmd() {
  if [ -n "$device" ]; then adb -s "$device" "$@"; else adb "$@"; fi
}

# The device's shell parses each command string again, so the strings below
# escape what that shell must see.
EXCLUDED='\( -path ./cache -o -path ./code_cache -o -path ./lib \) -prune -o'
COUNT="find . $EXCLUDED -type f -exec wc -c {} \\;"

# Reads `wc -c` lines and prints "files=<n> bytes=<n>". Any other line, such
# as a run-as refusal that adb exec-out passes on with the output, fails the
# count instead of counting as a file.
tally() {
  awk '
    /^ *[0-9]+ / { files++; bytes += $1; next }
    { print "device-data: the count read an unexpected line: " $0 > "/dev/stderr"; bad = 1 }
    END { if (bad) exit 1; printf "files=%d bytes=%d\n", files, bytes }'
}

device_count() {
  adb_cmd exec-out "run-as $package $COUNT" | tally
}

host_count() {
  (cd "$1" && eval "$COUNT") | tally
}

require_debuggable() {
  adb_cmd shell "run-as $package true" >/dev/null 2>&1 ||
    fail "run-as refuses $package: install a debug build of Photos on the device first"
}

# Prints the process ID while Photos runs, and nothing once it stopped.
# `pidof` exits 1 when no process matches, and adb exits 1 when it cannot
# reach the device, so the device's own `|| true` keeps the first apart.
photos_pid() {
  adb_cmd shell "pidof $package || true" ||
    fail "adb could not ask the device whether Photos runs"
}

check_value() { # <folder> <key>
  sed -n "s/^$2=//p" "$1/check.txt" 2>/dev/null
}

require_passed() {
  [ "$(check_value "$1" passed)" = yes ] ||
    fail "$1 holds no passed snapshot check (check.txt with passed=yes); take the snapshot again"
}

snapshot() {
  [ $# -eq 1 ] || usage
  local folder=$1
  [ ! -e "$folder" ] || fail "$folder exists already; name a new folder"
  require_debuggable

  local retries=${SNAPSHOT_RETRIES:-5} delay=${SNAPSHOT_RETRY_DELAY:-3} pid attempt=1
  pid=$(photos_pid)
  while [ -n "$pid" ] && [ "$attempt" -lt "$retries" ]; do
    sleep "$delay"
    attempt=$((attempt + 1))
    pid=$(photos_pid)
  done
  [ -z "$pid" ] ||
    fail "Photos runs as process $pid, so its data may change during the copy. Stop it with: adb shell am force-stop $package"

  local on_device
  on_device=$(device_count)
  mkdir -p "$folder/data"
  adb_cmd exec-out "run-as $package tar -cf - --exclude=./cache --exclude=./code_cache --exclude=./lib ." |
    tar -xpf - -C "$folder/data"

  pid=$(photos_pid)
  if [ -n "$pid" ]; then
    printf '%s\npassed=no\n' "$on_device" | tr ' ' '\n' >"$folder/check.txt"
    fail "Photos started as process $pid during the copy, so $folder may mix two states. Stop it with: adb shell am force-stop $package, then take a new snapshot"
  fi

  local on_host
  on_host=$(host_count "$folder/data")
  if [ "$on_host" != "$on_device" ]; then
    printf '%s\npassed=no\n' "$on_device" | tr ' ' '\n' >"$folder/check.txt"
    fail "the copy holds $on_host, the device holds $on_device"
  fi
  printf '%s\npassed=yes\n' "$on_device" | tr ' ' '\n' >"$folder/check.txt"
  echo "device-data: snapshot $folder holds $on_device"
}

restore() {
  [ $# -eq 1 ] || usage
  local folder=$1
  require_passed "$folder"
  require_debuggable
  adb_cmd shell "am force-stop $package"
  adb_cmd shell "run-as $package find . -mindepth 1 -maxdepth 1 ! -name cache ! -name code_cache ! -name lib -exec rm -rf {} \\;"
  # The stream holds the folder's entries but never the folder itself: an
  # entry for "." would give the app's data folder the snapshot's mode, and
  # run-as refuses a data folder that others may read. `adb shell -T` waits
  # until the device's tar ends, which `adb exec-in` does not, but a tar
  # that skips a file it cannot write may still end well, so the count below
  # is the check that the device took every file.
  local entries
  entries=$(cd "$folder/data" && find . -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')
  if [ "$entries" -gt 0 ]; then
    (cd "$folder/data" && find . -mindepth 1 -maxdepth 1 -print0 | xargs -0 tar -cf -) |
      adb_cmd shell -T "run-as $package tar -xf -" || true
  fi

  local expected on_device
  expected="files=$(check_value "$folder" files) bytes=$(check_value "$folder" bytes)"
  on_device=$(device_count)
  [ "$on_device" = "$expected" ] ||
    fail "the device holds $on_device after the restore, the snapshot holds $expected"
  echo "device-data: restored $folder, the device holds $on_device"
}

# Prints "<path> <bytes> <sha256>" per file, sorted by path.
listing() {
  (cd "$1/data" && find . -type f -print0 | sort -z | while IFS= read -r -d '' f; do
    printf '%s %s %s\n' "$f" "$(wc -c <"$f" | tr -d ' ')" "$(shasum -a 256 "$f" | cut -d' ' -f1)"
  done)
}

compare() {
  [ $# -eq 2 ] || usage
  require_passed "$1"
  require_passed "$2"
  local differences
  differences=$(diff <(listing "$1") <(listing "$2") | grep '^[<>]' || true)
  if [ -n "$differences" ]; then
    echo "device-data: the snapshots differ (< $1, > $2):"
    echo "$differences"
    exit 1
  fi
  echo "device-data: the snapshots hold the same files"
}

case "$command" in
  snapshot) snapshot "$@" ;;
  restore) restore "$@" ;;
  compare) compare "$@" ;;
  *) usage ;;
esac
