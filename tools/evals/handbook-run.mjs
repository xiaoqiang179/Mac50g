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
    if (!query?.trim() || !id || seen.has(query)) throw new Error('题目缺失或查询重复，无法测量首次编码');
    seen.add(query);
    const row = { id, query, digest, ms: {}, ranks: {} };
    // 固定顺序。混合模式支付首次编码成本，后两次命中进程内的查询向量缓存。
    for (const mode of ['text', 'hybrid', 'vector', 'repeat']) {
      const start = performance.now();
      const result = await search(db, query, mode === 'repeat' ? 'hybrid' : mode, 10);
      row.ms[mode] = Math.round((performance.now() - start) * 10) / 10;
      if (result.fallback) throw new Error(id + ' 向量查询失败，停止计分。' + result.fallback);
      const ids = result.results.map(r => r.id);
      if (mode === 'repeat') {
        if (ids.join() !== row.ranks.hybrid.join()) throw new Error(id + ' 两次混合结果不一致');
      } else {
        row.ranks[mode] = ids;
      }
      if (mode === 'hybrid') row.images = result.imageResults.map(image => image.imageId);
    }
    // 每题只存编号、名次与耗时，标准答案由计分器另行读取。
    console.log(JSON.stringify(row));
  }
} finally {
  db.close();
}
