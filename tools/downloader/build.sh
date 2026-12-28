#!/bin/sh
# Builds dist/GameDownloader.apk. Needs: aapt apksigner zipalign dalvik-exchange android-sdk-platform-23, a JDK,
# and android-all from Maven Central (mvn dependency:go-offline) for the newer classes.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
SDK=/usr/lib/android-sdk/platforms/android-23/android.jar
API=$(ls "$HOME"/.m2/repository/org/robolectric/android-all/14-*/android-all-14-*.jar)
PY=${PY:-/home/user/venv/bin/python}
KEY="$ROOT/tools/android/release.keystore"   # the same key as the game; key and password are never in the repository
PASS="$ROOT/tools/android/release.pass"
[ -f "$KEY" ] && [ -f "$PASS" ] || { echo "missing $KEY: updates must be signed with the same key" >&2; exit 1; }
OUT="$ROOT/dist/downloader"
rm -rf "$OUT"; mkdir -p "$OUT/classes" "$OUT/res/mipmap-xxxhdpi" "$OUT/gen"
cp -r "$HERE/res/." "$OUT/res/"
"$PY" -I "$HERE/icon.py" "$OUT/res/mipmap-xxxhdpi/icon.png"
aapt package -f -M "$HERE/AndroidManifest.xml" -S "$OUT/res" -I "$SDK" -J "$OUT/gen" -F "$OUT/unsigned.apk"
javac -nowarn -Xlint:-options --release 8 -cp "$API" -d "$OUT/classes" $(find "$HERE/src" "$OUT/gen" -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output="$OUT/classes.dex" "$OUT/classes"
(cd "$OUT" && aapt add -f unsigned.apk classes.dex >/dev/null)
zipalign -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
apksigner sign --ks "$KEY" --ks-pass file:"$PASS" --ks-key-alias game --out "$ROOT/dist/GameDownloader.apk" "$OUT/aligned.apk"
apksigner verify "$ROOT/dist/GameDownloader.apk"
rm -f "$ROOT/dist/GameDownloader.apk.idsig"
ls -l "$ROOT/dist/GameDownloader.apk"
