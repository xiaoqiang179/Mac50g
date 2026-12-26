#!/usr/bin/env bash
set -euo pipefail

# Count lines of source code in the repository.
#
# Usage:
#   script/count_lines.sh [path] [options]
#
# Options:
#   --include-docs       Include documentation (Markdown and text)
#   --include-reference  Include emu48 and reference sources
#   --no-cloc            Use the built-in counter even when cloc is installed
#   -h, --help           Show this help
#
# By default, skip builds, version control, generated graphs, dependencies, references, and ROMs.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Match exclusions by directory basename.
EXCLUDE_DIRS=(
  .git .build .swiftpm .codegraph .codex .vscode
  node_modules .pnpm-store
  dist DerivedData Packaging
  docs doc
  reference skins sd emu48
)

INCLUDE_DOCS=0
INCLUDE_REFERENCE=0
USE_CLOC=1
TARGET="$ROOT_DIR"

usage() {
  # Read the first comment block after the shebang and shell options.
  awk '
    /^# / && !in_block { in_block = 1 }
    in_block && /^#/ { sub(/^# ?/, ""); print; next }
    in_block { exit }
  ' "${BASH_SOURCE[0]}"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --include-docs)      INCLUDE_DOCS=1; shift ;;
    --include-reference) INCLUDE_REFERENCE=1; shift ;;
    --no-cloc)           USE_CLOC=0; shift ;;
    -h|--help)           usage; exit 0 ;;
    -*)                  echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
    *)                   TARGET="$1"; shift ;;
  esac
done

# An explicit include takes precedence over a default exclusion.
final_excludes=()
for d in "${EXCLUDE_DIRS[@]}"; do
  case "$d" in
    docs|doc)        [[ "$INCLUDE_DOCS" -eq 1 ]] && continue ;;
    reference|emu48) [[ "$INCLUDE_REFERENCE" -eq 1 ]] && continue ;;
  esac
  final_excludes+=("$d")
done

# ---------------------------------------------------------------------------
# Use cloc when available and enabled.
# ---------------------------------------------------------------------------
if [[ "$USE_CLOC" -eq 1 ]] && command -v cloc >/dev/null 2>&1; then
  cloc_args=(--quiet --exclude-dir="$(IFS=,; echo "${final_excludes[*]}")")
  [[ "$INCLUDE_DOCS" -eq 1 ]] || cloc_args+=(--exclude-ext=md,txt,rst)
  cloc "${cloc_args[@]}" "$TARGET"
  exit 0
fi

# ---------------------------------------------------------------------------
# The built-in counter works with the Bash 3.2 shipped on macOS.
# ---------------------------------------------------------------------------
if [[ "$USE_CLOC" -eq 1 ]]; then
  echo "cloc was not found. Counting files, blank lines, and nonblank lines only." >&2
fi

# Avoid associative arrays for Bash 3.2 compatibility.
lang_for_ext() {
  case "$1" in
    swift)                 echo "Swift" ;;
    c)                     echo "C" ;;
    h)                     echo "C/C++ Header" ;;
    cpp|cc|cxx)            echo "C++" ;;
    hpp|hh|hxx)            echo "C++ Header" ;;
    m)                     echo "Objective-C" ;;
    mm)                    echo "Objective-C++" ;;
    sh|bash)               echo "Shell" ;;
    py)                    echo "Python" ;;
    js|mjs|cjs)            echo "JavaScript" ;;
    ts|tsx)                echo "TypeScript" ;;
    json)                  echo "JSON" ;;
    yml|yaml)              echo "YAML" ;;
    md)                    echo "Markdown" ;;
    txt)                   echo "Text" ;;
    rst)                   echo "reStructuredText" ;;
    *)                     echo "" ;;
  esac
}

# Prune excluded trees before descending into them.
find_expr=()
for d in "${final_excludes[@]}"; do
  find_expr+=( -name "$d" -prune -o )
done

# Emit language, blank lines, and code lines as tab-separated fields for sort and awk.
{
  find "$TARGET" \( "${find_expr[@]}" -type f \) -print0 2>/dev/null \
    | while IFS= read -r -d '' file; do
        ext="${file##*.}"
        [[ "$ext" == "$file" ]] && continue   # No extension to classify.
        [[ "$INCLUDE_DOCS" -eq 0 ]] && case "$ext" in md|txt|rst) continue ;; esac
        lang="$(lang_for_ext "$ext")"
        [[ -n "$lang" ]] || continue

        lines=$(wc -l < "$file" | tr -d ' ')
        blanks=$(grep -c -E '^[[:space:]]*$' "$file" || true)
        code=$((lines - blanks))
        printf '%s\t%s\t%s\n' "$lang" "$blanks" "$code"
      done
} | sort -t $'\t' -k1,1 | awk -F '\t' '
  BEGIN {
    printf "%-20s %8s %8s %8s\n", "Language", "Files", "Blank", "NonBlank"
    printf "%-20s %8s %8s %8s\n", "--------------------", "--------", "--------", "--------"
  }
  {
    if ($1 != lang && NR > 1) flush()
    files++; blanks += $2; code += $3; lang = $1
  }
  END {
    flush()
    printf "%-20s %8s %8s %8s\n", "--------------------", "--------", "--------", "--------"
    printf "%-20s %8d %8d %8d\n", "Total", tf, tb, tc
  }
  function flush() {
    if (lang != "") {
      printf "%-20s %8d %8d %8d\n", lang, files, blanks, code
      tf += files; tb += blanks; tc += code
    }
    files = 0; blanks = 0; code = 0
  }
'
