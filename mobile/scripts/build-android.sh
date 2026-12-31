#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export NODE_ENV=production
if [[ -z "${JAVA_HOME:-}" && -d /opt/homebrew/opt/openjdk@21 ]]; then
  export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
fi
if [[ -z "${ANDROID_HOME:-}" && -d /opt/homebrew/share/android-commandlinetools ]]; then
  export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
fi
if [[ -z "${GOOGLE_SERVICES_JSON:-}" ]]; then
  echo 'Building a local candidate without Firebase push. Configure GOOGLE_SERVICES_JSON before Play testing.'
fi
./node_modules/.bin/expo prebuild --platform android --no-install
cd android
./gradlew --no-daemon --max-workers=4 --console=plain \
  -I ../scripts/android-signing.gradle :app:bundleRelease :app:assembleRelease
cd ..
node scripts/verify-android.mjs
mkdir -p build
cp android/app/build/outputs/bundle/release/app-release.aab build/Domains.aab
cp android/app/build/outputs/apk/release/app-release.apk build/Domains.apk
