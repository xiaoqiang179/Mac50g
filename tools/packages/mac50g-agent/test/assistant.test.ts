import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runAssistant, searchManual } from '../src/assistant.js';
import type { AgentEvent } from '../src/events.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';
import { interpretation } from './interpret-fixture.js';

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
  const intent = '如何更换记忆电池？';
  const { model, requests } = provider([
    interpretation(intent, 'manual'),
    { kind: 'final', text: '见手册 1-2。' },
  ]);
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
  assert.deepEqual(requests.map(({ tools }) => tools.map(tool => tool.name)), [['interpret_request'], []]);
  assert.match(String(requests[1].messages[0].content), /hp50g-users-guide-en\.pdf/);
  assert.ok(events.some((event) => event.type === 'tool_result' && event.name === 'search_hp50g_manual'));
  assert.ok(!events.some((event) => event.type === 'evidence'));
});

test('意图理解阶段的模型输出不显示，手册回答保留流式事件和同一个取消信号', async () => {
  const intent = '解释 ENTER';
  const deltas: string[] = [];
  const signal = new AbortController().signal;
  let round = 0;
  await runAssistant({
    intent, signal, options: { timeoutMs: Infinity },
    provider: {
      name: 'stream', listModels: async () => [],
      async complete(request) {
        assert.equal(request.signal, signal);
        const first = round++ === 0;
        const text = first ? '理解请求' : '说明';
        request.callbacks?.onReasoningDelta?.('思考' + text);
        request.callbacks?.onTextDelta?.(text);
        return first ? interpretation(intent, 'manual') : { kind: 'final', text };
      },
    },
    lookupManual: async (_, lookupSignal) => {
      assert.equal(lookupSignal, signal);
      return { mode: 'keyword', results: [] };
    },
    openCalculator: async () => { throw new Error('不应操作计算器'); },
    onEvent(event) {
      if (event.type === 'reasoning_delta' || event.type === 'answer_delta') deltas.push(event.text);
    },
  });
  assert.deepEqual(deltas, ['思考说明', '说明']);
});

test('明确请求计算时先提供 SQLite 步骤，再进入按键流程', async () => {
  const intent = '用 HP 50g 输入 2';
  const { model, requests } = provider([
    interpretation(intent),
    { kind: 'tool_calls', calls: [{ id: 'op', name: 'press_keys', arguments: { keys: ['two'] } }] },
    { kind: 'final', text: '2' },
  ]);
  const calls: string[] = [];
  const mcp: MCPToolHandle = {
    listTools: async () => [{ name: 'press_keys' }],
    callTool: async (name, args) => {
      calls.push(name);
      if (name === 'press_keys') return { accepted: args.keys };
      if (name === 'lock_input') return { token: 'test', locked: true };
      if (name === 'read_display_text') return { available: true, text: '2' };
      return {};
    },
    close: async () => {},
  };
  const result = await runAssistant({
    provider: model, intent, openCalculator: async () => mcp,
    lookupManual: async (query) => {
      assert.equal(query, intent);
      return { mode: 'keyword', results: [{
        source: 'hp50g-users-guide-en.pdf', page: 42, printed_page: '1-13', start_line: null,
        kind: 'text', text: '按数字键输入，按 ENTER 提交。',
      }] };
    },
    options: { settleMs: 0 },
  });
  assert.deepEqual(requests[0].tools.map(tool => tool.name), ['interpret_request']);
  assert.match(String(requests[1].messages[0].content), /SQLite 操作手册片段[\s\S]*按数字键输入/);
  assert.match(String(requests[1].messages[0].content), /任务开始前的计算器状态/);
  assert.deepEqual(requests[1].tools.map(({ name }) => name), ['press_keys', 'search_hp50g_manual', 'prepare_calculator']);
  assert.deepEqual(result.keys, ['two']);
  assert.deepEqual(calls, [
    'lock_input',
    'get_capabilities',
    'cancel', 'read_display_text', 'get_status',
    'press_keys', 'read_display_text', 'read_stack',
    'cancel', 'unlock_input',
  ]);
});

test('首轮只提供意图结构，动作措辞不能让手册分支获得设备权限', async () => {
  const intent = '帮我将计算器设置为 alg 模式';
  const { model, requests } = provider([
    interpretation(intent, 'manual'),
    { kind: 'final', text: '说明。' },
  ]);
  const result = await runAssistant({
    provider: model,
    intent,
    openCalculator: async () => { throw new Error('不应连接计算器'); },
    lookupManual: async () => ({ mode: 'keyword', results: [] }),
  });
  assert.deepEqual(requests[0].messages, [{ role: 'user', content: intent }]);
  assert.deepEqual(requests[0].tools.map(tool => tool.name), ['interpret_request']);
  const schema = requests[0].tools[0].inputSchema;
  assert.equal(schema?.type, 'object');
  assert.deepEqual(Object.keys(schema?.properties ?? {}).sort(), ['constraints', 'delegations', 'entities', 'goals', 'questions', 'route']);
  assert.deepEqual(requests[1].tools, []);
  assert.equal(result.answer, '说明。');
  assert.deepEqual(result.keys, []);
});

test('manual 手册查询同时合并摘要库与 PDF 库', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mac50g-search-'));
  const previous = process.env.MAC50G_PDF_KNOWLEDGE_DB;
  try {
    delete process.env.MAC50G_PDF_KNOWLEDGE_DB;
    await mkdir(join(root, 'knowledge-base', 'local'), { recursive: true });
    await writeFile(join(root, 'knowledge-base', 'hp50g.sqlite'), '');
    await writeFile(join(root, 'knowledge-base', 'local', 'manuals.sqlite'), '');
    const fakeScript = [
      'import json, os, sys',
      'args = sys.argv[1:]',
      "db = args[args.index('--db') + 1]",
      "source = 'summary' if os.path.basename(db) == 'hp50g.sqlite' else 'pdf'",
      "print(json.dumps({'mode': 'keyword', 'results': [{'source': source, 'page': None, 'printed_page': None, 'start_line': None, 'kind': 'text', 'text': source}]}))",
    ].join('\n');
    await writeFile(join(root, 'knowledge-base', 'build-pdf.py'), fakeScript);
    const result = await searchManual('如何切换到 ALG 模式', join(root, 'skills'));
    assert.deepEqual(result.results.map((item) => item.source), ['summary', 'pdf']);
  } finally {
    if (previous === undefined) delete process.env.MAC50G_PDF_KNOWLEDGE_DB;
    else process.env.MAC50G_PDF_KNOWLEDGE_DB = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('手册和计算请求分别选择回答语言，省略时沿用中文', async () => {
  async function check(route: 'manual' | 'calculator', language?: 'zh-Hans' | 'en') {
    const { model, requests } = provider([
      interpretation('2', route),
      { kind: 'final', text: '2' },
    ]);
    const events: AgentEvent[] = [];
    const result = await runAssistant({
      language, provider: model, intent: '2',
      openCalculator: async () => ({
        listTools: async () => [],
        callTool: async name => {
          if (name === 'lock_input') return { token: 'test', locked: true };
          if (name === 'read_display_text') return { available: true, text: '2' };
          return {};
        },
        close: async () => {},
      }),
      lookupManual: async () => ({ mode: 'keyword', results: [] }),
      options: { settleMs: 0 },
      onEvent: event => events.push(event),
    });
    assert.equal(result.answer, '2');
    assert.match(String(requests[1].system), language === 'en'
      ? /Answer in English unless the user explicitly requests another language/
      : /默认使用简体中文回答/);
    const first = events.find(event => event.type === 'status');
    assert.equal(first?.code, route === 'manual' ? 'manual' : 'connecting');
    assert.match(first!.message, language === 'en' ? /^(Searching|Connecting)/ : /^正在/);
  }
  await Promise.all((['manual', 'calculator'] as const).flatMap(route =>
    (['en', 'zh-Hans', undefined] as const).map(language => check(route, language))));
});
