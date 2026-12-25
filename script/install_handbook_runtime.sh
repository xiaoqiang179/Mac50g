#!/usr/bin/env bash
set -euo pipefail

tools="${1:?缺少构建用 tools 目录}"
runtime="${2:?缺少应用内 AIAgent 目录}"
source_dir="$tools/ai-assistant/knowledge-base"
target="$runtime/ai-assistant/knowledge-base"
modules="$tools/packages/mac50g-agent/node_modules"

if [[ "${3:-}" != "--verify" ]]; then
    # 从源码归档中编译查询入口的依赖。运行时没有 TypeScript，也不能假设 Node 会剥离类型。
    mkdir -p "$target"
    node "$modules/typescript/bin/tsc" --allowJs --rewriteRelativeImportExtensions \
        --module NodeNext --target es2022 --strict --skipLibCheck --typeRoots "$modules/@types" \
        --rootDir "$source_dir" --outDir "$target" "$source_dir/original-query.mjs"
    cp "$source_dir"/{hp50g.sqlite,query-embedding.py} "$target/"
fi

cmp "$source_dir/hp50g.sqlite" "$target/hp50g.sqlite"
cmp "$source_dir/query-embedding.py" "$target/query-embedding.py"
node_bin="$(command -v node)"
(
    cd "$target"
    # 同时核对签名前和装载后的目录。只带分发版摘要库与查询代码，禁止原文库、媒体和虚拟环境混入。
    PATH='' "$node_bin" --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
const files = readdirSync('.', { withFileTypes: true });
assert.ok(files.every(file => file.isFile()), '手册运行目录只允许普通文件');
assert.deepEqual(files.map(file => file.name).sort(),
  ['handbook-search.js', 'hp50g.sqlite', 'original-query.mjs', 'query-embedding.py'],
  '手册运行目录与分发清单不一致');
const runtime = await import('./original-query.mjs');
assert.equal(typeof runtime.readOriginalImage, 'function');
// 老版 Node 可以启动助手，缺少原生 SQLite 时明确停用原文检索，不能把随包摘要误读为原文。
await assert.rejects(runtime.queryOriginal({
  dbPath: './hp50g.sqlite', mediaDir: '.', model: runtime.embeddingModel, query: 'RPN', mode: 'text',
}), error => ['runtime_unavailable', 'db_incompatible'].includes(error.code));
NODE
)
