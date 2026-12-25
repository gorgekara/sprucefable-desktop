#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

DEFAULT_IDENTITY="Developer ID Application: Gjorge Karakabakov (LEAXQ5K9CK)"
IDENTITY="${1:-${DEVELOPER_ID:-$DEFAULT_IDENTITY}}"

if [[ "$IDENTITY" != "-" ]] && ! security find-identity -v -p codesigning | grep -Fq "$IDENTITY"; then
  echo "error: signing identity not found in keychain: $IDENTITY" >&2
  echo "       pass '-' as first argument for an ad-hoc unsigned local test build" >&2
  exit 1
fi

PKG_VERSION="$(python3 -c 'import json; print(json.load(open("package.json")).get("version", "0.1.0"))')"
VERSION="${VERSION:-$PKG_VERSION}"
BUILD="${BUILD:-1}"
NODE_VERSION="${NODE_VERSION:-24.24.0}"
OUT_DIR="${OUT_DIR:-$ROOT_DIR/dist/mac}"
APP_DIR="$OUT_DIR/SpruceFable.app"
CONTENTS="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS/MacOS"
HELPERS_DIR="$CONTENTS/Helpers"
RES_DIR="$CONTENTS/Resources"
SERVER_DIR="$RES_DIR/server"
CACHE_DIR="$ROOT_DIR/.cache"

ENTITLEMENTS_APP="$ROOT_DIR/macos/standalone/entitlements-app.plist"
ENTITLEMENTS_NODE="$ROOT_DIR/macos/standalone/entitlements-node.plist"

echo "== [1/6] Building SpruceFable client + server bundles"
if [[ "${SKIP_BUILD:-0}" != "1" ]]; then
  npm run build
fi

echo "== [2/6] Preparing official standalone Node.js v${NODE_VERSION} (darwin-arm64)"
mkdir -p "$CACHE_DIR"
NODE_TARBALL="node-v${NODE_VERSION}-darwin-arm64.tar.gz"
NODE_TARBALL_PATH="$CACHE_DIR/$NODE_TARBALL"
NODE_BIN_CACHED="$CACHE_DIR/node-v${NODE_VERSION}-darwin-arm64"

if [[ ! -x "$NODE_BIN_CACHED" ]]; then
  if [[ ! -f "$NODE_TARBALL_PATH" ]]; then
    echo "   Downloading https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TARBALL}"
    curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/${NODE_TARBALL}" -o "$NODE_TARBALL_PATH"
  fi
  EXPECTED_SHA="$(curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt" | awk -v f="$NODE_TARBALL" '$2 == f { print $1 }')"
  if [[ -z "$EXPECTED_SHA" ]]; then
    echo "error: failed to fetch expected SHA-256 for $NODE_TARBALL" >&2
    exit 1
  fi
  ACTUAL_SHA="$(shasum -a 256 "$NODE_TARBALL_PATH" | awk '{ print $1 }')"
  if [[ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]]; then
    rm -f "$NODE_TARBALL_PATH"
    echo "error: SHA-256 mismatch for $NODE_TARBALL (expected $EXPECTED_SHA, got $ACTUAL_SHA)" >&2
    exit 1
  fi
  echo "   Verified Node.js SHA-256 ($ACTUAL_SHA)"
  TMP_NODE_EXTRACT="$(mktemp -d)"
  tar -xzf "$NODE_TARBALL_PATH" -C "$TMP_NODE_EXTRACT" "node-v${NODE_VERSION}-darwin-arm64/bin/node"
  cp "$TMP_NODE_EXTRACT/node-v${NODE_VERSION}-darwin-arm64/bin/node" "$NODE_BIN_CACHED"
  chmod 755 "$NODE_BIN_CACHED"
  rm -rf "$TMP_NODE_EXTRACT"
fi

# Verify standalone Node binary has zero Homebrew or /usr/local dynamic dependencies
if otool -L "$NODE_BIN_CACHED" | grep -Eq '(/opt/homebrew|/usr/local)'; then
  echo "error: bundled node binary links against non-system dylibs:" >&2
  otool -L "$NODE_BIN_CACHED" >&2
  exit 1
fi
echo "   Standalone Node runtime ready: $("$NODE_BIN_CACHED" -v) ($(lipo -archs "$NODE_BIN_CACHED"))"

echo "== [3/6] Assembling SpruceFable.app bundle ($VERSION build $BUILD)"
rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR" "$HELPERS_DIR" "$RES_DIR" "$SERVER_DIR"

# Render bespoke S-Spire macOS Dock icon (.icns)
TMP_ICON_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_ICON_DIR"' EXIT
BASE_PNG="$TMP_ICON_DIR/AppIcon-1024.png"
ICONSET_DIR="$TMP_ICON_DIR/AppIcon.iconset"
mkdir -p "$ICONSET_DIR"
swift "$ROOT_DIR/macos/render_icon.swift" "$BASE_PNG" >/dev/null
for sz in 16 32 128 256 512; do
  sips -z "$sz" "$sz" "$BASE_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
  sz2=$((sz * 2))
  sips -z "$sz2" "$sz2" "$BASE_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET_DIR" -o "$RES_DIR/AppIcon.icns"

# Compile native Apple Silicon standalone Swift host executable
SWIFT_FLAGS=(-O -parse-as-library)
if [[ "${SPRUCEFABLE_LOCAL_DEVELOPER_MODE:-0}" == "1" ]]; then
  SWIFT_FLAGS+=(-D LOCAL_DEVELOPER_MODE)
fi
swiftc "${SWIFT_FLAGS[@]}" \
  -target arm64-apple-macosx13.0 \
  -framework AppKit -framework WebKit -framework SwiftUI -framework QuartzCore \
  "$ROOT_DIR/macos/shared/SpruceFableMenuBar.swift" \
  "$ROOT_DIR/macos/standalone/SpruceFableStandaloneApp.swift" \
  -o "$MACOS_DIR/SpruceFable"

# Install bundled standalone Node.js binary in Contents/Helpers/node
cp "$NODE_BIN_CACHED" "$HELPERS_DIR/node"
chmod 755 "$HELPERS_DIR/node"

# Write production Info.plist
cat > "$CONTENTS/Info.plist" << PLIST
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
  <string>${VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${BUILD}</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.developer-tools</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSHumanReadableCopyright</key>
  <string>© 2026 Gjorge Karakabakov</string>
  <key>UIDesignRequiresCompatibility</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>SpruceFable uses your selected microphone for local on-device Whisper voice dictation.</string>
  <key>NSLocalNetworkUsageDescription</key>
  <string>SpruceFable communicates with its embedded local workspace engine on 127.0.0.1.</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
PLIST

echo "== [4/6] Staging production server payload and pruning non-macOS binaries"
mkdir -p "$SERVER_DIR/dist"
cp -R "$ROOT_DIR/dist/client" "$SERVER_DIR/dist/client"
cp -R "$ROOT_DIR/dist/server" "$SERVER_DIR/dist/server"
cp "$ROOT_DIR/package.json" "$SERVER_DIR/package.json"
cp "$ROOT_DIR/package-lock.json" "$SERVER_DIR/package-lock.json"

(
  cd "$SERVER_DIR"
  npm ci --omit=dev --no-audit --no-fund >/dev/null
)

# Remove lockfile, npm shims, and browser-only dependencies already bundled into dist/client
rm -rf \
  "$SERVER_DIR/package-lock.json" \
  "$SERVER_DIR/node_modules/.bin" \
  "$SERVER_DIR/node_modules/.package-lock.json" \
  "$SERVER_DIR/node_modules/react" \
  "$SERVER_DIR/node_modules/react-dom" \
  "$SERVER_DIR/node_modules/lucide-react" \
  "$SERVER_DIR/node_modules/scheduler"

# Strip non-darwin-arm64 prebuilt native binaries (Linux, Windows, Intel x64) so Apple Notarization stays clean
find "$SERVER_DIR/node_modules" -type d \( \
  -name "linux" -o -name "win32" -o -name "android" -o -name "freebsd" -o -name "x64" -o -name "ia32" -o -name "arm" \
\) -path "*/bin/*" -prune -exec rm -rf {} +

find "$SERVER_DIR/node_modules" -type f \( \
  -name "*.exe" -o -name "*.dll" -o -name "*.so" -o -name "*.so.*" -o -name "*.pdb" -o -name "*.lib" -o -name "*.a" -o -name "*.map" -o -name "*.d.ts" \
\) -delete

# Remove any broken symlinks inside node_modules
find "$SERVER_DIR/node_modules" -type l ! -exec test -e {} \; -delete

# Audit every bundled Mach-O binary and verify zero foreign ELF/PE binaries remain
echo "   Auditing bundled binaries..."
FOREIGN_BINARIES=0
MACHO_FILES=()
while IFS= read -r -d '' f; do
  desc="$(file -b "$f" 2>/dev/null || true)"
  if [[ "$desc" == *"Mach-O"* ]]; then
    MACHO_FILES+=("$f")
    if otool -L "$f" | grep -Eq '(/opt/homebrew|/usr/local)'; then
      echo "error: bundled Mach-O links to non-system path: $f" >&2
      otool -L "$f" >&2
      exit 1
    fi
  elif [[ "$desc" == *"ELF "* || "$desc" == *"PE32"* || "$desc" == *"MS-DOS executable"* ]]; then
    echo "   Removing foreign binary: $f ($desc)"
    rm -f "$f"
    FOREIGN_BINARIES=$((FOREIGN_BINARIES + 1))
  fi
done < <(find "$SERVER_DIR/node_modules" -type f -print0)

echo "   Found ${#MACHO_FILES[@]} arm64 Mach-O native addon/dylib file(s) to sign (removed $FOREIGN_BINARIES foreign binaries)."

echo "== [5/6] Signing bundle inside-out ($IDENTITY)"
# Clear extended attributes (FinderInfo, quarantine, provenance) that break codesign sealing
xattr -cr "$APP_DIR"

if [[ "$IDENTITY" == "-" ]]; then
  if (( ${#MACHO_FILES[@]} > 0 )); then
    for f in "${MACHO_FILES[@]}"; do
      codesign --force --sign - "$f"
    done
  fi
  codesign --force --entitlements "$ENTITLEMENTS_NODE" --sign - "$HELPERS_DIR/node"
  codesign --force --entitlements "$ENTITLEMENTS_APP" --sign - "$MACOS_DIR/SpruceFable"
  codesign --force --entitlements "$ENTITLEMENTS_APP" --sign - "$APP_DIR"
else
  # 1. Sign all embedded .dylib and .node native binaries first
  if (( ${#MACHO_FILES[@]} > 0 )); then
    for f in "${MACHO_FILES[@]}"; do
      codesign --force --options runtime --timestamp --sign "$IDENTITY" "$f"
    done
  fi
  # 2. Sign bundled Node runtime with V8 JIT + library-validation entitlements
  codesign --force --options runtime --timestamp \
    --entitlements "$ENTITLEMENTS_NODE" \
    --sign "$IDENTITY" \
    "$HELPERS_DIR/node"
  # 3. Sign main Swift host binary with app entitlements
  codesign --force --options runtime --timestamp \
    --entitlements "$ENTITLEMENTS_APP" \
    --sign "$IDENTITY" \
    "$MACOS_DIR/SpruceFable"
  # 4. Seal and sign the outer .app bundle
  codesign --force --options runtime --timestamp \
    --entitlements "$ENTITLEMENTS_APP" \
    --sign "$IDENTITY" \
    "$APP_DIR"
fi

echo "== [6/6] Verifying code signature"
codesign --verify --deep --strict --verbose=2 "$APP_DIR"
touch "$APP_DIR"

APP_SIZE="$(du -sh "$APP_DIR" | awk '{print $1}')"
echo "Built standalone app: $APP_DIR ($APP_SIZE, arch: $(lipo -archs "$MACOS_DIR/SpruceFable"), signed: $IDENTITY)"
