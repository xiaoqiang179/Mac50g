import assert from 'node:assert/strict';
import test from 'node:test';
import { readInterpretation } from '../src/planning/intent.js';
import { planSchema } from '../src/planning/request.js';

const step = { action: 'integral', expression: 'X^2', lower: '0', upper: '1' };
const entities = [{ role: 'expression', source: 'X^2' }, { role: 'lower', source: '0' }, { role: 'upper', source: '1' }];

function proposed(source: string, slots = entities) {
  const facts = readInterpretation({ kind: 'tool_calls', calls: [{
    name: 'interpret_request', id: 'intent', arguments: {
      route: 'calculator', constraints: [], entities: slots,
      goals: [{ source, goal: '计算曲线与横坐标围成的有向面积', terms: ['integral'], dependsOn: [] }],
    },
  }] }, source);
  assert.ok(facts, source);
  return planSchema(source, facts);
}

test('只需原文实体、语义角色和模型填入的参数相符，不依赖中文句序或动词', () => {
  for (const source of [
    '求 X^2 从 0 到 1 的定积分',
    '计算定积分，函数 X^2，下限 0，上限 1',
    '上界是 1，下界是 0，我想知道 X^2 在这段的有向面积。',
    'Find the area under X^2 on [0, 1].',
  ]) {
    const { parse, candidates } = proposed(source);
    assert.ok(candidates.some(c => c.id === 'integral'));
    assert.deepEqual(parse({ steps: [step] }), [step]);
    assert.throws(() => parse({ steps: [{ ...step, lower: '1', upper: '0' }] }));
  }
});

test('拒绝重叠引用、猜值、重复角色、子表达式、越界截数和省略负号', () => {
  const source = '计算定积分，函数 X^2，下限 0，上限 1';
  for (const slots of [entities.slice(1), [...entities, entities[0]], [...entities, entities[2]]]) {
    assert.throws(() => proposed(source, slots).parse({ steps: [step] }));
  }
  for (const formula of ['X^2+X', '-X^2', 'X^2/2', '2*X^2', 'sin(X^2)', 'X^2y']) {
    assert.throws(() => proposed(source.replace('X^2', formula)).parse({ steps: [step] }));
  }
  for (const upper of ['−1', '15', '0.1', '-1']) {
    assert.throws(() => proposed(source.replace('上限 1', '上限 ' + upper)));
  }
  const reused = [entities[0], entities[1], { role: 'upper', source: '0' }];
  assert.throws(() => proposed('计算定积分，函数 X^2，下限 0', reused).parse({ steps: [{ ...step, upper: '0' }] }));
});

test('用完整表达式消解重复数字，模型两次都写反明示的参数名也不允许输入', () => {
  const source = '对 X^2 求定积分，上限 2、下限 0';
  const valid = [entities[0], entities[1], { role: 'upper', source: '2' }];
  const steps = [{ ...step, upper: '2' }];
  assert.deepEqual(proposed(source, valid).parse({ steps }), steps);
  const wrong = [entities[0], { role: 'lower', source: '2' }, { role: 'upper', source: '0' }];
  assert.throws(() => proposed(source, wrong).parse({ steps: [{ ...step, upper: '0', lower: '2' }] }), /原题/);
});
