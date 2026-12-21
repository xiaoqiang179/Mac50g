import { readInterpretation } from '../src/planning/intent.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { catalog, queryCatalog } from '../src/planning/catalog.js';
import { matrixRows, planSchema } from '../src/planning/request.js';
import { createPlanner } from '../src/planning/index.js';
import { mainScreen, type Execute } from '../src/planning/observe.js';
import { AuthorizationDenied } from '../src/authorization.js';
import { enrichStackResult } from '../src/stack-formula.js';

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
  const facts = readInterpretation({ kind: 'tool_calls', calls: [{
    name: 'interpret_request', id: 'intent', arguments: {
      route: 'calculator',
      goals: [
        { source: '生成一个 10×10 随机整数矩阵', goal: '生成随机矩阵', terms: ['RANM'], dependsOn: [] },
        { source: '再求它的秩，不打印。', goal: '求秩', terms: ['RANK'], dependsOn: [1] },
      ],
      entities: [{ role: 'shape', source: '10×10' }], constraints: ['不打印'],
    },
  }] }, request);
  assert.ok(facts);
  const { inputSchema, parse } = planSchema(request, facts);
  assert.ok(facts.entities.every(e => request.slice(e.start, e.start + e.source.length) === e.source));
  assert.deepEqual(facts.constraints, ['不打印']);
  assert.match(JSON.stringify(inputSchema), /RANM/);
  assert.doesNotMatch(JSON.stringify(inputSchema), /现值|DET|lim"/);
  const matrix = { action: 'RANM', rows: 10, cols: 10 };
  const rank = { action: 'RANK', source: 'previous' };
  const steps = [matrix, rank];
  assert.deepEqual(parse({ steps }), steps);
  assert.deepEqual(planSchema('计算一个随机 10x10 矩阵的秩').parse({ steps }), steps);
  for (const invalid of [
    [rank], [matrix, { ...rank, source: 'stack' }], [matrix, { action: 'PR1', source: 'previous' }],
    [{ ...matrix, rows: 3 }], [{ ...matrix, cols: 11 }], [{ ...matrix, cols: '10' }],
    [{ ...matrix, answer: 10 }], [matrix, matrix], [{ action: 'DET', source: 'stack' }],
  ]) assert.throws(() => parse({ steps: invalid }));
  assert.throws(() => planSchema('生成随机矩阵').parse({ steps: [matrix] }), /澄清/);
  assert.throws(() => planSchema('求上一轮生成的 10×10 随机矩阵的秩').parse({ steps }), /澄清/);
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

const home = { available: true, text: "RAD XYZ DEC R= 'X'\n{HOME}\n1: 73\nF1: EDIT | F2: VIEW | F5: PURGE | F6: CLEAR" };
const generate = { action: 'RANM', rows: 10, cols: 10 };
const rank = { action: 'RANK', source: 'previous' };
const plan = (...steps: object[]) => ({ name: 'execute_plan', id: 'task', arguments: { steps } });
const request = '生成一个 10×10 随机整数矩阵，再求它的秩';

test('分数和矩阵可跨行显示，但编辑行与闪烁光标不属于空闲主栈', () => {
  const fraction = { ...home, text: home.text.replace('1: 73', '1: 8\n3') };
  assert.equal(mainScreen(fraction).mode, 'RPN');
  assert.throws(() => mainScreen({ ...home, text: home.text.replace('73', '73\n1◄') }), /主界面/);
  assert.throws(() => mainScreen({ ...fraction, height: 80, elements: [{ x: 0, y: 64, height: 8, text: '3' }] }), /主界面/);
});

// 用设备采集的真实 RPL 作为回放。只有收到期望的录入动作才会推进，不把模型回答当现场。
function replayMatrix() {
  const rows = records<{ id: string; frames: { rpl: string[] }[] }>('rom/frames.jsonl');
  const frames = rows.get('matrix-02')!.frames;
  const inputs: string[] = [];
  const execute: Execute = async call => {
    const current = frames[inputs.length].rpl;
    switch (call.name) {
      case 'get_status': return { cpuIdle: true, keyboardPending: false, stackDepth: current.length };
      case 'read_display_text': return home;
      case 'enter_rpn':
        assert.equal(call.arguments.value, ['{10 10}', 'RANM', 'RANK'][inputs.length]);
        inputs.push(String(call.arguments.value));
        return { display: home };
      case 'read_stack': {
        const raw = current[Number(call.arguments.level) - 1];
        const nibblesBase64 = Buffer.from(Array.from(raw, n => parseInt(n, 16))).toString('base64');
        const object = { nibblesBase64, available: true, depth: current.length };
        if (!raw.startsWith('41620')) return enrichStackResult(object);
        return { ...object, objectType: 'integer', text: raw.slice(10, -1).split('').reverse().join('') };
      }
      case 'search_hp50g_manual': return { results: [{ text: '手册片段' }] };
      default: throw new Error('不允许的工具 ' + call.name);
    }
  };
  return { execute, inputs };
}

test('一份计划从生成矩阵、求秩到查手册，三层串行复用相同工具入口', async () => {
  const p = createPlanner(request + '，再研究后续绘图');
  const { execute, inputs } = replayMatrix();
  await p.run(plan(generate, rank, { action: 'explore', query: '绘图' }), execute);
  assert.deepEqual(inputs, ['{10 10}', 'RANM', 'RANK']);
  assert.deepEqual(p.state.completed.map(s => s.level), ['L1', 'L2', 'L3']);
  assert.equal(p.state.completed[1].source, 'step:1');
  assert.equal(matrixRows(p.state.completed[0].output!.formula!).flat().length, 100);
  assert.equal(p.state.completed[1].output?.text, '10');
  assert.equal(p.state.phase, 'observe');
  await assert.rejects(p.run(plan(generate, rank), execute), /已执行/);
});

test('执行前拒绝非法槽，出现弹窗时重读并停机，原题保持不变', async () => {
  const p = createPlanner(request);
  const { execute, inputs } = replayMatrix();
  await assert.rejects(p.run(plan({ ...generate, cols: 2 }, rank), execute), /原题/);
  let reads = 0;
  const popup: Execute = call => {
    if (call.name === 'read_display_text') {
      reads++;
      return Promise.resolve({ ...home, text: 'Confirm?' });
    }
    return execute(call);
  };
  await assert.rejects(p.run(plan(generate, rank), popup), /主界面/);
  assert.equal(reads, 2);
  assert.equal(p.state.phase, 'paused');
  assert.equal(p.state.original, request);
  assert.deepEqual(inputs, []);
  await p.run(plan(generate, rank), execute);
  assert.equal(p.state.phase, 'done');
});

test('跨步骤再次比对实际对象，不会将同样维度的其他矩阵用于求秩', async () => {
  const p = createPlanner(request);
  const { execute, inputs } = replayMatrix();
  await p.run(plan(generate), execute);
  const swapped: Execute = async call => call.name === 'read_stack'
    ? { ...p.state.completed[0].output, nibblesBase64: 'changed' } : execute(call);
  await assert.rejects(p.run(plan(rank), swapped), /上一步/);
  assert.deepEqual(inputs, ['{10 10}', 'RANM']);
  await p.run(plan(rank), execute);
  assert.deepEqual(inputs, ['{10 10}', 'RANM', 'RANK']);
});

test('写入响应丢失或授权拒绝后不再执行计划或等效原始按键', async () => {
  for (const error of [new Error('响应丢失'), new AuthorizationDenied('授权拒绝')]) {
    const p = createPlanner(request);
    const { execute, inputs } = replayMatrix();
    const fail: Execute = async call => {
      if (call.arguments.value === 'RANM') throw error;
      return execute(call);
    };
    await assert.rejects(p.run(plan(generate, rank), fail), error);
    await assert.rejects(p.run(plan(generate), fail), /拒绝|不确定/);
    await assert.rejects(p.run({ name: 'press_keys', id: 'retry', arguments: { keys: ['enter'] } }, fail), /拒绝|不确定/);
    assert.deepEqual(inputs, ['{10 10}']);
  }
});

test('RANM 已生效但响应丢失，复核两次后仅继续原矩阵上的 RANK', async () => {
  const p = createPlanner(request);
  const { execute, inputs } = replayMatrix();
  let samples = 0;
  const lost: Execute = async call => {
    const result = await execute(call);
    if (call.arguments.value === 'RANM') throw new Error('响应丢失');
    if (call.name === 'read_stack' && inputs.length === 2) samples++;
    return result;
  };
  await assert.rejects(p.run(plan(generate, rank), lost), /响应丢失/);
  assert.equal(p.state.phase, 'paused');
  assert.equal(samples, 2);
  assert.equal(p.state.completed[0].recovered, true);
  assert.deepEqual(p.state.remaining, [rank]);
  await assert.rejects(p.run(plan(generate, rank), lost), /已执行/);
  await p.run(plan(rank), lost);
  assert.equal(p.state.phase, 'done');
  assert.deepEqual(inputs, ['{10 10}', 'RANM', 'RANK']);
});

test('恢复时两次读取不同，保持结果未知，不能继续写入', async () => {
  const p = createPlanner(request);
  const { execute } = replayMatrix();
  let reads = 0;
  const changed: Execute = async call => {
    const result = await execute(call);
    if (call.arguments.value === 'RANM') throw new Error('响应丢失');
    if (call.name === 'read_stack' && ++reads === 3) return { ...(result as object), nibblesBase64: 'changed' };
    return result;
  };
  await assert.rejects(p.run(plan(generate, rank), changed), /响应丢失/);
  assert.equal(p.state.pending?.arguments.value, 'RANM');
  assert.equal(p.state.completed.length, 0);
  await assert.rejects(p.run(plan(rank), execute), /不确定/);
});

test('尺寸列表兼容 ROM 小整数引用和普通精确整数，验证两个元素及终止符后才发送 RANM', async () => {
  // 来自隔离宿主 read_stack 的 {3 3} 和 {2 10} 对象。错误尺寸和尾随数据应在生成前阻断。
  for (const [rows, cols, raw, accepted] of [
    [3, 3, '47a20ec372ec372b2130', true],
    [2, 10, '47a202c3724162080000010b2130', true],
    [3, 2, '47a20ec372ec372b2130', false],
    [3, 3, '47a20ec372ec372b21300', false],
  ] as const) {
    const p = createPlanner(`生成 ${rows}×${cols} 随机矩阵`);
    const sent: unknown[] = [];
    const nibblesBase64 = Buffer.from(Array.from(raw, d => parseInt(d, 16))).toString('base64');
    const matrix = '[' + ('[' + Array(cols).fill('1').join(' ') + ']').repeat(rows) + ']';
    const execute: Execute = async call => {
      switch (call.name) {
        case 'get_status': return { cpuIdle: true, keyboardPending: false, stackDepth: 1 };
        case 'read_display_text': return home;
        case 'enter_rpn': sent.push(call.arguments.value); return { display: home };
        case 'read_stack': return sent.length === 1
          ? { available: true, depth: 2, nibblesBase64 }
          : { available: true, depth: 2, objectType: 'matrix', formula: matrix };
        default: assert.fail(call.name);
      }
    };
    const result = p.run(plan({ action: 'RANM', rows, cols }), execute);
    if (accepted) await result;
    else await assert.rejects(result, /尺寸列表/);
    assert.equal(sent.includes('RANM'), accepted);
  }
});

test('极限技能下发参数定义，由模型填写原题参数', () => {
  const request = createPlanner('求 sin x 在 x 趋于 0 时的极限。')
  assert.match(request.context, /L1 lim/)
  assert.match(JSON.stringify(request.tools), /"expression"/)
  assert.doesNotMatch(request.context, /"expression"|首先调用|SIN\(X\)/)
})

test('拒绝错误提槽后仍能重新观测和修正计划，不能用探索或裸键绕行', async () => {
  const planner = createPlanner(request);
  const { execute, inputs } = replayMatrix();
  await assert.rejects(planner.run(plan({ ...generate, rows: 4 }, rank), execute), /原题/);
  await planner.run(plan({ action: 'explore', query: '矩阵' }), execute);
  await assert.rejects(planner.run({ id: 'raw', name: 'press_keys', arguments: { keys: ['four'] } }, execute), /参数校验/);
  assert.deepEqual(inputs, []);
  await planner.run(plan(generate, rank), execute);
  assert.deepEqual(inputs, ['{10 10}', 'RANM', 'RANK']);
});

test('候选与目标描述不能把读栈、否定或保留字段变成修改授权', () => {
  for (const [original, step, entities] of [
    ['读取当前栈顶', { action: 'RANK', source: 'stack' }, []],
    ['不要对栈顶矩阵求秩', { action: 'RANK', source: 'stack' }, []],
    ['保留现值 800', { action: 'tvm', value: '800' }, [{ role: 'value', source: '800' }]],
    ['不要把横轴上限设为 8', { action: 'window', value: '8' }, [{ role: 'value', source: '8' }]],
    ['现在是 RPN', { action: 'mode', target: 'RPN' }, [{ role: 'target', source: 'RPN' }]],
  ] as const) {
    const facts = readInterpretation({ kind: 'tool_calls', calls: [{
      name: 'interpret_request', id: 'model', arguments: {
        route: 'calculator', entities, constraints: [],
        goals: [{ source: original, goal: '执行 ' + step.action, terms: [step.action], dependsOn: [] }],
      },
    }] }, original);
    assert.ok(facts);
    assert.throws(() => planSchema(original, facts).parse({ steps: [step] }), /原题|缺少/, original);
  }
});
