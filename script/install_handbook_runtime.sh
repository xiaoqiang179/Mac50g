#!/usr/bin/env bash
set -euo pipefail

tools="${1:?expected the tools directory for this build}"
runtime="${2:?expected the AIAgent directory inside the app}"
source_dir="$tools/ai-assistant/knowledge-base"
target="$runtime/ai-assistant/knowledge-base"
modules="$tools/packages/mac50g-agent/node_modules"

if [[ "${3:-}" != "--verify" ]]; then
    # Compile the query dependencies from the source archive. The runtime has no TypeScript and Node may lack type stripping.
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
    # Check before signing and after mounting. Ship only the summary database and query code, excluding originals, media and virtual environments.
    PATH='' "$node_bin" --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
const files = readdirSync('.', { withFileTypes: true });
assert.ok(files.every(file => file.isFile()), 'The handbook runtime may contain only regular files.');
assert.deepEqual(files.map(file => file.name).sort(),
  ['handbook-search.js', 'hp50g.sqlite', 'original-query.mjs', 'query-embedding.py'],
  'The handbook runtime does not match the distribution manifest.');
const runtime = await import('./original-query.mjs');
assert.equal(typeof runtime.readOriginalImage, 'function');
// Older Node releases can run the assistant. Disable original-text search without native SQLite and never present summaries as originals.
await assert.rejects(runtime.queryOriginal({
  dbPath: './hp50g.sqlite', mediaDir: '.', model: runtime.embeddingModel, query: 'RPN', mode: 'text',
}), error => ['runtime_unavailable', 'db_incompatible'].includes(error.code));
NODE
)
