#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-run}"
APP_NAME="Mac50g"
BUNDLE_ID="com.sunyongqiang.Mac50g"
MIN_SYSTEM_VERSION="13.0"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
APP_BUNDLE="$DIST_DIR/$APP_NAME.app"
APP_CONTENTS="$APP_BUNDLE/Contents"
APP_MACOS="$APP_CONTENTS/MacOS"
APP_BINARY="$APP_MACOS/$APP_NAME"
INFO_PLIST="$APP_CONTENTS/Info.plist"
DEVELOPMENT_ROM="$ROOT_DIR/emu48/hp4950emurom/rom.49g"

pkill -x "$APP_NAME" >/dev/null 2>&1 || true

pnpm --dir "$ROOT_DIR/tools" build
SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
export SDKROOT
swift build --package-path "$ROOT_DIR"
BUILD_PATH="$(swift build --package-path "$ROOT_DIR" --show-bin-path)"
BUILD_BINARY="$BUILD_PATH/$APP_NAME"
bash "$ROOT_DIR/script/verify_macos_sdk.sh" "$BUILD_BINARY" "$MIN_SYSTEM_VERSION"

rm -rf "$APP_BUNDLE"
mkdir -p "$APP_MACOS"
cp "$BUILD_BINARY" "$APP_BINARY"
chmod +x "$APP_BINARY"

plutil -create xml1 "$INFO_PLIST"
bash "$ROOT_DIR/script/install_localizations.sh" "$APP_CONTENTS/Resources"
plutil -insert CFBundleDevelopmentRegion -string en "$INFO_PLIST"
plutil -insert CFBundleExecutable -string "$APP_NAME" "$INFO_PLIST"
plutil -insert CFBundleIdentifier -string "$BUNDLE_ID" "$INFO_PLIST"
plutil -insert CFBundleName -string "$APP_NAME" "$INFO_PLIST"
plutil -insert CFBundlePackageType -string "APPL" "$INFO_PLIST"
plutil -insert LSMinimumSystemVersion -string "$MIN_SYSTEM_VERSION" "$INFO_PLIST"
plutil -insert NSPrincipalClass -string "NSApplication" "$INFO_PLIST"
plutil -insert NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' "$INFO_PLIST"
bash "$ROOT_DIR/script/install_app_icon.sh" "$APP_CONTENTS"

open_app() {
    if [[ -f "$DEVELOPMENT_ROM" ]]; then
        /usr/bin/open -n "$APP_BUNDLE" --args --rom "$DEVELOPMENT_ROM"
    else
        /usr/bin/open -n "$APP_BUNDLE"
    fi
}

case "$MODE" in
    run)
        open_app
        ;;
    --debug|debug)
        lldb -- "$APP_BINARY"
        ;;
    --logs|logs)
        open_app
        /usr/bin/log stream --info --style compact --predicate "process == \"$APP_NAME\""
        ;;
    --telemetry|telemetry)
        open_app
        /usr/bin/log stream --info --style compact --predicate "subsystem == \"$BUNDLE_ID\""
        ;;
    --verify|verify)
        open_app
        sleep 1
        pgrep -x "$APP_NAME" >/dev/null
        ;;
    *)
        echo "usage: $0 [run|--debug|--logs|--telemetry|--verify]" >&2
        exit 2
        ;;
esac
