#!/usr/bin/env bash
set -euo pipefail

APP_NAME="Mac50g"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="${SOURCE_OUTPUT_DIR:-$ROOT_DIR/dist}"
VERSION="${1:-${MAC50G_VERSION:-0.1.0}}"

if [[ "$VERSION" == "-h" || "$VERSION" == "--help" ]]; then
    cat <<'EOF'
Usage: ./script/package_source.sh [version]

Create a reproducible source archive and SHA-256 checksum from HEAD in a clean working tree.
  ./script/package_source.sh 1.0.0

The archive includes only tracked files. It excludes user documents, ROMs, skins, saved states, build products and other local inputs.
EOF
    exit 0
fi

fail() {
    echo "Error: $*" >&2
    exit 1
}

[[ "$VERSION" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || \
    fail "Use one to three numeric version components, such as 1.2.3."
git -C "$ROOT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1 || \
    fail "The project directory is outside a Git working tree."

WORKTREE_STATUS="$(git -C "$ROOT_DIR" status --porcelain --untracked-files=all)"
[[ -z "$WORKTREE_STATUS" ]] || \
    fail "Source packaging requires a clean working tree. Commit or set aside local changes first."

SOURCE_COMMIT="$(git -C "$ROOT_DIR" rev-parse --verify 'HEAD^{commit}')"
ARCHIVE_BASENAME="$APP_NAME-$VERSION-source.tar.gz"
ARCHIVE_PATH="$DIST_DIR/$ARCHIVE_BASENAME"
CHECKSUM_PATH="$ARCHIVE_PATH.sha256"
ARCHIVE_PREFIX="$APP_NAME-$VERSION-source/"
PACKAGE_TMP="$(mktemp -d "/tmp/${APP_NAME}.source.XXXXXX")"

cleanup() {
    rm -rf "$PACKAGE_TMP"
}
trap cleanup EXIT

mkdir -p "$DIST_DIR"
git -C "$ROOT_DIR" archive \
    --format=tar \
    --prefix="$ARCHIVE_PREFIX" \
    "$SOURCE_COMMIT" > "$PACKAGE_TMP/source.tar"
python3 "$ROOT_DIR/script/verify_package.py" "$PACKAGE_TMP/source.tar"
gzip -n -9 -c "$PACKAGE_TMP/source.tar" > "$PACKAGE_TMP/$ARCHIVE_BASENAME"
tar -tzf "$PACKAGE_TMP/$ARCHIVE_BASENAME" > "$PACKAGE_TMP/contents.txt"

REQUIRED_PATHS=(
    "COPYING"
    "NOTICE.md"
    "Package.swift"
    "Packaging/Info.plist"
    "Packaging/FontLicenses.txt"
    "script/install_licenses.py"
    "Packaging/AppIcon.icon/icon.json"
    "Packaging/AppIcon.icon/Assets/Calculator.png"
    "Packaging/AppIcon.icon/Assets/Window.svg"
    "Packaging/AppIcon-legacy.png"
    "reference/satrun/asmtut.pdf"
    "reference/satrun/newopcodes.txt"
    "reference/satrun/saturn.pdf"
    "script/install_app_icon.sh"
    "script/install_handbook_runtime.sh"
    "script/package_dmg.sh"
    "script/package_source.sh"
    "script/verify_package.py"
    "tools/ai-assistant/knowledge-base/hp50g.sqlite"
    "tools/ai-assistant/knowledge-base/original-query.mjs"
    "tools/ai-assistant/knowledge-base/handbook-search.ts"
    "tools/ai-assistant/knowledge-base/query-embedding.py"
    "Sources/Emu48LegacyCore/include/Emu48LegacyCore.h"
)
for required_path in "${REQUIRED_PATHS[@]}"; do
    /usr/bin/grep -Fxq "$ARCHIVE_PREFIX$required_path" \
        "$PACKAGE_TMP/contents.txt" || \
        fail "Required path missing from source archive: $required_path"
done

if /usr/bin/grep -Eq \
    '(^|/)(\.git/|dist/|\.build/|emu48/|skins/|reference/[^/]+\.pdf$|tools/ai-assistant/knowledge-base/local/)' \
    "$PACKAGE_TMP/contents.txt"; then
    fail "Source archive contains prohibited local files or build products."
fi

mv "$PACKAGE_TMP/$ARCHIVE_BASENAME" "$ARCHIVE_PATH"
(
    cd "$DIST_DIR"
    shasum -a 256 "$ARCHIVE_BASENAME" > "$ARCHIVE_BASENAME.sha256"
)

echo "Source archive created: $ARCHIVE_PATH"
echo "Source commit: $SOURCE_COMMIT"
echo "Checksum file: $CHECKSUM_PATH"
cat "$CHECKSUM_PATH"
