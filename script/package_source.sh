#!/usr/bin/env bash
set -euo pipefail

APP_NAME="Mac50g"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="${SOURCE_OUTPUT_DIR:-$ROOT_DIR/dist}"
VERSION="${1:-${MAC50G_VERSION:-0.1.0}}"

if [[ "$VERSION" == "-h" || "$VERSION" == "--help" ]]; then
    cat <<'EOF'
用法：./script/package_source.sh [版本号]

从干净工作区的当前 HEAD 生成确定性完整源码归档和 SHA-256 校验文件：
  ./script/package_source.sh 1.0.0

归档只包含 Git 跟踪内容，不包含用户文档、ROM、皮肤、存档、构建产物或其他本地输入。
EOF
    exit 0
fi

fail() {
    echo "错误：$*" >&2
    exit 1
}

[[ "$VERSION" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || \
    fail "版本号必须由一到三段数字组成，例如 1.2.3"
git -C "$ROOT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1 || \
    fail "项目目录不是 Git 工作区"

WORKTREE_STATUS="$(git -C "$ROOT_DIR" status --porcelain --untracked-files=all)"
[[ -z "$WORKTREE_STATUS" ]] || \
    fail "源码归档只能从干净工作区生成；请先提交或移走未提交内容"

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
        fail "源码归档缺少必需路径：$required_path"
done

if /usr/bin/grep -Eq \
    '(^|/)(\.git/|dist/|\.build/|emu48/|skins/|reference/[^/]+\.pdf$|tools/ai-assistant/knowledge-base/local/)' \
    "$PACKAGE_TMP/contents.txt"; then
    fail "源码归档包含禁止的本地或构建内容"
fi

mv "$PACKAGE_TMP/$ARCHIVE_BASENAME" "$ARCHIVE_PATH"
(
    cd "$DIST_DIR"
    shasum -a 256 "$ARCHIVE_BASENAME" > "$ARCHIVE_BASENAME.sha256"
)

echo "源码归档已生成：$ARCHIVE_PATH"
echo "源码提交：$SOURCE_COMMIT"
echo "校验文件：$CHECKSUM_PATH"
cat "$CHECKSUM_PATH"
