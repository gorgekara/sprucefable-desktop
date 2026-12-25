#!/usr/bin/env bash
# Local-only companion to the normal standalone build. No distribution signing.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
base="$root/dist/mac/SpruceFable.app/Contents"
if [[ ! -x "$base/Helpers/node" ]]; then
  echo 'Build the standalone runtime first with npm run mac:standalone -- -' >&2
  exit 1
fi
# Keep hashed assets available to windows still using the previous bundle.
npm run build:client -- --outDir dist/developer/client
npm run build:server
mkdir -p dist/client
cp -R dist/developer/client/. dist/client/
app="$root/dist/developer/SpruceFable Dev.app"
contents="$app/Contents"
mkdir -p "$contents"/{MacOS,Helpers,Resources}
cp "$base/Helpers/node" "$contents/Helpers/node"
cp "$base/Resources/AppIcon.icns" "$contents/Resources/"
cp "$base/Info.plist" "$contents/"
plutil -replace CFBundleIdentifier -string com.sprucefable.desktop.dev "$contents/Info.plist"
plutil -replace CFBundleDisplayName -string 'SpruceFable Dev' "$contents/Info.plist"
plutil -replace CFBundleName -string 'SpruceFable Dev' "$contents/Info.plist"
swiftc -D LOCAL_DEVELOPMENT -parse-as-library -target arm64-apple-macosx13.0 \
  -framework AppKit -framework WebKit -framework SwiftUI -framework QuartzCore \
  "$root/macos/shared/SpruceFableMenuBar.swift" \
  "$root/macos/standalone/SpruceFableStandaloneApp.swift" \
  -o "$contents/MacOS/SpruceFable"
codesign --force --sign - --entitlements macos/standalone/entitlements-app.plist "$app"
codesign --verify --deep --strict "$app"
echo "Built $app"
