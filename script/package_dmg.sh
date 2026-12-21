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
用法：./script/package_dmg.sh [版本号]

默认生成同时支持 Apple Silicon 和 Intel 的本地验证 DMG：
  ./script/package_dmg.sh 0.1.0

正式发布时通过环境变量提供 Developer ID 与公证凭据：
  CODE_SIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
  NOTARYTOOL_PROFILE="mac50g-notary" \
  BUILD_NUMBER=42 \
  ./script/package_dmg.sh 1.0.0

可选环境变量：MAC50G_VERSION、BUILD_NUMBER、BUNDLE_IDENTIFIER、
ARCHS、CODE_SIGN_IDENTITY、NOTARYTOOL_PROFILE。
EOF
    exit 0
fi

fail() {
    echo "错误：$*" >&2
    exit 1
}

[[ "$VERSION" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || \
    fail "版本号必须由一到三段数字组成，例如 1.2.3"
[[ "$BUILD_NUMBER" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]] || \
    fail "BUILD_NUMBER 必须由一到三段数字组成"
[[ "$BUNDLE_IDENTIFIER" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]] || \
    fail "BUNDLE_IDENTIFIER 不是有效的反向域名标识符"
[[ -f "$PLIST_TEMPLATE" ]] || fail "缺少 $PLIST_TEMPLATE"
command -v node > /dev/null || fail "打包 AI 助手需要 Node.js"
command -v pnpm > /dev/null || fail "打包 AI 助手需要 pnpm"

SOURCE_COMMIT="$(git -C "$ROOT_DIR" rev-parse --verify 'HEAD^{commit}')"
SOURCE_ARCHIVE_BASENAME="$APP_NAME-$VERSION-source.tar.gz"
FINAL_SOURCE_ARCHIVE="$DIST_DIR/$SOURCE_ARCHIVE_BASENAME"
FINAL_DMG_PATH="$DIST_DIR/$APP_NAME-$VERSION.dmg"

ensure_source_identity() {
    local current_commit
    local worktree_status
    current_commit="$(git -C "$ROOT_DIR" rev-parse --verify 'HEAD^{commit}')"
    [[ "$current_commit" == "$SOURCE_COMMIT" ]] || \
        fail "构建期间 HEAD 已变化，无法绑定对应源码"
    worktree_status="$(git -C "$ROOT_DIR" status --porcelain --untracked-files=all)"
    [[ -z "$worktree_status" ]] || \
        fail "发布构建要求干净工作区，无法绑定对应源码"
}

if [[ -n "$NOTARYTOOL_PROFILE" && "$CODE_SIGN_IDENTITY" == "-" ]]; then
    fail "公证要求通过 CODE_SIGN_IDENTITY 提供 Developer ID Application 证书"
fi
if [[ -n "$NOTARYTOOL_PROFILE" && \
      "$CODE_SIGN_IDENTITY" != Developer\ ID\ Application:* ]]; then
    fail "公证必须使用 Developer ID Application 证书"
fi

read -r -a ARCH_LIST <<< "$ARCHS"
[[ "${#ARCH_LIST[@]}" -gt 0 ]] || fail "ARCHS 不能为空"
for arch in "${ARCH_LIST[@]}"; do
    case "$arch" in
        arm64|x86_64) ;;
        *) fail "不支持的架构：$arch" ;;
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
            echo "警告：正常卸载失败，正在强制卸载 $MOUNT_POINT" >&2
            hdiutil detach "$MOUNT_POINT" -force -quiet || true
        fi
        if mount_point_is_active; then
            echo "错误：DMG 仍挂载于 $MOUNT_POINT，临时目录将保留以便手动卸载" >&2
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

echo "构建并打包 AI 助手..."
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
# 旧版 Node 的 SQLite 兼容包还含浏览器、调试版和压缩包。安装副本只保留 Node 入口及对应的 WASM。
SQLJS_DIST="$AI_RUNTIME/packages/mac50g-agent/node_modules/sql.js/dist"
mv "$SQLJS_DIST" "$PACKAGE_TMP/sqljs-dist"
mkdir "$SQLJS_DIST"
cp "$PACKAGE_TMP/sqljs-dist"/sql-wasm.{js,wasm} "$SQLJS_DIST/"
ditto "$BUILD_TOOLS/ai-assistant/web/dist" "$AI_RUNTIME/ai-assistant/web/dist"
mkdir -p "$AI_RUNTIME/ai-assistant/knowledge-base"
cp "$BUILD_TOOLS/ai-assistant/knowledge-base/hp50g.sqlite" "$AI_RUNTIME/ai-assistant/knowledge-base/"
ln -s packages/mac50g-agent "$AI_RUNTIME/mac50g-agent"
ln -s packages/mac50g-mcp "$AI_RUNTIME/mac50g-mcp"
ln -s ai-assistant/web "$AI_RUNTIME/mac50g-web"

WEB_LICENSES="$APP_CONTENTS/Resources/Licenses/AI-frontend"
pnpm --dir "$BUILD_TOOLS" --filter @mac50g/web list --prod --depth Infinity --parseable \
    > "$PACKAGE_TMP/ai-web-dependencies.txt"
while IFS= read -r dependency; do
    case "$dependency" in
        "$BUILD_TOOLS/node_modules/.pnpm/"*) ;;
        *) continue ;;
    esac
    dependency_path="${dependency#"$BUILD_TOOLS/node_modules/.pnpm/"}"
    for notice in "$dependency"/{LICENSE,LICENCE,COPYING,NOTICE}*; do
        [[ -f "$notice" ]] || continue
        mkdir -p "$WEB_LICENSES/$dependency_path"
        cp "$notice" "$WEB_LICENSES/$dependency_path/"
    done
done < "$PACKAGE_TMP/ai-web-dependencies.txt"
[[ -d "$WEB_LICENSES" ]] || fail "未找到 AI 前端生产依赖的许可文件"
mkdir -p "$WEB_LICENSES/tailwindcss"
cp "$BUILD_TOOLS/ai-assistant/web/node_modules/tailwindcss/LICENSE" "$WEB_LICENSES/tailwindcss/"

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

    echo "构建 $arch Release..."
    swift build "${build_args[@]}" --product "$APP_NAME"
    bin_path="$(swift build "${build_args[@]}" --show-bin-path)"
    binary="$bin_path/$APP_NAME"
    [[ -x "$binary" ]] || fail "没有找到 $arch 可执行文件：$binary"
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
ditto "$ROOT_DIR/COPYING" "$APP_CONTENTS/Resources/Licenses/COPYING"
ditto "$ROOT_DIR/NOTICE.md" "$APP_CONTENTS/Resources/Licenses/NOTICE.md"
ditto "$ROOT_DIR/docs/THIRD_PARTY_SOURCE_MATRIX.md" \
    "$APP_CONTENTS/Resources/Licenses/THIRD_PARTY_SOURCE_MATRIX.md"
ditto "$ROOT_DIR/docs/HP50G_KEY_MATRIX_PROVENANCE.md" \
    "$APP_CONTENTS/Resources/Licenses/HP50G_KEY_MATRIX_PROVENANCE.md"
printf '%s\n' \
    "Mac50g 完整对应源码身份" \
    "版本：$VERSION" \
    "构建号：$BUILD_NUMBER" \
    "Git 提交：$SOURCE_COMMIT" \
    "源码归档：$SOURCE_ARCHIVE_BASENAME" \
    "SHA-256：$SOURCE_ARCHIVE_SHA256" \
    > "$APP_CONTENTS/Resources/Licenses/SOURCE_MANIFEST.txt"
/usr/libexec/PlistBuddy -c \
    "Add :Mac50gSourceCommit string $SOURCE_COMMIT" "$APP_CONTENTS/Info.plist"
plutil -lint "$APP_CONTENTS/Info.plist"
python3 "$ROOT_DIR/script/verify_package.py" "$APP_BUNDLE"

ensure_source_identity

if [[ "$CODE_SIGN_IDENTITY" == "-" ]]; then
    echo "使用 ad-hoc 签名（仅供本地验证）..."
    codesign --force --sign - --options runtime "$APP_BUNDLE"
else
    echo "使用指定身份签名应用..."
    codesign --force --timestamp --options runtime \
        --sign "$CODE_SIGN_IDENTITY" "$APP_BUNDLE"
fi

codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE"
ENTITLEMENTS="$(codesign --display --entitlements :- "$APP_BUNDLE" 2>&1 || true)"
[[ "$ENTITLEMENTS" != *"get-task-allow"* ]] || \
    fail "发布应用不能包含 get-task-allow entitlement"

ACTUAL_ARCHS="$(lipo -archs "$APP_EXECUTABLE")"
for arch in "${ARCH_LIST[@]}"; do
    [[ " $ACTUAL_ARCHS " == *" $arch "* ]] || \
        fail "最终应用缺少 $arch，实际架构：$ACTUAL_ARCHS"
done

ditto "$APP_BUNDLE" "$STAGING_DIR/$APP_NAME.app"
ln -s /Applications "$STAGING_DIR/Applications"
rm -f "$DMG_PATH"
hdiutil create -volname "$APP_NAME" -srcfolder "$STAGING_DIR" \
    -format UDZO -imagekey zlib-level=9 -ov "$DMG_PATH"

if [[ "$CODE_SIGN_IDENTITY" != "-" ]]; then
    echo "签名磁盘映像..."
    codesign --force --timestamp --sign "$CODE_SIGN_IDENTITY" "$DMG_PATH"
    codesign --verify --strict --verbose=2 "$DMG_PATH"
fi

if [[ -n "$NOTARYTOOL_PROFILE" ]]; then
    echo "提交 Apple 公证服务..."
    xcrun notarytool submit "$DMG_PATH" \
        --keychain-profile "$NOTARYTOOL_PROFILE" --wait
    xcrun stapler staple "$DMG_PATH"
    xcrun stapler validate "$DMG_PATH"
fi

hdiutil verify "$DMG_PATH"
MOUNT_CLEANUP_REQUIRED=true
hdiutil attach "$DMG_PATH" -readonly -nobrowse -mountpoint "$MOUNT_POINT" -quiet
[[ -d "$MOUNT_POINT/$APP_NAME.app" ]] || fail "DMG 中缺少应用"
[[ -L "$MOUNT_POINT/Applications" ]] || fail "DMG 中缺少 Applications 链接"
[[ "$(readlink "$MOUNT_POINT/Applications")" == "/Applications" ]] || \
    fail "Applications 链接目标错误"
bash "$ROOT_DIR/script/install_localizations.sh" "$MOUNT_POINT/$APP_NAME.app/Contents/Resources" --verify
bash "$ROOT_DIR/script/install_app_icon.sh" "$MOUNT_POINT/$APP_NAME.app/Contents" --verify
python3 "$ROOT_DIR/script/verify_package.py" "$MOUNT_POINT/$APP_NAME.app"
LICENSE_DIR="$MOUNT_POINT/$APP_NAME.app/Contents/Resources/Licenses"
[[ -f "$LICENSE_DIR/SOURCE_MANIFEST.txt" ]] || fail "应用缺少源码身份清单"
[[ -f "$LICENSE_DIR/THIRD_PARTY_SOURCE_MATRIX.md" ]] || \
    fail "应用缺少第三方来源矩阵"
[[ -f "$LICENSE_DIR/HP50G_KEY_MATRIX_PROVENANCE.md" ]] || \
    fail "应用缺少 HP50g 键位来源记录"
/usr/bin/grep -Fqx "Git 提交：$SOURCE_COMMIT" \
    "$LICENSE_DIR/SOURCE_MANIFEST.txt" || fail "应用源码提交身份错误"
/usr/bin/grep -Fqx "SHA-256：$SOURCE_ARCHIVE_SHA256" \
    "$LICENSE_DIR/SOURCE_MANIFEST.txt" || fail "应用源码归档校验值错误"
codesign --verify --deep --strict --verbose=2 "$MOUNT_POINT/$APP_NAME.app"
MOUNTED_AI="$MOUNT_POINT/$APP_NAME.app/Contents/Resources/AIAgent"
[[ -f "$MOUNTED_AI/mac50g-web/dist/index.html" ]] || fail "应用缺少 AI 助手网页"
[[ -f "$MOUNTED_AI/mac50g-mcp/dist/src/index.js" ]] || fail "应用缺少 MCP 服务"
cmp -s "$BUILD_TOOLS/ai-assistant/knowledge-base/hp50g.sqlite" \
    "$MOUNTED_AI/ai-assistant/knowledge-base/hp50g.sqlite" || fail "应用缺少同版本的 HP 50g 手册知识库"
node "$MOUNTED_AI/mac50g-agent/dist/src/index.js" --help > /dev/null
(
    cd "$MOUNTED_AI"
    NODE_BIN="$(command -v node)"
    unset MAC50G_SKILLS_DIR MAC50G_PDF_KNOWLEDGE_DB
    PATH='' OLLAMA_HOST=offline.invalid "$NODE_BIN" --input-type=module <<'NODE'
import { searchManual } from './mac50g-agent/dist/src/manual-search.js';
const result = await searchManual('RPN');
if (result.mode !== 'keyword' || !result.results.some(row => row.kind === 'summary')) {
  throw new Error('应用内置手册离线查询失败');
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
        echo "警告：本机 Gatekeeper assessment 已关闭，跳过 spctl 信任验收。" >&2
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
echo "DMG 已生成：$DMG_PATH"
echo "架构：$ACTUAL_ARCHS"
shasum -a 256 "$DMG_PATH"
echo "对应源码：$SOURCE_ARCHIVE"
cat "$SOURCE_ARCHIVE.sha256"
if [[ -z "$NOTARYTOOL_PROFILE" ]]; then
    echo "提示：当前制品未经过 Apple 公证，不能作为已公证的公开发行版。"
fi
