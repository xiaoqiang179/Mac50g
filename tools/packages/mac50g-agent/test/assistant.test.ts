import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAssistant } from '../src/assistant.js';
import type { AgentEvent } from '../src/events.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';

function provider(responses: LLMResponse[]) {
  const requests: Parameters<LLMProvider['complete']>[0][] = [];
  const model: LLMProvider = {
    name: 'fake',
    listModels: async () => [],
    complete: async (request) => {
      requests.push(request);
      const response = responses.shift();
      assert.ok(response);
      return response;
    },
  };
  return { model, requests };
}

test('维修说明直接查手册并引用来源，不打开计算器', async () => {
  const { model, requests } = provider([
    { kind: 'final', text: 'manual' },
    { kind: 'final', text: '见手册 1-2。' },
  ]);
  const intent = '如何更换记忆电池？';
  const events: AgentEvent[] = [];
  const result = await runAssistant({
    provider: model, intent,
    openCalculator: async () => { throw new Error('不能连接计算器'); },
    lookupManual: async (query) => {
      assert.equal(query, intent);
      return { mode: 'keyword', results: [{
        source: 'hp50g-users-guide-en.pdf', page: 31, printed_page: '1-2', start_line: null,
        kind: 'text', text: 'backup battery CR2032',
      }] };
    },
    onEvent: (event) => events.push(event),
  });
  assert.equal(result.answer, '见手册 1-2。');
  assert.deepEqual(result.keys, []);
  assert.equal(result.verified, false);
  assert.equal(result.toolCallCount, 1);
  assert.deepEqual(requests.map(({ tools }) => tools), [[], []]);
  assert.match(String(requests[1].messages[0].content), /hp50g-users-guide-en\.pdf/);
  assert.ok(events.some((event) => event.type === 'tool_result' && event.name === 'search_hp50g_manual'));
  assert.ok(!events.some((event) => event.type === 'evidence'));
});

test('明确请求计算时先提供 SQLite 步骤，再进入按键流程', async () => {
  const { model, requests } = provider([
    { kind: 'final', text: 'calculator' },
    { kind: 'tool_calls', calls: [{ id: 'op', name: 'press_keys', arguments: { keys: ['two'] } }] },
    { kind: 'final', text: '2' },
  ]);
  const calls: string[] = [];
  const mcp: MCPToolHandle = {
    listTools: async () => [{ name: 'press_keys' }],
    callTool: async (name) => {
      calls.push(name);
      if (name === 'read_display_text') return { available: true, text: '2' };
      return {};
    },
    close: async () => {},
  };
  const result = await runAssistant({
    provider: model, intent: '用 HP 50g 输入 2', openCalculator: async () => mcp,
    lookupManual: async (query) => {
      assert.equal(query, '用 HP 50g 输入 2');
      return { mode: 'keyword', results: [{
        source: 'hp50g-users-guide-en.pdf', page: 42, printed_page: '1-13', start_line: null,
        kind: 'text', text: '按数字键输入，按 ENTER 提交。',
      }] };
    },
    options: { settleMs: 0 },
  });
  assert.match(String(requests[1].messages[0].content), /SQLite 操作手册片段[\s\S]*按数字键输入/);
  assert.match(String(requests[1].messages[0].content), /任务开始前的计算器状态/);
  assert.deepEqual(requests[1].tools.map(({ name }) => name), ['press_keys', 'search_hp50g_manual', 'prepare_calculator']);
  assert.deepEqual(result.keys, ['two']);
  assert.deepEqual(calls, [
    'get_capabilities',
    'cancel', 'press_keys', 'press_keys', 'hold_key', 'press_keys', 'hold_key', 'read_display_text', 'get_status',
    'press_keys', 'read_display_text', 'read_stack',
  ]);
});
