import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import type { ConversationLog } from '../src/conversation-log.js';
import { assembleHandbook, embeddingModel, emptyHandbook, handbookFormat, type OriginalHit } from '../src/handbook-content.js';
import { traceHandbook } from '../src/handbook-trace.js';

const block: OriginalHit = {
  id: 'G1', pdf: '/private/manual.pdf', bookId: 'guide', book: 'Guide', startPage: 8, endPage: 9,
  titleZh: '索引标题', titleEn: 'Index title', bodyZh: '索引摘要', bodyEn: 'Index only',
  original: 'Guide passage', vector: { language: 'en', score: 0.88 },
  images: [{ imageId: 'shared', bytes: 3, page: 9, kind: 'figure', ordinal: 1 }],
};
const base = { format: handbookFormat, model: embeddingModel, mode: 'vector' as const, fallback: null };

function capture() {
  const events: Record<string, any>[] = [];
  const log: ConversationLog = { trace: true, runId: 'mock', file: '', async flush() {},
    write(type, data) { events.push({ type, ...data }); } };
  return { log, events };
}

test('Manual traces separate source, index, and hits, deduplicate images, and explain invalid or over-budget blocks', () => {
  const { log, events } = capture();
  const figure = block.images[0];
  const budget = { textBytes: 512, imageBytes: 3, figures: 2 };
  const book = assembleHandbook({ ...base, results: [
    { ...block, images: [{ ...figure, imageId: 'missing' }, figure] },
    { ...block, id: 'G2', images: [{ ...figure, page: 8 }, { ...figure, imageId: 'oversize' }] },
    { ...block, id: 'G3', original: 'oversize text'.repeat(100) },
    { ...block, id: 'G4', original: '' },
  ] }, id => {
    if (id === 'missing') throw Object.assign(new Error(), { code: 'image_missing' });
    assert.equal(id, 'shared');
    return Buffer.from('png');
  }, undefined, budget);
  traceHandbook(log, book, '原话');
  assert.equal(events.length, 1);
  const [manual] = events;
  assert.equal(manual.query, '原话');
  assert.deepEqual(manual.budget, budget);
  assert.deepEqual(manual.blocks.map((row: any) => [row.rank, row.id, row.attached, row.issue]), [
    [1, 'G1', true, undefined], [2, 'G2', true, undefined], [3, 'G3', false, 'text_budget'],
    [4, 'G4', false, 'db_incompatible'],
  ]);
  assert.equal(manual.blocks[0].score, 0.88);
  assert.equal(manual.blocks[0].language, 'en');
  assert.equal(manual.blocks[0].titleZh, block.titleZh);
  assert.equal(manual.blocks[0].bodyEn, block.bodyEn);
  assert.match(manual.blocks[0].original, /manual.pdf PDF 8–9\]\nGuide passage/);
  assert.deepEqual(manual.figures.map((row: any) => [row.attached, row.issue]), [
    [false, 'image_missing'], [true, undefined], [false, 'image_budget'],
  ]);
  assert.deepEqual(manual.figures[1].blocks, ['G1', 'G2']);
  assert.deepEqual(manual.figures[1].pages, ['G1 PDF 9', 'G2 PDF 8']);
  assert.deepEqual(manual.figures[1].image, book.parts.at(-1));
  assert.doesNotMatch(JSON.stringify(manual), /private|oversize text/);
  assert.doesNotMatch(JSON.stringify(book.parts), /Index|索引/);
  assert.doesNotMatch(JSON.stringify(book.summary), /Index|索引|passage|cG5n/);
});

test('Keep retrieval and model context separate and hide bilingual debug descriptions from web and evaluations', async () => {
  const { log, events } = capture();
  const book = assembleHandbook({ ...base, mode: 'text', fallback: 'vector_unavailable',
    results: [{ ...block, vector: null, text: { field: 'command', bm25: 0 } }],
  }, () => Buffer.from('png'));
  const web: unknown[] = [];
  const unused = async (): Promise<never> => assert.fail('No device access expected');
  await runAssistant({
    intent: '读数', log, sequenceReview: { confirm: unused }, openCalculator: unused,
    lookupHandbook: async query => {
      assert.equal(query, 'stack');
      return book;
    }, onEvent: event => web.push(event),
    provider: { name: 'fake', listModels: unused, complete: async request => {
      assert.doesNotMatch(JSON.stringify(request.messages), /Index|索引/);
      if (request.messages.length === 1) {
        assert.doesNotMatch(JSON.stringify(request.messages), /Guide passage|cG5n/);
        return { kind: 'tool_calls', calls: [{ name: 'search_manual', arguments: { query: 'stack' }, id: 'find' }] };
      }
      return { kind: 'tool_calls', calls: [{ name: 'ask_user', arguments: { question: '哪一层？' }, id: 'a' }] };
    } },
  });
  const start = events.findIndex(e => e.type === 'tool_start' && e.id === 'find');
  assert.notEqual(start, -1);
  const manual = events.find(e => e.type === 'manual_context')!;
  assert.ok(events.indexOf(manual) > start);
  assert.equal(manual.type, 'manual_context');
  assert.equal(manual.id, events[start].id);
  assert.equal(manual.toolCallId, 'find');
  assert.equal(manual.query, 'stack');
  assert.equal(manual.phase, 'agent');
  assert.equal(manual.iteration, 1);
  assert.equal(manual.fallback, 'vector_unavailable');
  assert.equal(manual.blocks[0].field, 'command');
  assert.equal(manual.blocks[0].bm25, 0);
  assert.equal(manual.blocks[0].score, undefined);
  const result = events.find(e => e.type === 'tool_result' && e.id === 'find')!;
  assert.ok(events.indexOf(result) > events.indexOf(manual));
  assert.deepEqual(result.result, book.summary);
  assert.equal(events.filter(e => e.type === 'manual_context').length, 1);
  const [first, second] = events.filter(e => e.type === 'model_context');
  assert.equal(first.messages[0].content, '读数');
  assert.deepEqual(second.messages[0], first.messages[0]);
  assert.equal(second.messages.at(-1).toolCallId, 'find');
  assert.deepEqual(second.messages.at(-1).content.slice(1), book.parts);
  assert.doesNotMatch(JSON.stringify(web), /Index|索引|passage|cG5n/);
  traceHandbook({ ...log, trace: false }, book, '不可见');
  assert.equal(events.filter(e => e.type === 'manual_context').length, 1);
});

test('Empty manuals, cancellation, and observer failures leave the original context intact', () => {
  const { log, events } = capture();
  const context = emptyHandbook(['cancelled']);
  traceHandbook(log, context, '读数');
  assert.deepEqual(events[0].issues, ['cancelled']);
  assert.deepEqual(events[0].parts, []);
  traceHandbook({ ...log, write(_, data) {
    (data?.parts as string[]).push('额外消息');
    throw Error('写入失败');
  } }, context, '读数');
  assert.deepEqual(context.parts, []);
});
