import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { matchesCurve, requestedCurve } from '../src/planning/plot.js';
import { planSchema } from '../src/planning/request.js';

function lcd(id: string) {
  const file = new URL('../../../../evals/rom/frames.jsonl', import.meta.url);
  const row = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)).find(row => row.id === id);
  const bytes = inflateSync(Buffer.from(row.frames.at(-1).lcdZ, 'base64'));
  return Uint8Array.from({ length: 131 * 80 }, (_, i) => (bytes[i >> 3] >> (7 - (i % 8))) & 1);
}

test('完整 LCD 对应指定窗口和曲线，拒绝空图、错图、额外线条、缺列和截断', () => {
  const parabola = lcd('stats-02');
  const sine = lcd('stats-09');
  assert.ok(matchesCurve('X^2', parabola));
  assert.ok(matchesCurve('SIN(X)', sine));
  assert.ok(!matchesCurve('X^2', sine));
  assert.ok(!matchesCurve('SIN(X)', parabola));
  assert.ok(!matchesCurve('SIN(X)', sine.slice(1)));
  assert.ok(!matchesCurve('X^2', new Uint8Array(parabola.length)));
  for (let y = 0; y < 71; y++) parabola[y * 131 + 32] = 0;
  assert.ok(!matchesCurve('X^2', parabola));
  sine[10 * 131 + 20] = 1;
  assert.ok(!matchesCurve('SIN(X)', sine));
});

test('绘图提案不从手册或模型引入函数和边界，拒绝歧义或否定', () => {
  const goal = '请画正弦曲线，横轴 −3.2 到 3.2，纵轴 −1.5 到 1.5，用弧度，停在图上。';
  const plan = { steps: [{ action: 'plot', expression: 'SIN(X)' }] };
  assert.deepEqual(planSchema(goal).parse(plan), plan.steps);
  assert.throws(() => planSchema(goal).parse({ steps: [{ action: 'plot', expression: 'X^2' }] }));
  for (const invalid of ['不要' + goal, '画正弦曲线', goal.replace('3.2', '3.3'), goal + '再打印。']) {
    assert.equal(requestedCurve(invalid), undefined);
    assert.throws(() => planSchema(invalid).parse(plan));
  }
});
