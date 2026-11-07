#!/usr/bin/env bash
set -euo pipefail

# 统计本仓库源代码行数。
#
# 用法:
#   script/count_lines.sh [目标路径] [选项]
#
# 选项:
#   --include-docs       统计文档（Markdown/文本）行数
#   --include-reference  统计 emu48 参考源码行数
#   --no-cloc            不使用 cloc，改用内置计数器
#   -h, --help           显示帮助
#
# 默认排除构建产物、版本控制、生成的代码图与第三方/参考/ROM 目录。

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# 默认排除目录（匹配路径最后一段）。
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
  # 打印文件头部连续的注释块（跳过 shebang 与 set 行）。
  awk '
    /^# / && !in_block { in_block = 1 }
    in_block && /^#/ { sub(/^# ?/, ""); print; next }
    in_block { exit }
  ' "${BASH_SOURCE[0]}"
}

# 解析参数。
while [[ $# -gt 0 ]]; do
  case "$1" in
    --include-docs)      INCLUDE_DOCS=1; shift ;;
    --include-reference) INCLUDE_REFERENCE=1; shift ;;
    --no-cloc)           USE_CLOC=0; shift ;;
    -h|--help)           usage; exit 0 ;;
    -*)                  echo "未知选项: $1" >&2; usage >&2; exit 2 ;;
    *)                   TARGET="$1"; shift ;;
  esac
done

# 根据选项调整排除目录。
final_excludes=()
for d in "${EXCLUDE_DIRS[@]}"; do
  case "$d" in
    docs|doc)        [[ "$INCLUDE_DOCS" -eq 1 ]] && continue ;;
    reference|emu48) [[ "$INCLUDE_REFERENCE" -eq 1 ]] && continue ;;
  esac
  final_excludes+=("$d")
done

# ---------------------------------------------------------------------------
# 方式一：cloc（若可用且未禁用）
# ---------------------------------------------------------------------------
if [[ "$USE_CLOC" -eq 1 ]] && command -v cloc >/dev/null 2>&1; then
  cloc_args=(--quiet --exclude-dir="$(IFS=,; echo "${final_excludes[*]}")")
  [[ "$INCLUDE_DOCS" -eq 1 ]] || cloc_args+=(--exclude-ext=md,txt,rst)
  cloc "${cloc_args[@]}" "$TARGET"
  exit 0
fi

# ---------------------------------------------------------------------------
# 方式二：内置计数器（无外部依赖，兼容 macOS 自带的 bash 3.2）
# ---------------------------------------------------------------------------
if [[ "$USE_CLOC" -eq 1 ]]; then
  echo "提示: 未找到 cloc，回退到内置计数器（仅统计文件数/空行/非空行）。" >&2
fi

# 扩展名 -> 语言名（不使用关联数组以兼容 bash 3.2）。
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

# 构建 find 的 -prune 排除表达式。
find_expr=()
for d in "${final_excludes[@]}"; do
  find_expr+=( -name "$d" -prune -o )
done

# 逐文件输出 "语言<TAB>空行<TAB>代码行"，交由 sort + awk 汇总。
{
  find "$TARGET" \( "${find_expr[@]}" -type f \) -print0 2>/dev/null \
    | while IFS= read -r -d '' file; do
        ext="${file##*.}"
        [[ "$ext" == "$file" ]] && continue   # 无扩展名，跳过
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
