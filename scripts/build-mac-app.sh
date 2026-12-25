#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
OLD_APP_DIR="$ROOT_DIR/macos/Bldy.app"
APP_DIR="$ROOT_DIR/macos/SpruceFable.app"
CONTENTS="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS/MacOS"
RES_DIR="$CONTENTS/Resources"
ICONSET_DIR="$ROOT_DIR/macos/AppIcon.iconset"
BASE_PNG="$ROOT_DIR/macos/AppIcon-1024.png"

rm -rf "$OLD_APP_DIR" "$APP_DIR" "$ICONSET_DIR" "$BASE_PNG"
mkdir -p "$MACOS_DIR" "$RES_DIR" "$ICONSET_DIR"

# 1. Render bespoke SpruceFable macOS Dock icon (.icns)
swift "$ROOT_DIR/macos/render_icon.swift" "$BASE_PNG"
for sz in 16 32 128 256 512; do
  sips -z "$sz" "$sz" "$BASE_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
  sz2=$((sz * 2))
  sips -z "$sz2" "$sz2" "$BASE_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET_DIR" -o "$RES_DIR/AppIcon.icns"
rm -rf "$ICONSET_DIR" "$BASE_PNG"

# 2. Write Info.plist
cat > "$CONTENTS/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>SpruceFable</string>
  <key>CFBundleExecutable</key>
  <string>SpruceFable</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.sprucefable.desktop</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>SpruceFable</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>6</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>UIDesignRequiresCompatibility</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>SpruceFable uses your selected microphone for local on-device Whisper voice dictation.</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

# 3. Compile native arm64 macOS Swift binary
swiftc -O -parse-as-library \
  -target arm64-apple-macosx13.0 \
  -framework AppKit -framework WebKit -framework SwiftUI -framework QuartzCore \
  "$ROOT_DIR/macos/shared/SpruceFableMenuBar.swift" \
  "$ROOT_DIR/macos/BldyApp.swift" \
  -o "$MACOS_DIR/SpruceFable"

# 4. Ad-hoc sign and refresh bundle timestamp so macOS picks up Info.plist changes immediately
codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true
touch "$APP_DIR"

echo "Built $APP_DIR"
