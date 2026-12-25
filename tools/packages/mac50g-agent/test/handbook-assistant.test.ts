import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { assembleHandbook, embeddingModel, emptyHandbook, handbookFormat } from '../src/handbook-content.js';
import type { LLMProvider } from '../src/providers/provider.js';
import { interpretation } from './interpret-fixture.js';

const intent = '读一下当前栈顶';
const unused = async (): Promise<never> => assert.fail('不应有额外的检索、模型请求或设备连接');
const provider = { name: 'test', complete: unused, listModels: unused };
const context = assembleHandbook({
  format: handbookFormat, model: embeddingModel, mode: 'vector', fallback: null,
  results: [{ id: 'G1', book: 'Guide', bookId: 'guide', pdf: '/private/guide.pdf', startPage: 3, endPage: 4,
    original: 'Sample only: 99 PR1', images: [
      { kind: 'figure', imageId: 'figure1', page: 4, ordinal: 1, bytes: 3 },
    ] }],
}, () => Buffer.from('png'));

const options: AssistantParams = {
  intent, provider, lookupManual: unused, lookupHandbook: async () => context,
  openCalculator: unused, options: { autoPrepare: false, settleMs: 0, vision: false },
};

type Request = Parameters<LLMProvider['complete']>[0];

function checkRequest({ messages, system }: Request) {
  assert.match(system, /不能用作用户原话/);
  const attached = messages.filter(m => m.role === 'user' && Array.isArray(m.content));
  assert.equal(attached.length, 1);
  const [user] = attached;
  assert.ok(user.role === 'user' && Array.isArray(user.content));
  assert.match(JSON.stringify(user.content[0]), new RegExp(intent));
  assert.deepEqual(user.content.slice(1), context.parts);
  assert.equal(JSON.stringify(messages).split('Sample only').length, 2);
}

test('首轮理解、执行和读回共用一次检索，图文仅随本轮请求发送，事件和日志只保留摘要', async t => {
  const logs: unknown[] = [];
  const lookup = t.mock.fn(async (query: string) => {
    assert.equal(query, intent);
    return context;
  });
  let calls = 0;
  const history = [{ role: 'user' as const, content: '上一题' }, { role: 'assistant' as const, content: '答复' }];
  const result = await runAssistant({
    ...options, history, lookupHandbook: lookup,
    onEvent: e => logs.push(e),
    log: { file: '', runId: '', flush: async () => {}, write: (type, data) => logs.push({ type, data }) },
    provider: { ...provider, async complete(request) {
      checkRequest(request);
      calls++;
      if (calls === 1) return interpretation(intent);
      assert.equal(request.messages[0].content, '上一题');
      if (calls === 2) return { kind: 'tool_calls', calls: [{ name: 'read_stack', arguments: { level: 1 }, id: 'top' }] };
      return { kind: 'final', text: '栈顶为 2' };
    } },
    openCalculator: async () => ({
      close: async () => {}, listTools: async () => [{ name: 'read_stack' }, { name: 'read_display_text' }],
      async callTool(name) {
        if (name === 'lock_input') return { token: 'lock' };
        if (name === 'unlock_input' || name === 'get_capabilities') return {};
        if (name === 'get_status') return { stackDepth: 1, cpuIdle: true, keyboardPending: false };
        if (name === 'read_display_text') return { available: true, text: '1: 2' };
        assert.equal(name, 'read_stack');
        return { available: true, depth: 1, objectType: 'real', text: '2' };
      },
    }),
  });
  assert.equal(calls, 3);
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(result.toolCallCount, 2);
  assert.deepEqual(result.keys, []);
  assert.match(JSON.stringify(logs), /figure1/);
  assert.doesNotMatch(JSON.stringify(logs), /Sample only|cG5n|private\/guide/);
});

test('缺原文库时保留旧检索入口，原文库零命中时不混用其他版本', async t => {
  for (const missing of [true, false]) {
    const lookup = t.mock.fn(async () => ({ mode: 'keyword' as const, results: [] }));
    const empty = emptyHandbook([missing ? 'db_missing' : 'no_hits']);
    if (!missing) empty.summary.mode = 'text';
    let calls = 0;
    await runAssistant({
      ...options, lookupHandbook: async () => empty, lookupManual: lookup,
      provider: { ...provider, async complete({ messages }) {
        assert.equal(typeof messages.at(-1)?.content, 'string');
        if (!calls++) return interpretation(intent);
        return { kind: 'final', text: '无法确认' };
      } },
      openCalculator: async () => ({
        close: async () => {}, listTools: async () => [],
        callTool: async name => name === 'lock_input' ? { token: 'lock' } : {},
      }),
    });
    assert.equal(lookup.mock.callCount(), Number(missing));
    assert.equal(calls, 2);
  }
});

test('用户取消检索时记录终止原因，不等待编码器返回或开始推理', async () => {
  const controller = new AbortController();
  const events: unknown[] = [];
  await assert.rejects(runAssistant({
    ...options, signal: controller.signal, onEvent: event => events.push(event),
    lookupHandbook: async (_, signal) => {
      assert.ok(signal);
      queueMicrotask(() => controller.abort());
      return new Promise(() => {});
    },
  }), { name: 'AbortError' });
  assert.match(JSON.stringify(events), /"issues":\["cancelled"\]/);
});

test('附图与 LCD 偏好分开校验，纯文本模型在计费和连接前失败', async () => {
  const logs: string[] = [];
  await assert.rejects(runAssistant({
    ...options, provider: { ...provider, name: 'deepseek', model: 'deepseek-v4-pro' },
    log: { file: '', runId: '', flush: async () => {}, write: type => logs.push(type) },
  }), { code: 'unsupported_vision_model' });
  assert.ok(!logs.includes('model_request'));
});

test('显式本地命令和关闭检索的实验不读取原文', async () => {
  await runAssistant({ ...options, intent: '/manual TEST', lookupHandbook: unused });
  for (const variant of ['react', 'no-rag'] as const) {
    await runAssistant({ ...options, options: { variant }, lookupHandbook: unused,
      provider: { ...provider, complete: async () => interpretation(intent, 'manual') } });
  }
});

test('旧规划器可查阅本轮资料，但不能把手册示例的数值填入原题', async () => {
  const source = '求 X^2 的有向面积，下限 0，上限 2';
  const tools: string[] = [];
  const result = await runAssistant({
    ...options, intent: source,
    provider: { ...provider, async complete({ messages, tools: available }) {
      const name = available[0].name;
      tools.push(name);
      const content = messages[0].content;
      assert.ok(Array.isArray(content));
      assert.deepEqual(content.slice(1), context.parts);
      const args = name === 'interpret_request' ? {
        route: 'calculator', goals: [{ source, goal: '计算积分', terms: ['integral'], dependsOn: [] }],
        entities: [{ role: 'expression', source: 'X^2' }, { role: 'lower', source: '0' }, { role: 'upper', source: '2' }],
        constraints: [],
      } : { steps: [{ action: 'integral', expression: 'X^2', lower: '0', upper: '99' }] };
      return { kind: 'tool_calls', calls: [{ id: name, name, arguments: args }] };
    } },
  });
  assert.deepEqual(tools, ['interpret_request', 'execute_plan']);
  assert.deepEqual(result.keys, []);
  assert.equal(result.verified, false);
});
