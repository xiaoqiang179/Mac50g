#!/usr/bin/env bash
set -euo pipefail

APP_NAME="Mac50g"
MIN_SYSTEM_VERSION="13.0"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLIST_TEMPLATE="$ROOT_DIR/Packaging/Info.plist"
DIST_DIR="$ROOT_DIR/dist"
BUILD_ROOT="$ROOT_DIR/.build/distribution"

VERSION="${1:-${MAC50G_VERSION:-0.1.0}}"
BUILD_NUMBER="${BUILD_NUMBER:-1}"
BUNDLE_IDENTIFIER="${BUNDLE_IDENTIFIER:-com.sunyongqiang.Mac50g}"
ARCHS="${ARCHS:-arm64 x86_64}"
CODE_SIGN_IDENTITY="${CODE_SIGN_IDENTITY:--}"
NOTARYTOOL_PROFILE="${NOTARYTOOL_PROFILE:-}"

if [[ "$VERSION" == "-h" || "$VERSION" == "--help" ]]; then
    cat <<'EOF'
Usage: ./script/package_dmg.sh [version]

By default, build a DMG for local verification on both Apple silicon and Intel.
  ./script/package_dmg.sh 0.1.0

For a release, supply Developer ID and notarization credentials through the environment.
  CODE_SIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
  NOTARYTOOL_PROFILE="mac50g-notary" \
  BUILD_NUMBER=42 \
  ./script/package_dmg.sh 1.0.0

Optional environment variables include MAC50G_VERSION, BUILD_NUMBER, BUNDLE_IDENTIFIER,
ARCHS, CODE_SIGN_IDENTITY and NOTARYTOOL_PROFILE.
EOF
    exit 0
fi

fail() {
    echo "Error: $*" >&2
    exit 1
}

[[ -z "${MAC50G_SATURNCORE_PATH:-}" ]] || fail "Unset MAC50G_SATURNCORE_PATH before packaging Mac50g."
[[ "$VERSION" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || \
    fail "Use one to three numeric version components, such as 1.2.3."
[[ "$BUILD_NUMBER" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || \
    fail "BUILD_NUMBER must have one to three numeric components."
[[ "$BUNDLE_IDENTIFIER" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]] || \
    fail "BUNDLE_IDENTIFIER must be a valid reverse-DNS identifier."
[[ -f "$PLIST_TEMPLATE" ]] || fail "Missing $PLIST_TEMPLATE"
command -v node > /dev/null || fail "Packaging the assistant requires Node.js."
command -v pnpm > /dev/null || fail "Packaging the assistant requires pnpm."

SOURCE_COMMIT="$(git -C "$ROOT_DIR" rev-parse --verify 'HEAD^{commit}')"
SOURCE_ARCHIVE_BASENAME="$APP_NAME-$VERSION-source.tar.gz"
FINAL_SOURCE_ARCHIVE="$DIST_DIR/$SOURCE_ARCHIVE_BASENAME"
FINAL_DMG_PATH="$DIST_DIR/$APP_NAME-$VERSION.dmg"

ensure_source_identity() {
    local current_commit
    local worktree_status
    current_commit="$(git -C "$ROOT_DIR" rev-parse --verify 'HEAD^{commit}')"
    [[ "$current_commit" == "$SOURCE_COMMIT" ]] || \
        fail "HEAD changed during the build. Cannot verify the corresponding source."
    worktree_status="$(git -C "$ROOT_DIR" status --porcelain --untracked-files=all)"
    [[ -z "$worktree_status" ]] || \
        fail "Release builds require a clean working tree to verify the corresponding source."
}

if [[ -n "$NOTARYTOOL_PROFILE" && "$CODE_SIGN_IDENTITY" == "-" ]]; then
    fail "Set CODE_SIGN_IDENTITY to a Developer ID Application certificate for notarization."
fi
if [[ -n "$NOTARYTOOL_PROFILE" && \
      "$CODE_SIGN_IDENTITY" != Developer\ ID\ Application:* ]]; then
    fail "Notarization requires a Developer ID Application certificate."
fi

read -r -a ARCH_LIST <<< "$ARCHS"
[[ "${#ARCH_LIST[@]}" -gt 0 ]] || fail "ARCHS cannot be empty."
for arch in "${ARCH_LIST[@]}"; do
    case "$arch" in
        arm64|x86_64) ;;
        *) fail "Unsupported architecture: $arch" ;;
    esac
done

PACKAGE_TMP="$(mktemp -d "/tmp/${APP_NAME}.package.XXXXXX")"
RELEASE_OUTPUT="$PACKAGE_TMP/release"
SOURCE_ARCHIVE="$RELEASE_OUTPUT/$SOURCE_ARCHIVE_BASENAME"
DMG_PATH="$RELEASE_OUTPUT/$APP_NAME-$VERSION.dmg"
APP_BUNDLE="$PACKAGE_TMP/$APP_NAME.app"
APP_CONTENTS="$APP_BUNDLE/Contents"
APP_EXECUTABLE="$APP_CONTENTS/MacOS/$APP_NAME"
STAGING_DIR="$PACKAGE_TMP/dmg-root"
MOUNT_POINT="$PACKAGE_TMP/mount"
MOUNT_CLEANUP_REQUIRED=false

mount_point_is_active() {
    /sbin/mount | /usr/bin/grep -Fq " on $MOUNT_POINT "
}

cleanup() {
    local keep_temporary_directory=false
    if [[ "$MOUNT_CLEANUP_REQUIRED" == true ]] && mount_point_is_active; then
        if ! hdiutil detach "$MOUNT_POINT" -quiet; then
            echo "Warning: normal detach failed. Forcing detach of $MOUNT_POINT" >&2
            hdiutil detach "$MOUNT_POINT" -force -quiet || true
        fi
        if mount_point_is_active; then
            echo "Error: the DMG is still mounted at $MOUNT_POINT. Keeping the temporary directory for manual detach." >&2
            keep_temporary_directory=true
        fi
    fi
    if [[ "$keep_temporary_directory" == false ]]; then
        rm -rf "$PACKAGE_TMP"
    fi
}
trap cleanup EXIT

mkdir -p "$RELEASE_OUTPUT"
ensure_source_identity
SOURCE_OUTPUT_DIR="$RELEASE_OUTPUT" \
    "$ROOT_DIR/script/package_source.sh" "$VERSION"
SOURCE_ARCHIVE_SHA256="$(shasum -a 256 "$SOURCE_ARCHIVE" | awk '{print $1}')"

mkdir -p "$APP_CONTENTS/MacOS" "$APP_CONTENTS/Resources/Licenses"
mkdir -p "$BUILD_ROOT" "$STAGING_DIR" "$MOUNT_POINT"

echo "Building and packaging the assistant..."
SOURCE_ROOT="$PACKAGE_TMP/$APP_NAME-$VERSION-source"
tar -xzf "$SOURCE_ARCHIVE" -C "$PACKAGE_TMP" "$APP_NAME-$VERSION-source/tools"
BUILD_TOOLS="$(cd "$SOURCE_ROOT/tools" && pwd -P)"
PNPM_STORE="$BUILD_ROOT/pnpm-store"
pnpm --dir "$BUILD_TOOLS" install --frozen-lockfile --store-dir "$PNPM_STORE"
pnpm --dir "$BUILD_TOOLS" build

AI_RUNTIME="$APP_CONTENTS/Resources/AIAgent"
mkdir -p "$AI_RUNTIME/ai-assistant/web"
cp "$BUILD_TOOLS/"{package.json,pnpm-workspace.yaml,pnpm-lock.yaml} "$AI_RUNTIME/"
cp "$BUILD_TOOLS/ai-assistant/web/package.json" "$AI_RUNTIME/ai-assistant/web/"
for package in mac50g-agent mac50g-mcp shared; do
    package_dir="$AI_RUNTIME/packages/$package"
    mkdir -p "$package_dir"
    cp "$BUILD_TOOLS/packages/$package/package.json" "$package_dir/"
    ditto "$BUILD_TOOLS/packages/$package/dist/src" "$package_dir/dist/src"
done
pnpm --dir "$AI_RUNTIME" --filter '@mac50g/agent...' --filter '@mac50g/mcp...' \
    install --prod --frozen-lockfile --store-dir "$PNPM_STORE"
# The SQLite fallback for older Node versions includes browser builds, debug files and archives. Ship only the Node entry point and matching WASM.
SQLJS_DIST="$AI_RUNTIME/packages/mac50g-agent/node_modules/sql.js/dist"
mv "$SQLJS_DIST" "$PACKAGE_TMP/sqljs-dist"
mkdir "$SQLJS_DIST"
cp "$PACKAGE_TMP/sqljs-dist"/sql-wasm.{js,wasm} "$SQLJS_DIST/"
ditto "$BUILD_TOOLS/ai-assistant/web/dist" "$AI_RUNTIME/ai-assistant/web/dist"
bash "$ROOT_DIR/script/install_handbook_runtime.sh" "$BUILD_TOOLS" "$AI_RUNTIME"
ln -s packages/mac50g-agent "$AI_RUNTIME/mac50g-agent"
ln -s packages/mac50g-mcp "$AI_RUNTIME/mac50g-mcp"
ln -s ai-assistant/web "$AI_RUNTIME/mac50g-web"

# Collect notices from the archived dependency tree before signing to avoid picking up other installed versions.
python3 "$ROOT_DIR/script/install_licenses.py" "$BUILD_TOOLS" "$APP_CONTENTS/Resources"

ARCH_BINARIES=()
SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
export SDKROOT
for arch in "${ARCH_LIST[@]}"; do
    triple="${arch}-apple-macosx${MIN_SYSTEM_VERSION}"
    scratch_path="$BUILD_ROOT/$arch"
    build_args=(
        --package-path "$ROOT_DIR"
        --configuration release
        --triple "$triple"
        --scratch-path "$scratch_path"
    )

    echo "Building the $arch release..."
    swift build "${build_args[@]}" --product "$APP_NAME"
    bin_path="$(swift build "${build_args[@]}" --show-bin-path)"
    binary="$bin_path/$APP_NAME"
    [[ -x "$binary" ]] || fail "Missing $arch executable: $binary"
    bash "$ROOT_DIR/script/verify_macos_sdk.sh" "$binary" "$MIN_SYSTEM_VERSION"
    ARCH_BINARIES+=("$binary")
done

if [[ "${#ARCH_BINARIES[@]}" -eq 1 ]]; then
    ditto "${ARCH_BINARIES[0]}" "$APP_EXECUTABLE"
else
    lipo -create "${ARCH_BINARIES[@]}" -output "$APP_EXECUTABLE"
fi
chmod +x "$APP_EXECUTABLE"

bash "$ROOT_DIR/script/install_localizations.sh" "$APP_CONTENTS/Resources"
cp "$PLIST_TEMPLATE" "$APP_CONTENTS/Info.plist"
bash "$ROOT_DIR/script/install_app_icon.sh" "$APP_CONTENTS"
/usr/libexec/PlistBuddy -c \
    "Set :CFBundleShortVersionString $VERSION" "$APP_CONTENTS/Info.plist"
/usr/libexec/PlistBuddy -c \
    "Set :CFBundleVersion $BUILD_NUMBER" "$APP_CONTENTS/Info.plist"
/usr/libexec/PlistBuddy -c \
    "Set :CFBundleIdentifier $BUNDLE_IDENTIFIER" "$APP_CONTENTS/Info.plist"
printf '%s\n' \
    "Mac50g complete corresponding source" \
    "Version: $VERSION" \
    "Build number: $BUILD_NUMBER" \
    "Git commit: $SOURCE_COMMIT" \
    "Source archive: $SOURCE_ARCHIVE_BASENAME" \
    "SHA-256: $SOURCE_ARCHIVE_SHA256" \
    > "$APP_CONTENTS/Resources/Licenses/SOURCE_MANIFEST.txt"
/usr/libexec/PlistBuddy -c \
    "Add :Mac50gSourceCommit string $SOURCE_COMMIT" "$APP_CONTENTS/Info.plist"
plutil -lint "$APP_CONTENTS/Info.plist"
python3 "$ROOT_DIR/script/verify_package.py" "$APP_BUNDLE"

ensure_source_identity

if [[ "$CODE_SIGN_IDENTITY" == "-" ]]; then
    echo "Applying an ad hoc signature for local verification only..."
    codesign --force --sign - --options runtime "$APP_BUNDLE"
else
    echo "Signing the app with the specified identity..."
    codesign --force --timestamp --options runtime \
        --sign "$CODE_SIGN_IDENTITY" "$APP_BUNDLE"
fi

codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE"
ENTITLEMENTS="$(codesign --display --entitlements :- "$APP_BUNDLE" 2>&1 || true)"
[[ "$ENTITLEMENTS" != *"get-task-allow"* ]] || \
    fail "A release app must omit the get-task-allow entitlement."

ACTUAL_ARCHS="$(lipo -archs "$APP_EXECUTABLE")"
for arch in "${ARCH_LIST[@]}"; do
    [[ " $ACTUAL_ARCHS " == *" $arch "* ]] || \
        fail "The final app is missing $arch. Architectures present: $ACTUAL_ARCHS"
done

ditto "$APP_BUNDLE" "$STAGING_DIR/$APP_NAME.app"
ln -s /Applications "$STAGING_DIR/Applications"
rm -f "$DMG_PATH"
hdiutil create -volname "$APP_NAME" -srcfolder "$STAGING_DIR" \
    -format UDZO -imagekey zlib-level=9 -ov "$DMG_PATH"

if [[ "$CODE_SIGN_IDENTITY" != "-" ]]; then
    echo "Signing the disk image..."
    codesign --force --timestamp --sign "$CODE_SIGN_IDENTITY" "$DMG_PATH"
    codesign --verify --strict --verbose=2 "$DMG_PATH"
fi

if [[ -n "$NOTARYTOOL_PROFILE" ]]; then
    echo "Submitting to Apple for notarization..."
    xcrun notarytool submit "$DMG_PATH" \
        --keychain-profile "$NOTARYTOOL_PROFILE" --wait
    xcrun stapler staple "$DMG_PATH"
    xcrun stapler validate "$DMG_PATH"
fi

hdiutil verify "$DMG_PATH"
MOUNT_CLEANUP_REQUIRED=true
hdiutil attach "$DMG_PATH" -readonly -nobrowse -mountpoint "$MOUNT_POINT" -quiet
[[ -d "$MOUNT_POINT/$APP_NAME.app" ]] || fail "Missing app in the DMG."
[[ -L "$MOUNT_POINT/Applications" ]] || fail "Missing Applications link in the DMG."
[[ "$(readlink "$MOUNT_POINT/Applications")" == "/Applications" ]] || \
    fail "Incorrect Applications link target."
bash "$ROOT_DIR/script/install_localizations.sh" "$MOUNT_POINT/$APP_NAME.app/Contents/Resources" --verify
bash "$ROOT_DIR/script/install_app_icon.sh" "$MOUNT_POINT/$APP_NAME.app/Contents" --verify
python3 "$ROOT_DIR/script/verify_package.py" "$MOUNT_POINT/$APP_NAME.app"
LICENSE_DIR="$MOUNT_POINT/$APP_NAME.app/Contents/Resources/Licenses"
[[ -f "$LICENSE_DIR/SOURCE_MANIFEST.txt" ]] || fail "The app is missing its source manifest."
# Bundle the exact licenses and credits for this build. Keep file-level audit records with the source.
for notice in COPYING NOTICE.md Packaging/FontLicenses.txt; do
    cmp -s "$ROOT_DIR/$notice" "$LICENSE_DIR/${notice##*/}" || fail "The bundled $notice is missing or differs from this build."
done
for notice in AI-frontend.txt AI-backend.txt; do
    cmp -s "$APP_CONTENTS/Resources/Licenses/$notice" "$LICENSE_DIR/$notice" || fail "The bundled $notice is missing or differs from this build."
done
/usr/bin/grep -Fqx "Git commit: $SOURCE_COMMIT" \
    "$LICENSE_DIR/SOURCE_MANIFEST.txt" || fail "The bundled source commit does not match."
/usr/bin/grep -Fqx "SHA-256: $SOURCE_ARCHIVE_SHA256" \
    "$LICENSE_DIR/SOURCE_MANIFEST.txt" || fail "The bundled source archive checksum does not match."
codesign --verify --deep --strict --verbose=2 "$MOUNT_POINT/$APP_NAME.app"
MOUNTED_AI="$MOUNT_POINT/$APP_NAME.app/Contents/Resources/AIAgent"
[[ -f "$MOUNTED_AI/mac50g-web/dist/index.html" ]] || fail "The bundled assistant web client is missing."
[[ -f "$MOUNTED_AI/mac50g-mcp/dist/src/index.js" ]] || fail "The bundled MCP server is missing."
bash "$ROOT_DIR/script/install_handbook_runtime.sh" "$BUILD_TOOLS" "$MOUNTED_AI" --verify
node "$MOUNTED_AI/mac50g-agent/dist/src/index.js" --help > /dev/null
(
    cd "$MOUNTED_AI"
    NODE_BIN="$(command -v node)"
    unset MAC50G_SKILLS_DIR MAC50G_PDF_KNOWLEDGE_DB
    PATH='' OLLAMA_HOST=offline.invalid "$NODE_BIN" --input-type=module <<'NODE'
import { searchManual } from './mac50g-agent/dist/src/manual-search.js';
const result = await searchManual('RPN');
if (result.mode !== 'keyword' || !result.results.some(row => row.kind === 'summary')) {
  throw new Error('Offline search of the bundled handbook failed.');
}
NODE
)

if [[ -n "$NOTARYTOOL_PROFILE" ]]; then
    if LC_ALL=C spctl --status 2>&1 | \
       /usr/bin/grep -Fq "assessments enabled"; then
        spctl --assess --type execute --verbose=2 "$MOUNT_POINT/$APP_NAME.app"
        spctl --assess --type open --context context:primary-signature \
            --verbose=2 "$DMG_PATH"
    else
        echo "Warning: Gatekeeper assessments are disabled on this Mac. Skipping the spctl trust check." >&2
    fi
fi

hdiutil detach "$MOUNT_POINT" -quiet
MOUNT_CLEANUP_REQUIRED=false

ensure_source_identity
mkdir -p "$DIST_DIR"
mv "$DMG_PATH" "$FINAL_DMG_PATH"
mv "$SOURCE_ARCHIVE" "$FINAL_SOURCE_ARCHIVE"
mv "$SOURCE_ARCHIVE.sha256" "$FINAL_SOURCE_ARCHIVE.sha256"
DMG_PATH="$FINAL_DMG_PATH"
SOURCE_ARCHIVE="$FINAL_SOURCE_ARCHIVE"

echo
echo "DMG created: $DMG_PATH"
echo "Architectures: $ACTUAL_ARCHS"
shasum -a 256 "$DMG_PATH"
echo "Corresponding source: $SOURCE_ARCHIVE"
cat "$SOURCE_ARCHIVE.sha256"
if [[ -z "$NOTARYTOOL_PROFILE" ]]; then
    echo "This build has not been notarized by Apple. Do not distribute it as a notarized release."
fi
