#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
project_dir=$PWD
sdk_dir=${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}
if [[ -z "$sdk_dir" && "$(uname -s)" == Darwin ]]; then
  sdk_dir="$HOME/Library/Android/sdk"
fi
build_tools="$sdk_dir/build-tools/35.0.0"
android_jar="$sdk_dir/platforms/android-35/android.jar"
if [[ ! -x "$build_tools/aapt2" || ! -f "$android_jar" ]]; then
  echo "Install Android SDK Platform 35 and Build Tools 35.0.0, then set ANDROID_SDK_ROOT." >&2
  exit 1
fi

if [[ -z "${JAVA_HOME:-}" && "$(uname -s)" == Darwin ]]; then
  JAVA_HOME=$(/usr/libexec/java_home)
fi
export JAVA_HOME
if [[ -n "${JAVA_HOME:-}" ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi

output=${1:-"$project_dir/Download Files/OpenCloud-FireTV.apk"}
keystore="$HOME/.android/debug.keystore"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
mkdir -p "$work_dir/assets/www" "$work_dir/classes" "$work_dir/dex" "$(dirname "$output")"

webkit_version=1.12.1
curl --fail --silent --show-error --location --max-time 30 \
  "https://dl.google.com/dl/android/maven2/androidx/webkit/webkit/$webkit_version/webkit-$webkit_version.aar" \
  --output "$work_dir/webkit.aar"
echo "18a0a51ad129e0c8563f031d46c8a7e61169f56ae84e562a0d75686941262111  $work_dir/webkit.aar" | shasum -a 256 -c -
unzip -p "$work_dir/webkit.aar" classes.jar > "$work_dir/webkit.jar"

npm run build:web
rsync -a --exclude='*.map' web-dist/ "$work_dir/assets/www/"
cat js/native-audio.js fire-tv/assets/platinum-fullscreen.js > "$work_dir/assets/platinum-fullscreen.js"

"$build_tools/aapt2" compile --dir fire-tv/res -o "$work_dir/resources.zip"
"$build_tools/aapt2" link -I "$android_jar" --manifest fire-tv/AndroidManifest.xml \
  -A "$work_dir/assets" -o "$work_dir/unsigned.apk" "$work_dir/resources.zip"
javac --release 8 -Xlint:-options -classpath "$android_jar:$work_dir/webkit.jar" -d "$work_dir/classes" \
  fire-tv/src/com/opencloud/firetv/MainActivity.java
jar cf "$work_dir/classes.jar" -C "$work_dir/classes" .
"$build_tools/d8" --lib "$android_jar" --min-api 28 --output "$work_dir/dex" "$work_dir/classes.jar" "$work_dir/webkit.jar"
zip -q -j "$work_dir/unsigned.apk" "$work_dir/dex/classes.dex"
"$build_tools/zipalign" -f 4 "$work_dir/unsigned.apk" "$work_dir/aligned.apk"

if [[ ! -f "$keystore" ]]; then
  mkdir -p "$(dirname "$keystore")"
  keytool -genkeypair -keystore "$keystore" -storepass android -keypass android \
    -alias androiddebugkey -dname "CN=Android Debug,O=Android,C=US" \
    -keyalg RSA -keysize 2048 -validity 10000
fi
"$build_tools/apksigner" sign --ks "$keystore" --ks-key-alias androiddebugkey \
  --ks-pass pass:android --key-pass pass:android --out "$work_dir/OpenCloud-FireTV.apk" "$work_dir/aligned.apk"
"$build_tools/apksigner" verify --verbose "$work_dir/OpenCloud-FireTV.apk"
cp "$work_dir/OpenCloud-FireTV.apk" "$output"
echo "$output"
