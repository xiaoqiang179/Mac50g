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
