#!/usr/bin/env bash
set -euo pipefail

# 调试与发布共用同一份主包语言资源，签名后只做比对。
source_dir="$(cd "$(dirname "$0")/../Sources/Mac50gL10n/Resources" && pwd)"
destination="${1:?缺少应用的 Contents/Resources 路径}"
for language in en zh-Hans; do
    folder="$language.lproj"
    if [[ "${2:-}" != "--verify" ]]; then
        mkdir -p "$destination/$folder"
        plutil -lint "$source_dir/$folder/"*.strings
        cp "$source_dir/$folder/"*.strings "$destination/$folder/"
    fi
    for table in "$source_dir/en.lproj/"*.strings; do
        cmp "$source_dir/$folder/${table##*/}" "$destination/$folder/${table##*/}"
    done
done
