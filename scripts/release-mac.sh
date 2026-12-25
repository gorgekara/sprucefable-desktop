#!/usr/bin/env bash
# Build, Developer ID sign, package DMG, notarize with Apple, staple, and verify SpruceFable.
#
# Usage:
#   scripts/release-mac.sh                 Build, sign, notarize, staple, verify
#   scripts/release-mac.sh --install       Also install stapled SpruceFable.app into /Applications
#
# Notarization credentials:
#   Reads ~/.appstoreconnect/notary.env (NOTARY_KEY, NOTARY_KEY_ID, NOTARY_ISSUER)
#   or set NOTARY_KEYCHAIN_PROFILE=<profile-name>.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

INSTALL_APP=0
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL_APP=1 ;;
    *) echo "error: unknown option: $arg" >&2; exit 2 ;;
  esac
done

DEFAULT_IDENTITY="Developer ID Application: Gjorge Karakabakov (LEAXQ5K9CK)"
IDENTITY="${DEVELOPER_ID:-$DEFAULT_IDENTITY}"

if [[ -z "${NOTARY_KEYCHAIN_PROFILE:-}" && -f "$HOME/.appstoreconnect/notary.env" ]]; then
  # shellcheck disable=SC1090
  source "$HOME/.appstoreconnect/notary.env"
fi

NOTARY_AUTH_ARGS=()
if [[ -n "${NOTARY_KEYCHAIN_PROFILE:-}" ]]; then
  NOTARY_AUTH_ARGS=(--keychain-profile "$NOTARY_KEYCHAIN_PROFILE")
elif [[ -n "${NOTARY_KEY:-}" && -n "${NOTARY_KEY_ID:-}" && -n "${NOTARY_ISSUER:-}" ]]; then
  EXPANDED_KEY="${NOTARY_KEY/#\~/$HOME}"
  if [[ ! -f "$EXPANDED_KEY" ]]; then
    echo "error: NOTARY_KEY file does not exist: $EXPANDED_KEY" >&2
    exit 1
  fi
  NOTARY_AUTH_ARGS=(--key "$EXPANDED_KEY" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER")
else
  echo "error: missing Apple notarization credentials." >&2
  echo "       Provide ~/.appstoreconnect/notary.env (NOTARY_KEY, NOTARY_KEY_ID, NOTARY_ISSUER) or NOTARY_KEYCHAIN_PROFILE." >&2
  exit 1
fi

PKG_VERSION="$(python3 -c 'import json; print(json.load(open("package.json")).get("version", "0.1.0"))')"
export VERSION="${VERSION:-$PKG_VERSION}"
export BUILD="${BUILD:-1}"
OUT_DIR="${OUT_DIR:-$ROOT_DIR/dist/mac}"
APP_DIR="$OUT_DIR/SpruceFable.app"
DMG_PATH="$OUT_DIR/SpruceFable-${VERSION}.dmg"

echo "== Building standalone signed SpruceFable.app ($VERSION build $BUILD)"
bash "$ROOT_DIR/scripts/make-standalone-mac-app.sh" "$IDENTITY"

echo "== Creating signed DMG ($DMG_PATH)"
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT
ditto "$APP_DIR" "$STAGE_DIR/SpruceFable.app"
ln -s /Applications "$STAGE_DIR/Applications"
rm -f "$DMG_PATH"
hdiutil create -volname "SpruceFable" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_PATH" >/dev/null
codesign --force --timestamp --sign "$IDENTITY" "$DMG_PATH"

echo "== Submitting DMG to Apple Notary Service (waiting for result)..."
SUBMIT_JSON="$(mktemp)"
if ! xcrun notarytool submit "$DMG_PATH" "${NOTARY_AUTH_ARGS[@]}" --wait --output-format json > "$SUBMIT_JSON"; then
  echo "error: notarytool submit failed" >&2
  cat "$SUBMIT_JSON" >&2
  rm -f "$SUBMIT_JSON"
  exit 1
fi

SUBMISSION_ID="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d.get("id",""))' "$SUBMIT_JSON")"
SUBMISSION_STATUS="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d.get("status",""))' "$SUBMIT_JSON")"
rm -f "$SUBMIT_JSON"

echo "   Notarization submission ID: $SUBMISSION_ID"
echo "   Notarization status:        $SUBMISSION_STATUS"

if [[ "$SUBMISSION_STATUS" != "Accepted" ]]; then
  echo "error: Apple Notarization was NOT accepted (status: $SUBMISSION_STATUS). Fetching log..." >&2
  if [[ -n "$SUBMISSION_ID" ]]; then
    xcrun notarytool log "$SUBMISSION_ID" "${NOTARY_AUTH_ARGS[@]}" || true
  fi
  exit 1
fi

echo "== Stapling notarization ticket to DMG and SpruceFable.app"
xcrun stapler staple "$DMG_PATH"
xcrun stapler validate "$DMG_PATH"
xcrun stapler staple "$APP_DIR"
xcrun stapler validate "$APP_DIR"

echo "== Gatekeeper & signature verification"
codesign --verify --deep --strict --verbose=2 "$APP_DIR"
spctl -a -vvv -t exec "$APP_DIR"
spctl -a -t open --context context:primary-signature -v "$DMG_PATH"

if (( INSTALL_APP )); then
  echo "== Installing stapled SpruceFable.app into /Applications/SpruceFable.app"
  TMP_INSTALL="/Applications/.SpruceFable-install-$$.app"
  rm -rf "$TMP_INSTALL"
  ditto "$APP_DIR" "$TMP_INSTALL"
  rm -rf /Applications/SpruceFable.app
  mv "$TMP_INSTALL" /Applications/SpruceFable.app
  xcrun stapler validate /Applications/SpruceFable.app
  spctl -a -vvv -t exec /Applications/SpruceFable.app
fi

DMG_SHA="$(shasum -a 256 "$DMG_PATH" | awk '{print $1}')"
DMG_SIZE="$(ls -lh "$DMG_PATH" | awk '{print $5}')"
echo ""
echo "Notarized release ready:"
echo "  App:    $APP_DIR"
echo "  DMG:    $DMG_PATH ($DMG_SIZE)"
echo "  SHA256: $DMG_SHA"
if (( INSTALL_APP )); then
  echo "  Installed: /Applications/SpruceFable.app"
fi
