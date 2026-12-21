import { readInterpretation } from '../src/planning/intent.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { matchesCurve } from '../src/planning/plot.js';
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

const bounds = { xMin: '-3.2', xMax: '3.2', yMin: '-1.5', yMax: '1.5' };
const step = { action: 'plot', expression: 'SIN(X)', ...bounds };
const goal = '请画正弦曲线，横轴 −3.2 到 3.2，纵轴 −1.5 到 1.5，用弧度，停在图上。';

function proposal(source: string, values = { expression: '正弦曲线', ...bounds }) {
  return readInterpretation({ kind: 'tool_calls', calls: [{
    id: 'intent', name: 'interpret_request', arguments: {
      route: 'calculator', goals: [{ source, goal: '展示函数曲线', terms: ['plot'], dependsOn: [] }],
      constraints: [],
      entities: Object.entries(values).map(([role, value]) => ({ role, source: value.replace('-', '−') })),
    },
  }] }, source);
}

test('模型按角色提取坐标范围，换动词、轴序、标点均与同一提案相符', () => {
  for (const source of [goal, goal.replace('请画', '请绘制'),
    '我想看看正弦曲线，纵坐标 [−1.5,1.5]，横坐标 [−3.2,3.2]。']) {
    const facts = proposal(source);
    assert.ok(facts);
    const plan = planSchema(source, facts);
    assert.ok(plan.candidates.some(c => c.id === 'plot'));
    assert.deepEqual(plan.parse({ steps: [step] }), [step]);
  }
});

test('绘图提案不从手册或模型引入函数和边界，拒绝歧义或否定', () => {
  const plan = planSchema(goal, proposal(goal));
  for (const change of [{ expression: 'X^2' }, { xMin: '3.2' }, { yMax: undefined }]) {
    assert.throws(() => plan.parse({ steps: [{ ...step, ...change }] }));
  }
  for (const invalid of ['不要' + goal, '画正弦曲线', goal.replace('3.2', '3.3'), goal + '再打印。', goal + '上限 8']) {
    assert.throws(() => planSchema(invalid, proposal(invalid)).parse({ steps: [step] }));
  }
});
