// 原文库迁移回归。只把原题和本机编码传给检索入口，题号、旧排名和证据仅供离线核对。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { decode } from '../ai-assistant/knowledge-base/handbook-search.ts';
import { embeddingModel, queryOriginal, readOriginalImage } from '../ai-assistant/knowledge-base/original-query.mjs';
import { completeRank, scoreHandbooks } from './handbook-score.mjs';

const languages = ['zh', 'en'];
const stride = 2048 * Float32Array.BYTES_PER_ELEMENT;

export function compareQuestion(row, result) {
  const { id, blocks, images, vector } = row;
  assert.ok(result.mode === 'vector' && result.fallback === null, id + ' 未使用严格向量检索');
  const ids = result.results.map(b => b.id);
  const expected = vector.ids.slice(0, 5);
  const evidence = completeRank(ids, blocks);
  const figures = new Set();
  let attached = null;
  for (const b of result.results) {
    // 原版区域可能含有同一图像的内容，不能据此认为已经检索到独立插图。
    for (const image of b.images) if (image.kind === 'figure') figures.add(image.imageId);
    if (images && !attached && completeRank([...figures], images)) attached = b.rank;
  }
  const top5 = rank => rank && rank <= 5 ? rank : null;
  const changed = !isDeepStrictEqual(ids, expected) || evidence !== top5(vector.evidence) ||
    attached !== top5(vector.attached);
  return { id, ids, evidence, figures: [...figures], attached, changed,
    ...(changed && { expected, expectedEvidence: top5(vector.evidence), expectedAttached: top5(vector.attached) }) };
}

function auditBlocks(db, mediaDir) {
  const source = db.prepare('SELECT b.original_text,b.book,b.start_page,b.end_page,d.pdf FROM blocks b ' +
    'JOIN documents d ON b.book=d.book WHERE b.id=?');
  const links = db.prepare('SELECT image_id,page,ordinal,link_basis FROM block_images WHERE block_id=? ORDER BY ordinal');
  const data = db.prepare('SELECT data FROM images WHERE id=?');
  const verified = new Set();
  return block => {
    const row = source.get(block.id);
    assert.ok(row.original_text === block.original && row.book === block.bookId && row.pdf === block.pdf &&
      row.start_page === block.startPage && row.end_page === block.endPage, block.id + ' 原文或出处不符');
    // 核对每个块的全部关联，再逐份比对磁盘图片与建库时保存的字节。日志仅写编号。
    const expected = links.all(block.id).map(r => [r.image_id, r.page, r.ordinal,
      { 嵌入插图: 'figure', 矢量插图: 'figure', 行内符号: 'inline', 原文版面: 'region' }[r.link_basis]]);
    assert.deepEqual(block.images.map(i => [i.imageId, i.page, i.ordinal, i.kind]), expected, block.id + ' 附图不符');
    for (const { imageId, bytes } of block.images) {
      if (verified.has(imageId)) continue;
      const png = readOriginalImage(mediaDir, imageId, bytes);
      assert.ok(png.length === bytes && png.equals(data.get(imageId).data), block.id + ' 图片字节不符');
      verified.add(imageId);
    }
  };
}

function encode(queries) {
  const kb = join(import.meta.dirname, '../ai-assistant/knowledge-base');
  const python = process.env.MAC50G_EMBED_PYTHON || join(kb, 'local/.query-venv/bin/python');
  const model = process.env.MAC50G_EMBED_MODEL || join(homedir(), 'Models/Qwen3-VL-Embedding-2B-8bit');
  const { PATH, HOME, TMPDIR, LANG, LC_ALL } = process.env;
  // 模型只加载一次，仍按题独立编码。不能按多条文本填充同一输入张量。
  return execFileSync(python, ['-B', join(kb, 'query-embedding.py'), '--batch'], {
    input: JSON.stringify(queries), env: { PATH, HOME, TMPDIR, LANG, LC_ALL, MAC50G_EMBED_MODEL: model }, timeout: 300_000,
  });
}

export async function compareOriginal(dir, encoder = encode) {
  const dbPath = join(dir, 'HP50g-original.sqlite');
  const mediaDir = join(dir, 'media');
  const old = name => join(dir, 'benchmarks', name + '.jsonl');
  const baseline = scoreHandbooks(old('zh'), old('en'), { db: dbPath, labels: old('evidence') });
  const queries = languages.flatMap(lang => baseline[lang].results.map(row => row.query));
  const bytes = encoder(queries);
  assert.equal(bytes.length, queries.length * stride, '查询向量数量或维度不匹配');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const report = { digest: baseline.digest, model: embeddingModel };
  try {
    const audit = auditBlocks(db, mediaDir);
    let offset = 0;
    for (const lang of languages) {
      const rows = [];
      for (const row of baseline[lang].results) {
        const vector = decode(bytes.subarray(offset, offset + stride));
        offset += stride;
        const result = await queryOriginal({ dbPath, mediaDir, model: embeddingModel, query: row.query,
          vector, mode: 'vector', top: 5 });
        result.results.forEach(audit);
        rows.push(compareQuestion(row, result));
      }
      const imageCases = baseline[lang].results.filter(r => r.images).map(r => r.id);
      const ids = filter => rows.filter(filter).map(r => r.id);
      const missed = ids(r => !r.evidence);
      const missingFigures = ids(r => imageCases.includes(r.id) && !r.attached);
      report[lang] = { hit5: rows.length - missed.length, missed, attached5: imageCases.length - missingFigures.length,
        missingFigures, changed: ids(r => r.changed), rows };
    }
  } finally {
    db.close();
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw new Error('用法  node tools/evals/handbook-original.mjs 原文库目录');
  const report = await compareOriginal(process.argv[2]);
  console.log(JSON.stringify(report, null, 2));
  if (languages.some(lang => report[lang].changed.length)) process.exitCode = 1;
}
