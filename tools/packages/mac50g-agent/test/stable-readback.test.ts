import assert from 'node:assert/strict';
import test from 'node:test';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { readBack } from '../src/verify.js';

function host(callTool: MCPToolHandle['callTool']): MCPToolHandle {
  return { callTool, listTools: async () => [], close: async () => {} };
}

test('运算或绘图未结束时只报告等待中，不取临时栈', async () => {
  for (const keyboardPending of [true, false]) {
    const calls: string[] = [];
    const mcp = host(async name => {
      calls.push(name);
      return { keyboardPending, cpuIdle: keyboardPending };
    });
    assert.deepEqual(await readBack(mcp, 0, undefined, undefined, { timeoutMs: 0 }), { pending: true });
    assert.deepEqual(calls, ['get_status']);
  }
});

test('排空后丢弃旧帧和移动中的焦点，保留环境观测来源', async () => {
  let reads = 0;
  const mcp = host(async name => {
    if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, heldKeys: [] };
    if (name === 'read_display_text') return { available: true, text: 'RAD DEC R=',
      elements: [{ text: 'PV', selected: true, x: 4, y: Math.min(2, reads) }] };
    return { available: true, text: ++reads === 1 ? '123' : '42' };
  });
  const evidence = await readBack(mcp, 0);
  assert.equal(reads, 4);
  assert.equal(evidence.stack?.text, '42');
  assert.equal(evidence.environment?.modeSource, 'inferred');
  assert.equal(evidence.environment?.lcd?.focus?.y, 2);
});

test('无法确认状态或严重遮挡时不对外输出栈顶', async () => {
  for (const broken of [true, false]) {
    const mcp = host(async name => {
      if (name === 'get_status') return broken ? {} : { cpuIdle: true, keyboardPending: false };
      return { available: true, mainRegionUnrecognizedRatio: 1, text: '42' };
    });
    const evidence = await readBack(mcp, 0);
    assert.ok(evidence.readbackError);
    assert.equal(evidence.stack, undefined);
  }
});

test('宿主返回同一对象时 JSON 字段顺序不影响稳定判定', async () => {
  let reads = 0;
  const mcp = host(async name => {
    if (name === 'get_status') return { cpuIdle: true, keyboardPending: false };
    if (name === 'read_display_text') return { available: true, text: '1: 7' };
    return ++reads % 2 ? { available: true, text: '7' } : { text: '7', available: true };
  });
  const evidence = await readBack(mcp, 0, undefined, undefined, { timeoutMs: 500 });
  assert.equal(evidence.stack?.text, '7');
  assert.equal(reads, 2);
});

import { readSequenceSnapshot } from '../src/sequence/readback.js';
import { idle, integer, observe, read, sample } from './sequence-sample.js';

test('完整栈从原始对象解码，空栈、深栈和未知对象各自保留，LCD 与空软键独立返回', async () => {
  const empty = await observe(sample());
  assert.deepEqual(empty.stack, { depth: 0, levels: [] });
  assert.deepEqual(empty.frame?.display?.softkeys, ['EDIT', '', 'RCL', '', '', 'CLEAR']);
  const data = sample([...Array(255).fill(integer(5)), 'Dw8PDw8=']);
  const result = await observe(data);
  assert.equal(result.issue, undefined);
  assert.equal(result.frame?.lcd.data, data.display.pngBase64);
  assert.equal(result.frame?.display?.text, "RAD XYZ DEC R= 'X'\n{HOME}\n2:\n1: 999");
  assert.equal(result.stack?.depth, 256);
  assert.deepEqual(result.stack?.levels[254], { level: 255, type: 'integer', value: '5' });
  assert.deepEqual(result.stack?.levels[255], { level: 256, type: 'unknown', value: null });
  assert.equal(result.identities.length, 256);
});

test('同深换底层、未知对象换值、同字换帧和同内容换纸都必须重新稳定两次', async () => {
  const first = sample([integer(2), 'Dw8PDw8=']);
  const changes = [sample([integer(2), 'Dw8PDw4=']), sample([integer(2), integer(7)]),
    structuredClone(first), structuredClone(first)];
  changes[2].display.pixelsBase64 = Buffer.alloc(131 * 80, 1).toString('base64');
  changes[3].printer.paperID = 'new';
  for (const second of changes) {
    let reads = 0;
    const result = await read(async name => {
      if (name === 'get_status') return idle(2);
      assert.equal(name, 'read_stack_snapshot');
      return ++reads === 1 ? first : second;
    });
    assert.equal(reads, 3);
    assert.deepEqual(result, await observe(second));
  }
});

test('缺层、错号、非法半字节、截断和超限不能降级成部分成功或空栈', async () => {
  const original = sample([integer(1), integer(2), integer(3)]);
  const mutate: ((s: typeof original) => void)[] = [
    s => s.levels.splice(1, 1), s => s.levels.reverse(), s => s.levels[1].level = 1,
    s => s.levels[2].nibbleCount++, s => s.levels[0].nibblesBase64 = 'AA=',
    s => s.levels[0].nibblesBase64 = Buffer.alloc(12, 16).toString('base64'),
    s => s.available = false,
    s => { s.depth = 257; s.levels = sample(Array(257).fill(integer(1))).levels; },
    s => { s.levels[1].nibbleCount = 262144; s.levels[1].nibblesBase64 = Buffer.alloc(262144).toString('base64'); },
  ];
  for (const change of mutate) {
    const data = structuredClone(original);
    change(data);
    const result = await observe(data);
    assert.equal(result.issue, 'incomplete_stack');
    assert.equal(result.stack, null);
    assert.deepEqual(result.identities, []);
    assert.ok(result.frame?.display);
  }
});

test('弹窗和未提交命令保留本帧诊断，不采用临时栈，缺槽或无效像素不补写', async () => {
  // Q12 的错误框没有盖住状态栏、目录或第 1 层。
  for (const text of ['CALCULATOR MODES', "RAD XYZ DEC R= 'X'\n{HOME}\n1: 2\n42◄",
    "RAD XYZ DEC R= 'X'\n{HOME}\n)\n4: ! RANK Error:\n3: Bad Argument 73\n2: Type 3\n4 6\n0 1 1\n1: 0"]) {
    const s = sample([integer(3)]);
    s.display.text = text + '\n' + s.display.text.split('\n').at(-1);
    const observation = await observe(s);
    assert.equal(observation.issue, 'not_main_stack');
    assert.equal(observation.stack, null);
    assert.equal(observation.frame?.display?.text, text);
  }
  const partial = sample();
  partial.display.elements.splice(3, 1);
  assert.equal((await observe(partial)).frame?.display, null);
  partial.display.pixelsBase64 = Buffer.alloc(131 * 80, 2).toString('base64');
  assert.equal((await observe(partial)).frame, null);
  const nopaper = sample();
  nopaper.printer.available = false;
  const result = await observe(nopaper);
  assert.equal(result.issue, 'unavailable_paper');
  assert.deepEqual(result.stack, { depth: 0, levels: [] });
});

test('只接受紧邻的两次完整读回，忙、锁丢失、关机和前后深度不同都打断采样', async () => {
  const s = sample([integer(7)]);
  for (const change of [{ keyboardPending: true }, { heldKeys: ['enter'] }, { cpuIdle: false }, { stackDepth: 3 }]) {
    let statuses = 0, reads = 0;
    const result = await read(async name => {
      if (name === 'get_status') return { ...idle(1), ...(++statuses === 4 ? change : {}) };
      reads++;
      return s;
    });
    assert.equal(reads, 4);
    assert.equal(result.stack?.depth, 1);
  }
  for (const change of [{ inputLocked: false }, { shutdown: true }, { stackDepthValid: false }, { romLoaded: false }]) {
    let statuses = 0;
    const result = await read(async name => name === 'get_status' ? { ...idle(1), ...(++statuses === 4 ? change : {}) } : s);
    assert.equal(result.stack, null);
    assert.equal(result.frame, null);
  }
});

test('持续抖动、读回断线、超时和取消都不能套用上次栈或永久等待', async () => {
  let i = 0;
  const changing = await read(async name => name === 'get_status' ? idle(1) : sample([integer(1 + i++ % 2)]), 60);
  assert.equal(changing.stack, null);
  assert.equal(changing.issue, 'unstable_snapshot');
  const lost = await read(async () => { throw Error('断线'); });
  assert.equal(lost.issue, 'read_failed');
  const pending = () => new Promise<never>(() => {});
  const timer = setTimeout(() => {}, 600);
  try {
    assert.equal((await read(pending, 30)).stack, null);
    const controller = new AbortController();
    const task = readSequenceSnapshot({ callTool: pending }, { signal: controller.signal });
    controller.abort();
    await assert.rejects(task, { name: 'AbortError' });
  } finally { clearTimeout(timer); }
});

test('确认框仍露出第 1 层，编辑行光标熄灭，也不能当作主栈', async () => {
  const dialog = sample([integer(2)]);
  dialog.display.elements[4].text = 'CANCL';
  dialog.display.elements[5].text = 'OK';
  dialog.display.text = dialog.display.text.replace('F5: [空] | F6: CLEAR', 'F5: CANCL | F6: OK');
  assert.equal((await observe(dialog)).stack, null);
  const draft = sample([integer(3)]);
  const line = { x: 0, y: 64, height: 8, text: '42', selected: false };
  const withDraft = { ...draft, display: { ...draft.display, elements: [line, ...draft.display.elements] } };
  const result = await read(async name => name === 'get_status' ? idle(1) : withDraft);
  assert.equal(result.stack, null);
});

test('执行用快照核实每次读回的锁归属和设备身份，不能混入重载后的内容', async () => {
  const meta = { sessionID: 'A', model: 'HP50g', rom: '2.15', ownerVerified: true, modifiers: 0 };
  const data = sample([integer(2)]);
  for (const change of [{}, { sessionID: 'B' }, { rom: null }, { model: 'HP48GX' }, { ownerVerified: false },
    { modifiers: null }, { sessionID: undefined }]) {
    let i = 0;
    const observation = await readSequenceSnapshot(host(async name => name === 'get_status' ? idle(1) :
      { ...data, ...meta, ...(++i === 2 ? change : {}) }), { sessionID: 'A', intervalMs: 1 });
    if (!Object.keys(change).length) assert.deepEqual(observation.device, meta);
    else {
      assert.equal(observation.issue, 'device_changed');
      assert.deepEqual([observation.stack, observation.frame, observation.paper], [null, null, null]);
    }
  }
});

test('即使屏幕文字没有改变，修饰键变化也要重新取得稳定快照，旧宿主不得提供写入证明', async () => {
  const data = sample();
  let i = 0;
  const observation = await readSequenceSnapshot(host(async name => name === 'get_status' ? idle(0) :
    { ...data, sessionID: 'A', model: 'HP50g', rom: '2.15', ownerVerified: true, modifiers: ++i === 1 ? 0 : 4 }),
  { sessionID: 'A', intervalMs: 1 });
  assert.equal(i, 3);
  assert.equal(observation.device?.modifiers, 4);
  assert.equal((await observe(data)).device, undefined);
});
