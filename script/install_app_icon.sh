#!/usr/bin/env bash
set -euo pipefail

# SwiftPM 只构建可执行文件，应用图标要随主包一起组装并在签名前写入。
contents="${1:?缺少应用的 Contents 路径}"
plist="$contents/Info.plist"
resources="$contents/Resources"

if [[ "${2:-}" != "--verify" ]]; then
    icon="$(cd "$(dirname "$0")/../Packaging" && pwd)/AppIcon.icon"
    work="$(mktemp -d "${TMPDIR:-/tmp}/Mac50g.icon.XXXXXX")"
    trap 'rm -rf "$work"' EXIT
    mkdir -p "$resources"

    # 带 Icon Composer 的 Xcode 同时生成当前系统和最低部署版本所需的图标。
    if xcrun --find ictool >/dev/null 2>&1; then
        minimum="$(plutil -extract LSMinimumSystemVersion raw "$plist")"
        xcrun actool "$icon" --compile "$resources" --platform macosx \
            --target-device mac --minimum-deployment-target "$minimum" \
            --app-icon AppIcon --output-partial-info-plist "$work/AppIcon.plist" \
            --output-format human-readable-text --warnings --notices
        /usr/libexec/PlistBuddy -c "Merge '$work/AppIcon.plist'" "$plist"
    else
        # 旧版 Xcode 或仅有命令行工具时，从同一张原图生成标准及 Retina 图标。
        png="$icon/Assets/Calculator.png"
        iconset="$work/AppIcon.iconset"
        mkdir "$iconset"
        for size in 16 32 128 256 512; do
            prefix="$iconset/icon_${size}x${size}"
            sips -Z "$size" "$png" --out "$prefix.png" >/dev/null
            sips -Z "$((size * 2))" "$png" --out "$prefix@2x.png" >/dev/null
        done
        iconutil -c icns "$iconset" -o "$resources/AppIcon.icns"
        plutil -insert CFBundleIconFile -string AppIcon "$plist"
    fi
fi

icon_file="$(plutil -extract CFBundleIconFile raw "$plist")"
if [[ "${icon_file%.icns}" != AppIcon || ! -s "$resources/AppIcon.icns" ]]; then
    echo "错误：应用图标文件缺失或与 Info.plist 不一致。" >&2
    exit 1
fi
if [[ -f "$resources/Assets.car" ]] || plutil -extract CFBundleIconName raw "$plist" >/dev/null 2>&1; then
    if [[ ! -s "$resources/Assets.car" || "$(plutil -extract CFBundleIconName raw "$plist")" != AppIcon ]]; then
        echo "错误：应用图标资源目录缺失或与 Info.plist 不一致。" >&2
        exit 1
    fi
fi
