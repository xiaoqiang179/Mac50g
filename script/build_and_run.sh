#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-run}"
APP_NAME="Mac50g"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLIST_TEMPLATE="$ROOT_DIR/Packaging/Info.plist"
BUNDLE_ID="$(plutil -extract CFBundleIdentifier raw "$PLIST_TEMPLATE")"
MIN_SYSTEM_VERSION="$(plutil -extract LSMinimumSystemVersion raw "$PLIST_TEMPLATE")"
DIST_DIR="$ROOT_DIR/dist"
SWIFT_BUILD_ARGS=(--package-path "$ROOT_DIR")
if [[ -n "${MAC50G_SATURNCORE_PATH:-}" ]]; then
    # Keep the optional dependency graph and its app separate from the default build.
    MAC50G_SATURNCORE_PATH="$(cd "$MAC50G_SATURNCORE_PATH" && pwd)"
    DIST_DIR="$DIST_DIR/SaturnPilot"
    SWIFT_BUILD_ARGS+=(--scratch-path "$ROOT_DIR/.build/saturn-pilot")
fi
APP_BUNDLE="$DIST_DIR/$APP_NAME.app"
APP_CONTENTS="$APP_BUNDLE/Contents"
APP_MACOS="$APP_CONTENTS/MacOS"
APP_BINARY="$APP_MACOS/$APP_NAME"
INFO_PLIST="$APP_CONTENTS/Info.plist"
ROM_50G="${HP50G_ROM:-$ROOT_DIR/emu48/hp4950emurom/rom.49g}"
ROM_48GX="${HP48GX_ROM:-$ROOT_DIR/emu48/roms/HP48GX-R/gxrom-r}"

# Both builds use the same document store. Never interrupt a running session.
if pgrep -x "$APP_NAME" >/dev/null; then
    echo "Mac50g is running. Quit normally to save your work before rebuilding." >&2
    exit 1
fi

pnpm --dir "$ROOT_DIR/tools" build
SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
export SDKROOT
swift build "${SWIFT_BUILD_ARGS[@]}"
BUILD_PATH="$(swift build "${SWIFT_BUILD_ARGS[@]}" --show-bin-path)"
BUILD_BINARY="$BUILD_PATH/$APP_NAME"
bash "$ROOT_DIR/script/verify_macos_sdk.sh" "$BUILD_BINARY" "$MIN_SYSTEM_VERSION"

rm -rf "$APP_BUNDLE"
mkdir -p "$APP_MACOS"
cp "$BUILD_BINARY" "$APP_BINARY"
chmod +x "$APP_BINARY"

cp "$PLIST_TEMPLATE" "$INFO_PLIST"
bash "$ROOT_DIR/script/install_localizations.sh" "$APP_CONTENTS/Resources"
python3 "$ROOT_DIR/script/install_licenses.py" "$ROOT_DIR/tools" "$APP_CONTENTS/Resources"
if [[ -n "${MAC50G_SATURNCORE_PATH:-}" ]]; then
    cp "$MAC50G_SATURNCORE_PATH/LICENSE" "$APP_CONTENTS/Resources/Licenses/SaturnCore.txt"
fi
bash "$ROOT_DIR/script/install_app_icon.sh" "$APP_CONTENTS"
python3 "$ROOT_DIR/script/verify_package.py" "$APP_BUNDLE"

open_development_rom() {
    if [[ ! -f "$1" ]]; then
        echo "Development ROM not found: $1" >&2
        exit 1
    fi
    /usr/bin/open "$APP_BUNDLE" --args --rom "$1"
}

case "$MODE" in
    --build|build)
        echo "$APP_BUNDLE"
        ;;
    run)
        /usr/bin/open "$APP_BUNDLE"
        ;;
    50g)
        open_development_rom "$ROM_50G"
        ;;
    48gx)
        open_development_rom "$ROM_48GX"
        ;;
    --debug|debug)
        lldb -- "$APP_BINARY"
        ;;
    --logs|logs)
        /usr/bin/open "$APP_BUNDLE"
        /usr/bin/log stream --info --style compact --predicate "process == \"$APP_NAME\""
        ;;
    --telemetry|telemetry)
        /usr/bin/open "$APP_BUNDLE"
        /usr/bin/log stream --info --style compact --predicate "subsystem == \"$BUNDLE_ID\""
        ;;
    --verify|verify)
        # Launch the bundle in isolation and check for an LCD frame. Debug mode disables document restoration and saves.
        if [[ -f "$ROM_50G" ]]; then
            VERIFY_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mac50g-verify.XXXXXX")"
            trap 'rm -f "$VERIFY_DIR/frame.txt"; rmdir "$VERIFY_DIR"' EXIT
            /usr/bin/open -n -W "$APP_BUNDLE" --args --rom "$ROM_50G" \
                --debug-dump-lcd "$VERIFY_DIR/frame.txt" --debug-exit
            test -s "$VERIFY_DIR/frame.txt"
        else
            echo "Verified the app bundle. Skipped the isolated launch because no HP 50g ROM was found." >&2
        fi
        ;;
    *)
        echo "usage: $0 [run|50g|48gx|--build|--debug|--logs|--telemetry|--verify]" >&2
        exit 2
        ;;
esac
