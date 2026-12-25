#!/usr/bin/env bash
# Start the Pixel 4a (Android 13) emulator from this folder. It keeps running after this script exits.
#   ./start.sh            start it (window on your Mac), wait for Android to boot
#   ./start.sh --install path/to/app.apk   also install an APK once booted
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export ANDROID_SDK_ROOT="$HERE/sdk" ANDROID_HOME="$HERE/sdk" ANDROID_AVD_HOME="$HERE/avd"
ADB="$HERE/sdk/platform-tools/adb"
if ! "$ADB" devices | grep -q '^emulator-5554'; then
  nohup "$HERE/sdk/emulator/emulator" -avd Pixel_4a_API_33 -timezone Asia/Kolkata -no-snapshot-load -no-boot-anim -gpu host \
    > "$HERE/logs/pixel4a-emulator.log" 2>&1 &
  disown
fi
echo "booting Pixel 4a (Android 13)…"
for _ in $(seq 1 90); do
  grep -q FATAL "$HERE/logs/pixel4a-emulator.log" 2>/dev/null && { grep FATAL "$HERE/logs/pixel4a-emulator.log"; exit 1; }
  [[ "$("$ADB" -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]] && { echo "ready: emulator-5554"; break; }
  sleep 3
done
if [[ "${1:-}" == "--install" && -n "${2:-}" ]]; then "$ADB" -s emulator-5554 install -r "$2"; fi
