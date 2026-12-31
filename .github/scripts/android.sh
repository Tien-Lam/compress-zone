#!/usr/bin/env bash
# Starts an Android emulator and runs the test page in its Chrome. $1 is the Android API level, the rest are files.
set -euo pipefail
api=$1; shift; image="system-images;android-$api;google_apis;x86_64"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm.rules >/dev/null
sudo udevadm control --reload-rules; sudo udevadm trigger --name-match=kvm
(yes || true) | sdkmanager --install platform-tools emulator "$image" >/dev/null
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"; mkdir -p "$ANDROID_AVD_HOME"
echo no | avdmanager create avd -n phone -k "$image" -d pixel_6 >/dev/null
emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -memory 6144 -cores 4 >emulator.log 2>&1 &
timeout 300 adb wait-for-device; timeout 300 adb shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 1; done'
# Just after starting, the connection can drop for a moment.
for i in 1 2 3 4 5; do adb root >/dev/null && break; [ $i != 5 ] || exit 1; sleep 3; timeout 60 adb wait-for-device; done; sleep 3; timeout 60 adb wait-for-device
adb shell "echo 'chrome --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb shell dumpsys package com.android.chrome | grep -m1 versionName
adb reverse tcp:4321 tcp:4321
code=0; node scripts/anywhere.ts "android-$api" --device "Android emulator, API $api, GitHub runner" --keep out --open "adb shell am start -a android.intent.action.VIEW -d URL com.android.chrome" "$@" || code=$?
adb exec-out screencap -p > screen.png || true
if [ $code != 0 ]; then echo "What the phone's own log says went wrong"; adb logcat -d -b crash | tail -60 | cut -c1-200 || true; adb logcat -d -v time '*:E' | grep -iE 'crash|fatal|died|lowmemory|killing|chromium|codec' | tail -60 | cut -c1-220 || true; adb logcat -d -v time | grep -iE 'lmkd|am_kill|has died|Fatal signal|tombstone' | tail -30 | cut -c1-220 || true; fi
exit $code
