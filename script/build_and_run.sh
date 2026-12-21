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
ROM_50G="${HP50G_ROM:-$ROOT_DIR/emu48/hp4950emurom/rom.49g}"
ROM_48GX="${HP48GX_ROM:-$ROOT_DIR/emu48/roms/HP48GX-R/gxrom-r}"

# 各种启动方式共用一个可执行文件。不要用信号中断正在保存的会话。
if pgrep -x "$APP_NAME" >/dev/null; then
    echo "Mac50g 已在运行。请正常退出以保存当前进度，再重新构建。" >&2
    exit 1
fi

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

open_development_rom() {
    if [[ ! -f "$1" ]]; then
        echo "找不到开发用 ROM：$1" >&2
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
        # 独立启动应用包，验证实际输出了 LCD 帧。调试模式禁用文档恢复和存档。
        if [[ -f "$ROM_50G" ]]; then
            VERIFY_DIR="$(mktemp -d "${TMPDIR:-/tmp}/mac50g-verify.XXXXXX")"
            trap 'rm -f "$VERIFY_DIR/frame.txt"; rmdir "$VERIFY_DIR"' EXIT
            /usr/bin/open -n -W "$APP_BUNDLE" --args --rom "$ROM_50G" \
                --debug-dump-lcd "$VERIFY_DIR/frame.txt" --debug-exit
            test -s "$VERIFY_DIR/frame.txt"
        else
            echo "已验证应用包。未找到 HP 50g ROM，跳过隔离启动检查。" >&2
        fi
        ;;
    *)
        echo "usage: $0 [run|50g|48gx|--build|--debug|--logs|--telemetry|--verify]" >&2
        exit 2
        ;;
esac
