import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { defaultDb, search } from '../ai-assistant/knowledge-base/query.mjs';

const { positionals, values } = parseArgs({
  allowPositionals: true, options: { db: { type: 'string', default: defaultDb } },
});
const file = positionals[0] ?? new URL('./manual-retrieval.jsonl', import.meta.url);
const cases = readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
const digest = createHash('sha256').update(readFileSync(values.db)).digest('hex');
const db = new DatabaseSync(values.db, { readOnly: true });
const seen = new Set();

try {
  for (const { id, query } of cases) {
    if (!query?.trim() || !id || seen.has(query)) throw new Error('Missing question or duplicate query prevents timing the first encoding');
    seen.add(query);
    const row = { id, query, digest, ms: {}, ranks: {} };
    // Keep this order. Hybrid search pays the encoding cost and the last two queries reuse the cached vector.
    for (const mode of ['text', 'hybrid', 'vector', 'repeat']) {
      const start = performance.now();
      const result = await search(db, query, mode === 'repeat' ? 'hybrid' : mode, 10);
      row.ms[mode] = Math.round((performance.now() - start) * 10) / 10;
      if (result.fallback) throw new Error(id + ' vector search failed. Stopping evaluation: ' + result.fallback);
      const ids = result.results.map(r => r.id);
      if (mode === 'repeat') {
        if (ids.join() !== row.ranks.hybrid.join()) throw new Error(id + ' returned different results on repeated hybrid searches');
      } else {
        row.ranks[mode] = ids;
      }
      if (mode === 'hybrid') row.images = result.imageResults.map(image => image.imageId);
    }
    // Save query metadata, rankings and timings. The scorer reads reference answers separately.
    console.log(JSON.stringify(row));
  }
} finally {
  db.close();
}
