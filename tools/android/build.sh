#!/bin/sh
# Builds dist/IronCrown.apk from dist/local. Needs: aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 and a JDK.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
SDK=/usr/lib/android-sdk/platforms/android-23/android.jar
PY=${PY:-/home/user/venv/bin/python}
KEY="$HERE/release.keystore"   # keep this file and its password: updates must be signed with the same key
PASS="$HERE/release.pass"
[ -f "$KEY" ] && [ -f "$PASS" ] || { echo "missing $KEY or $PASS" >&2; exit 1; }
OUT="$ROOT/dist/apk"
"$PY" -I "$ROOT/tools/dist.py" local
rm -rf "$OUT"; mkdir -p "$OUT/classes" "$OUT/res" "$OUT/assets/www"
cp -r "$HERE/res/." "$OUT/res/"
mkdir -p "$OUT/res/mipmap-xxxhdpi"
"$PY" -I "$HERE/icon.py" "$OUT/res/mipmap-xxxhdpi/icon.png"
cp -r "$ROOT/dist/local/." "$OUT/assets/www/"
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$SDK" -d "$OUT/classes" $(find "$HERE/src" -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output="$OUT/classes.dex" "$OUT/classes"
aapt package -f -M "$HERE/AndroidManifest.xml" -S "$OUT/res" -A "$OUT/assets" -I "$SDK" -F "$OUT/unsigned.apk" -0 webp
(cd "$OUT" && aapt add -f unsigned.apk classes.dex >/dev/null)
zipalign -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
apksigner sign --ks "$KEY" --ks-pass file:"$PASS" --ks-key-alias game --out "$ROOT/dist/IronCrown.apk" "$OUT/aligned.apk"
apksigner verify "$ROOT/dist/IronCrown.apk"
rm -f "$ROOT/dist/IronCrown.apk.idsig"; rm -rf "$OUT"
ls -l "$ROOT/dist/IronCrown.apk"
