import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { handbookPaths, loadHandbook } from '../src/handbook.js';
import { assembleHandbook, embeddingModel, handbookFormat, type OriginalHit, type OriginalResult } from '../src/handbook-content.js';

const figure = { kind: 'figure' as const, imageId: 'figure-1', page: 5, ordinal: 1, bytes: 3 };
const block = {
  id: 'U1', bookId: 'u', book: '用户指南', pdf: '/private/test/guide.pdf', startPage: 5, endPage: 7,
  original: 'The original source.\n[ 1  2 ]', bodyZh: '仅用于检索', bodyEn: 'index only',
  images: [figure, { ...figure, kind: 'inline' as const, imageId: 'symbol' },
    { ...figure, kind: 'region' as const, imageId: 'page' }],
};
const report = (...results: OriginalHit[]): OriginalResult =>
  ({ format: handbookFormat, model: embeddingModel, mode: 'vector', fallback: null, results });
const unused = () => assert.fail('不得读取图片');

test('原文和出处按排名保留，图片跨块去重，检索描述、行内符号和页面不发送', t => {
  const read = t.mock.fn(() => Buffer.from('png'));
  const second = { ...block, id: 'U2', original: '2nd original', images: [{ ...figure, page: 6 }] };
  const { parts, summary } = assembleHandbook(report(block, second), read);
  assert.equal(read.mock.callCount(), 1);
  assert.deepEqual(parts.map(p => p.type), ['text', 'text', 'text', 'image']);
  assert.deepEqual(parts[0], { type: 'text', text: '[original-v1 U1 · 用户指南 · guide.pdf PDF 5–7]\n' + block.original });
  assert.deepEqual(parts[2], { type: 'text', text: '[手册插图 · U1 PDF 5 / U2 PDF 6]' });
  assert.deepEqual(parts[3], { type: 'image', mediaType: 'image/png', data: 'cG5n' });
  assert.deepEqual(summary.figures, [{ imageId: figure.imageId, blocks: ['U1', 'U2'] }]);
  assert.equal(summary.imageBytes, 3);
  assert.doesNotMatch(JSON.stringify(summary), /private/);
  assert.doesNotMatch(JSON.stringify(parts), /仅用于检索|index only|symbol|page/);
  assert.doesNotMatch(JSON.stringify(summary), /cG5n|original source/);
});

test('超预算跳过整块和孤图，最多使用前五条，图片按实际字节和数量限额', () => {
  const large = { ...block, original: '大'.repeat(200) };
  const hits = Array.from({ length: 6 }, (_, i) => ({ ...block, id: 'G' + i, images: [] }));
  const out = assembleHandbook(report(large, ...hits), unused, undefined, { textBytes: 500, imageBytes: 3, figures: 1 });
  assert.deepEqual(out.summary.hits, ['U1', 'G0', 'G1', 'G2', 'G3']);
  assert.deepEqual(out.summary.issues, ['text_budget']);
  assert.equal(out.parts.length, 4);
  assert.doesNotMatch(JSON.stringify(out.parts), /大/);
  const both = report({ ...block, images: [figure, { ...figure, imageId: 'other' }] });
  for (const [imageBytes, figures] of [[3, 2], [6, 1]]) {
    const { summary } = assembleHandbook(both, () => Buffer.alloc(3), undefined, { textBytes: 500, imageBytes, figures });
    assert.equal(summary.imageBytes, 3);
    assert.deepEqual(summary.issues, ['image_budget']);
    assert.equal(summary.figures[1].issue, 'image_budget');
  }
  const budget = { textBytes: 500, imageBytes: 3, figures: 1 };
  assert.equal(assembleHandbook(report(block), () => Buffer.alloc(4), undefined, budget).summary.imageBytes, 0);
});

test('向量不可用、缺图、图不匹配有独立记录，原文仍然完整', () => {
  const result = report({ ...block, images: [figure, { ...figure, imageId: 'bad' }] });
  const { parts, summary } = assembleHandbook({ ...result, mode: 'text', fallback: 'vector_unavailable' }, id => {
    if (id === 'bad') return Buffer.alloc(2);
    throw Object.assign(Error('private'), { code: 'image_missing' });
  });
  assert.equal(summary.mode, 'text');
  assert.deepEqual(summary.issues, ['vector_unavailable', 'image_missing', 'image_invalid']);
  assert.deepEqual(parts.map(p => p.type), ['text']);
  assert.doesNotMatch(JSON.stringify(summary), /private/);
  assert.deepEqual(assembleHandbook(report(), unused).summary.issues, ['no_hits']);
  for (const change of [{ format: 'fresh' }, { model: 'other' }]) {
    assert.deepEqual(assembleHandbook({ ...report(block), ...change }, unused).summary.issues, ['db_incompatible']);
  }
});

test('取消后不再读图或交付迟到结果', async () => {
  const controller = new AbortController();
  let count = 0;
  assert.throws(() => assembleHandbook(report({ ...block, images: [figure, { ...figure, imageId: 'next' }] }),
    () => { count++; controller.abort(); return Buffer.alloc(3); }, controller.signal), { name: 'AbortError' });
  assert.equal(count, 1);
  await assert.rejects(loadHandbook('query', controller.signal), { name: 'AbortError' });
});

test('独立安装使用用户目录，显式配置优先，缺库不能回到开发库或创建文件', async t => {
  const home = mkdtempSync(join(tmpdir(), 'mac50g-handbook-'));
  const support = join(home, 'Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/handbooks-original');
  mkdirSync(support, { recursive: true });
  const dbPath = join(support, 'HP50g-original.sqlite');
  writeFileSync(dbPath, '');
  assert.equal(handbookPaths({}, home).dbPath, dbPath);
  const custom = join(home, 'missing', 'manual.sqlite');
  const paths = handbookPaths({ MAC50G_ORIGINAL_DB: custom, MAC50G_EMBED_PYTHON: '/test/python' }, home);
  assert.equal(paths.mediaDir, join(home, 'missing/media'));
  assert.equal(paths.python, '/test/python');
  const previous = process.env.MAC50G_ORIGINAL_DB;
  t.after(() => {
    if (previous === undefined) delete process.env.MAC50G_ORIGINAL_DB;
    else process.env.MAC50G_ORIGINAL_DB = previous;
    rmSync(home, { recursive: true, force: true });
  });
  process.env.MAC50G_ORIGINAL_DB = custom;
  const missing = await loadHandbook('test');
  assert.deepEqual(missing.summary.issues, ['db_missing']);
  assert.deepEqual(missing.parts, []);
});
