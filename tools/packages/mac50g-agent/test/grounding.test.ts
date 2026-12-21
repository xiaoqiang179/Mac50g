import assert from 'node:assert/strict';
import test from 'node:test';
import { readInterpretation, type Understanding } from '../src/planning/intent.js';
import { locate, slotLabels, slotRoles, slotTypes, validateSlots, verifiedDefaults } from '../src/planning/grounding.js';
import { supportsPlot } from '../src/planning/plot.js';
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

function anchored(original: string, slots: [string, string, number?][] = []): Understanding {
  return {
    original, route: 'calculator', constraints: [],
    goals: [{ source: original, goal: '按原文操作', terms: [], dependsOn: [] }],
    entities: slots.map(([role, source, occurrence]) => ({
      role, source, start: locate(original, source, occurrence),
    })),
  };
}

test('能力元数据区分成组尺寸、单个行列、表单值以及由调用方处理的对象引用', () => {
  assert.deepEqual(slotTypes('RANM'), { rows: 'dimension', cols: 'dimension' });
  assert.deepEqual(slotRoles('RANM', 'shape'), ['rows', 'cols']);
  assert.deepEqual(slotRoles('RANM', 'dimensions'), ['rows', 'cols']);
  assert.deepEqual(slotRoles('RANM', 'cols'), ['cols']);
  assert.deepEqual(slotRoles('tvm', 'shape'), []);
  assert.deepEqual(slotLabels('tvm'), { value: '现值' });
  assert.deepEqual(slotTypes('RANK'), {});
});

test('单轮可还原唯一矩阵、模式和数值，错误或重复的实体不能降级为无实体路径', () => {
  const matrix = { action: 'matrix', value: '[[1,-2],[3,4]]' } as const;
  assert.ok(validateSlots(anchored('矩阵 [[1,−2],[3,4]]'), matrix));
  assert.ok(!validateSlots(anchored('矩阵 [[1,-2],[3,4]] 或 [[1]]'), matrix));
  assert.ok(!validateSlots(anchored('矩阵 [[1,-2],[3,4]]', [['other', '[[1,-2],[3,4]]']]), matrix));
  assert.ok(!validateSlots(anchored('矩阵 [[1],[3,4]]'), { ...matrix, value: '[[1],[3,4]]' }));
  assert.ok(validateSlots(anchored('改成逆波兰模式'), { action: 'mode', target: 'RPN' }));
  assert.ok(!validateSlots(anchored('RPN 或 ALG'), { action: 'mode', target: 'ALG' }));
  assert.ok(!validateSlots(anchored('代数模式', [['target', '代数模式']]), { action: 'mode', target: 'RPN' }));

  const pv = { action: 'tvm', value: '-120.50' } as const;
  assert.ok(validateSlots(anchored('−120.50 是要填的 PV', [['value', '−120.50']]), pv));
  assert.ok(validateSlots(anchored('现值 −120.50'), pv));
  assert.ok(!validateSlots(anchored('现值 −120.50'), { ...pv, value: '-120.5' }));
  assert.ok(!validateSlots(anchored('现值 −120.50'), { ...pv, value: '120.50' }));
  assert.ok(!validateSlots(anchored('现值 −120.50 万'), pv));
  assert.ok(!validateSlots(anchored('NPV −120.50'), pv));
  assert.ok(!validateSlots(anchored('PV 50 还是 −120.50', [['value', '−120.50']]), pv));
  assert.ok(validateSlots(anchored('H-View 右端点改成 +8'), { action: 'window', value: '+8' }));
  assert.ok(!validateSlots(anchored('横轴下限 8'), { action: 'window', value: '8' }));
  for (const text of ['-1', '− 1', '+1', '1e3', '1E−3', '2E+1', '2^1', '0.1', '11']) {
    assert.equal(locate(text, '1'), -1, text);
  }
});

test('维度须匹配原文顺序，只有明示方阵的完整补参可以单报阶数', () => {
  const shape = { action: 'RANM', rows: 2, cols: 3 } as const;
  assert.ok(validateSlots(anchored('随机 2×3'), shape));
  assert.ok(validateSlots(anchored('随机二行三列', [['shape', '二行三列']]), shape));
  assert.ok(validateSlots(anchored('2×3', [['cols', '3'], ['rows', '2']]), shape));
  assert.ok(validateSlots(anchored('列数 3，行数 2', [['cols', '3'], ['rows', '2']]), shape));
  assert.ok(!validateSlots(anchored('3×2', [['cols', '3'], ['rows', '2']]), shape));
  assert.ok(!validateSlots(anchored('−2×3', [['shape', '2×3']]), shape));
  assert.ok(!validateSlots(anchored('2×3 或 4×5', [['shape', '2×3']]), shape));
  assert.ok(!validateSlots(anchored('2×3', [['shape', '2×3'], ['cols', '3']]), shape));
  assert.ok(validateSlots(anchored('随机方阵\n3 阶', [['shape', '3 阶']]), { ...shape, rows: 3 }));
  const square = { action: 'RANM', rows: 10, cols: 10 } as const;
  function reply(first: string, second: string) {
    return { ...anchored(first + '\n' + second, [['shape', '10']]), turns: [first, second] };
  }
  assert.ok(validateSlots(reply('随机行列式', '10'), square));
  assert.ok(!validateSlots(reply('随机矩阵', '10'), square));
  assert.ok(!validateSlots(reply('随机方阵', '10 或稍大'), square));
  assert.ok(!validateSlots(anchored('随机方阵\n10', [['shape', '10']]), square));
});

test('极限用数学结构核对变量和趋近点，也允许三个参数按其他顺序给出', () => {
  const limit = { action: 'lim', expression: 'SIN(X)', variable: 'X', point: '-2' } as const;
  assert.ok(validateSlots(anchored('求 sin x 在 x 趋于 −2 时的极限'), limit));
  const slots: [string, string][] = [['point', '−2'], ['variable', 'x'], ['expression', 'sin(X)']];
  const original = '趋近点 −2，变量 x，表达式 sin(X)，求极限';
  const facts = anchored(original, slots);
  assert.ok(validateSlots(facts, limit));
  assert.ok(!validateSlots(facts, { ...limit, expression: 'SIN(X)/X' }));
  assert.ok(!validateSlots(facts, { ...limit, point: '2' }));
  assert.ok(!validateSlots(anchored(original.replace('极限', '左极限'), slots), limit));
  assert.ok(!validateSlots(anchored(original, slots.slice(1)), limit));
  facts.entities[0].start += 1;
  assert.ok(!validateSlots(facts, limit));
});

const sine = { action: 'plot', expression: 'SIN(X)', xMin: '-3.2', xMax: '3.2', yMin: '-1.5', yMax: '1.5' } as const;
const axes = ['xMin', 'xMax', 'yMin', 'yMax'];

test('只按明确委托的角色从已核实窗口取值，表达式永远来自本题实体', () => {
  for (const [source, expression] of [['sin(x)', 'SIN(X)'], ['X²', 'X^2']] as const) {
    const facts = anchored('绘制 ' + source + '\n范围你选', [['expression', source]]);
    const bounds = verifiedDefaults(facts, 'plot', axes);
    assert.ok(supportsPlot(expression, axes.map(k => bounds[k])));
    assert.deepEqual(verifiedDefaults(facts, 'plot', ['expression', 'xMin']), { xMin: bounds.xMin });
    assert.deepEqual(verifiedDefaults(facts, 'plot', []), {});
    assert.deepEqual(verifiedDefaults(facts, 'integral', axes), {});
  }
  const facts = anchored('绘制 sin(x)\n范围你选', [['expression', 'sin(x)']]);
  assert.ok(validateSlots(facts, sine, axes));
  assert.ok(!validateSlots(facts, sine));
  assert.ok(!validateSlots(facts, { ...sine, xMax: '9' }, axes));
  assert.ok(!validateSlots(anchored('绘制 sin(x)，范围你选'), sine, axes));
  assert.ok(!validateSlots(anchored('X^2 从 0 到 1'), { action: 'integral', expression: 'X^2', lower: '0', upper: '1' }));
});

test('多轮用绝对位置保留给定范围，冲突、漏提或截断的原文均不允许回填', () => {
  const original = '画 sin(x)\n横轴 −3.2 到 3.2\n其他范围你决定';
  const slots: [string, string][] = [['expression', 'sin(x)'], ['xMin', '−3.2'], ['xMax', '3.2']];
  const facts = anchored(original, slots);
  assert.deepEqual(verifiedDefaults(facts, 'plot', axes), { yMin: '-1.5', yMax: '1.5' });
  assert.ok(validateSlots(facts, sine, ['yMin', 'yMax']));
  assert.deepEqual(verifiedDefaults(anchored(original, slots.slice(0, 1)), 'plot', axes), {});
  for (const tail of ['上限 8', '纵轴 [−π,π]', '横轴零到十', '另一个 cos(x)', '上限 1e3']) {
    assert.deepEqual(verifiedDefaults(anchored(original + tail, slots), 'plot', axes), {}, tail);
  }
  const different = anchored('画 sin(x)\n横轴下限 −5\n其他范围你决定', [slots[0], ['xMin', '−5']]);
  assert.deepEqual(verifiedDefaults(different, 'plot', axes), {});
  assert.deepEqual(verifiedDefaults(anchored('画 -sin(x)，窗口你定', [slots[0]]), 'plot', axes), {});
  facts.entities[1].start = 0;
  assert.deepEqual(verifiedDefaults(facts, 'plot', axes), {});
});

function partitioned(parts: string[], slots: [string, string, number?][]): Understanding {
  const facts = anchored(parts.join('，'), slots.map(([role, value]) => [role, value]));
  return {
    ...facts, turns: [facts.original],
    goals: parts.map(source => ({ source, goal: '按原文操作', terms: [], dependsOn: [] })),
    entities: facts.entities.map((e, i) => ({ ...e, goal: slots[i][2] })),
  };
}

test('目标编号区分同名参数，只能使用归属于该目标且原文有对应字段的值', () => {
  const facts = partitioned(['现值 −120.5', '横轴右端 +8'], [['value', '−120.5'], ['value', '+8']]);
  const pv = { action: 'tvm', value: '-120.5' } as const;
  const window = { action: 'window', value: '+8' } as const;
  assert.ok(!validateSlots(facts, pv));
  assert.ok(validateSlots(facts, pv, [], 1));
  assert.ok(validateSlots(facts, window, [], 2));
  assert.ok(!validateSlots(facts, { ...pv, value: '+8' }, [], 2));
  assert.ok(!validateSlots(facts, window, [], 1));
  assert.ok(!validateSlots(facts, pv, [], 3));
  const extra = partitioned(['画 sin(x)', 'PV 100，另设上限 6'], [['expression', 'sin(x)'], ['value', '100']]);
  assert.deepEqual(verifiedDefaults(extra, 'plot', axes, 1), {});
  const hidden = partitioned(['画 sin(x)', 'PV 100，另设上限 6'],
    [['expression', 'sin(x)'], ['value', '100'], ['upper', '6', 2]]);
  assert.deepEqual(verifiedDefaults(hidden, 'plot', axes, 1), {});
  const valid = partitioned(['画 sin(x)', 'PV 100'], [['expression', 'sin(x)'], ['value', '100']]);
  assert.equal(verifiedDefaults(valid, 'plot', axes, 1).xMin, '-3.2');
  assert.deepEqual(verifiedDefaults(valid, 'plot', axes, 2), {});
});

test('后置尺寸按原文和绑定归属还原，方阵不能用非方阵代替，额外数字不能藏进其他目标', () => {
  const create = { action: 'RANM', rows: 2, cols: 3 } as const;
  for (const goal of [1, undefined]) {
    const later = partitioned(['生成随机矩阵', '求秩，矩阵 2×3'], [['shape', '2×3', goal]]);
    assert.ok(validateSlots(later, create, [], 1));
    later.goals[0].source = later.goals[0].source.replace('矩阵', '方阵');
    later.original = later.original.replace('随机矩阵', '随机方阵');
    later.turns = [later.original];
    assert.ok(!validateSlots(later, create, [], 1));
  }
  const cross = partitioned(['生成随机矩阵', '现值 90，矩阵 2×3'], [['value', '90', 2], ['shape', '2×3', 1]]);
  assert.ok(validateSlots(cross, create, [], 1));
  assert.ok(validateSlots(cross, { action: 'tvm', value: '90' }, [], 2));
  const other = partitioned(['生成随机矩阵', '求秩，矩阵 2×3 或 5×6'], [['shape', '2×3', 1]]);
  assert.ok(!validateSlots(other, create, [], 1));
  assert.ok(!validateSlots(anchored('随机方阵 2×3', [['rows', '2'], ['cols', '3']]), create));
});
