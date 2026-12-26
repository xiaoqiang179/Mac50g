#!/usr/bin/env bash
set -euo pipefail

# Debug and release use the same bundle translations. Only compare files after signing.
source_dir="$(cd "$(dirname "$0")/../Sources/Mac50gL10n/Resources" && pwd)"
destination="${1:?expected the app bundle Contents/Resources path}"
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
