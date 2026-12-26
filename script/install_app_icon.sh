#!/usr/bin/env bash
set -euo pipefail

# SwiftPM builds just the executable. Install the app icon while assembling the bundle before signing.
contents="${1:?expected the app bundle Contents path}"
plist="$contents/Info.plist"
resources="$contents/Resources"

if [[ "${2:-}" != "--verify" ]]; then
    icon="$(cd "$(dirname "$0")/../Packaging" && pwd)/AppIcon.icon"
    work="$(mktemp -d "${TMPDIR:-/tmp}/Mac50g.icon.XXXXXX")"
    trap 'rm -rf "$work"' EXIT
    mkdir -p "$resources"

    # Xcode with Icon Composer generates icons for both the current OS and the minimum deployment target.
    if xcrun --find ictool >/dev/null 2>&1; then
        minimum="$(plutil -extract LSMinimumSystemVersion raw "$plist")"
        xcrun actool "$icon" --compile "$resources" --platform macosx \
            --target-device mac --minimum-deployment-target "$minimum" \
            --app-icon AppIcon --output-partial-info-plist "$work/AppIcon.plist" \
            --output-format human-readable-text --warnings --notices
        /usr/libexec/PlistBuddy -c "Merge '$work/AppIcon.plist'" "$plist"
    else
        # Older tools cannot composite the layers. Use the macOS icon rendered by the system.
        png="$(dirname "$icon")/AppIcon-legacy.png"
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
    echo "Error: the app icon file is missing or does not match Info.plist." >&2
    exit 1
fi
if [[ -f "$resources/Assets.car" ]] || plutil -extract CFBundleIconName raw "$plist" >/dev/null 2>&1; then
    if [[ ! -s "$resources/Assets.car" || "$(plutil -extract CFBundleIconName raw "$plist")" != AppIcon ]]; then
        echo "Error: the app icon asset catalog is missing or does not match Info.plist." >&2
        exit 1
    fi
fi
