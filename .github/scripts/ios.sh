#!/usr/bin/env bash
# Starts the newest iPhone simulator and runs the test page in its Safari.
set -euo pipefail
read -r id label < <(xcrun simctl list devices available --json | node -e '
  const d = JSON.parse(require("fs").readFileSync(0)).devices, v = (k) => k.match(/iOS-(\d+)-(\d+)/)?.slice(1).map(Number);
  const k = Object.keys(d).filter((k) => v(k) && d[k].some((x) => x.name.startsWith("iPhone"))).sort((a, b) => v(b)[0] - v(a)[0] || v(b)[1] - v(a)[1])[0];
  const p = d[k].find((x) => x.name.startsWith("iPhone")); console.log(p.udid, p.name + ", iOS " + v(k).join("."));')
echo "$label"; xcrun simctl boot "$id"; xcrun simctl bootstatus "$id" >/dev/null
code=0; node scripts/anywhere.ts ios-simulator --device "$label simulator, GitHub runner" --keep out --open "xcrun simctl openurl $id URL" "$@" || code=$?
xcrun simctl io "$id" screenshot screen.png || true
# The picture goes into the log too, small, because that is the quickest place to look.
[ $code = 0 ] || { sips -Z 500 -s format jpeg -s formatOptions 25 screen.png --out small.jpg >/dev/null; echo PICTURE; base64 -i small.jpg; echo END; }
exit $code
