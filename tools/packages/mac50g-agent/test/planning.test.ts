import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { catalog, queryCatalog } from '../src/planning/catalog.js';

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
