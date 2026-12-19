import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { catalog, queryCatalog } from '../src/planning/catalog.js';
import { matrixRows, planSchema } from '../src/planning/request.js';

function records<T extends { id: string }>(path: string) {
  const file = new URL('../../../../evals/' + path, import.meta.url);
  const rows: T[] = readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  return new Map(rows.map(row => [row.id, row]));
}

test('执行规则分别指向手册和确有设备读回的隔离 ROM 路径', () => {
  const paths = records<{ id: string; turns: { segments: string[][] }[] }>('paths.jsonl');
  const frames = records<{ id: string; frames: { lcdZ: string }[] }>('rom/frames.jsonl');
  assert.equal(new Set(catalog.map(rule => rule.id)).size, catalog.length);
  for (const rule of catalog) {
    const segments = paths.get(rule.evidence)?.turns.flatMap(turn => turn.segments);
    const observations = frames.get(rule.evidence)?.frames;
    assert.ok(rule.source && segments?.length && observations?.length, rule.id);
    assert.equal(observations.length, segments.length + 1);
    assert.ok(observations.every(frame => frame.lcdZ));
  }
});

test('按原文检索相关技能和命令，未核实的手册命令不参与执行', () => {
  const ids = (text: string) => queryCatalog(text).map(rule => rule.id);
  assert.deepEqual(ids('生成 10×10 随机矩阵并求秩'), ['RANM', 'RANK']);
  assert.deepEqual(ids('先求栈顶行列式，再打印'), ['DET', 'PR1']);
  assert.deepEqual(ids('求 sin x 在 x 趋于 0 时的极限'), ['lim']);
  assert.deepEqual(ids("ABC99' OR 1=1 --"), []);
});

test('先保留开放目标与原文位置，再只为相关能力生成参数定义', () => {
  const request = '生成一个 10×10 随机整数矩阵，再求它的秩，不打印。';
  const { inputSchema, facts, parse } = planSchema(request);
  assert.ok(facts.entities.every(e => request.slice(e.start, e.start + e.text.length) === e.text));
  assert.deepEqual(facts.constraints, ['不打印']);
  assert.match(JSON.stringify(inputSchema), /RANM/);
  assert.doesNotMatch(JSON.stringify(inputSchema), /现值|DET|lim"/);
  const matrix = { action: 'RANM', rows: 10, cols: 10 };
  const rank = { action: 'RANK', source: 'previous' };
  const steps = [matrix, rank];
  assert.deepEqual(parse({ steps }), steps);
  for (const invalid of [
    [rank], [matrix, { ...rank, source: 'stack' }], [matrix, { action: 'PR1', source: 'previous' }],
    [{ ...matrix, rows: 3 }], [{ ...matrix, cols: 11 }], [{ ...matrix, cols: '10' }],
    [{ ...matrix, answer: 10 }], [matrix, matrix], [{ action: 'DET', source: 'stack' }],
  ]) assert.throws(() => parse({ steps: invalid }));
  assert.throws(() => planSchema('生成随机矩阵').parse({ steps: [matrix] }), /澄清/);
  assert.throws(() => planSchema('生成 10×10 或 3×3 随机矩阵').parse({ steps: [matrix] }), /澄清/);
});

test('极限槽必须匹配独立解析的原式，缺参和擅加分母在发键前拒绝', () => {
  const { parse } = planSchema('求 sin x 在 x 趋于 0 时的极限');
  const limit = { action: 'lim', expression: '(SIN(X))', variable: 'X', point: '0' };
  assert.deepEqual(parse({ steps: [limit] }), [limit]);
  assert.throws(() => parse({ steps: [{ ...limit, expression: 'SIN(X)/X' }] }), /原题/);
  assert.throws(() => planSchema('求 sin x 的极限').parse({ steps: [limit] }), /澄清/);
});

test('矩阵必须完整、每行等长，不能从截断的文本猜测维度', () => {
  assert.deepEqual(matrixRows('[[1,−2],[3,4]]'), [['1', '-2'], ['3', '4']]);
  for (const value of ['[]', '[[1 2] [3]]', '[[1 2] ... [3 4]]', '[[1,2]']) {
    assert.throws(() => matrixRows(value));
  }
});
