#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 NODE_ENV=production
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
export DOMAINS_IOS_ARCHIVE=1
project="$PWD"
out="$project/build"
mkdir -p "$out"
if [[ -n "${DOMAINS_IOS_WORK:-}" ]]; then
  work=$DOMAINS_IOS_WORK
else
  work=$(mktemp -d /private/tmp/domains-xcode.XXXXXX)
fi
echo "Using local Xcode workspace $work"
# Keep Xcode intermediates outside synced Documents folders.
mkdir -p "$work/mobile"
/usr/bin/rsync -a --exclude='*/android/build/' --exclude='*/android/.cxx/' \
  app src assets modules node_modules package.json package-lock.json app.json app.config.js tsconfig.json "$work/mobile/"
cd "$work/mobile"
./node_modules/.bin/expo prebuild --platform ios --no-install
cd ios
pod install
cd ..
xcodebuild -workspace ios/Domains.xcworkspace -scheme Domains \
  -configuration Release -destination 'generic/platform=iOS' \
  -archivePath "$work/Domains.xcarchive" -derivedDataPath "$work/DerivedData" \
  -jobs 5 archive
PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH" xcodebuild -exportArchive \
  -archivePath "$work/Domains.xcarchive" -exportPath "$work/export" \
  -exportOptionsPlist "$project/scripts/ExportOptions.plist"
cp "$work/export/Domains.ipa" "$out/Domains.ipa"
echo "Exported $out/Domains.ipa"
