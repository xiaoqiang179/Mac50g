import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { assembleHandbook, embeddingModel, emptyHandbook, handbookFormat } from '../src/handbook-content.js';
import type { LLMProvider } from '../src/providers/provider.js';
import { fixture } from './sequence-host.js';
import { idle } from './sequence-sample.js';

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
  intent, provider, sequenceReview: { confirm: unused }, lookupHandbook: async () => context,
  openCalculator: unused, options: { vision: false },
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

test('序列读屏和结果核对共用一次检索，图文仅随本轮请求发送，事件和日志只保留摘要', async t => {
  const logs: unknown[] = [];
  const lookup = t.mock.fn(async (query: string) => {
    assert.equal(query, intent);
    return context;
  });
  const f = await fixture();
  f.transport.handle = async (name, args, signal) => name === 'get_status'
    ? { ...idle(1), inputLocked: false } : f.serve(name, args, signal);
  let calls = 0;
  const history = [{ role: 'user' as const, content: '上一题' }, { role: 'assistant' as const, content: '答复' }];
  const result = await runAssistant({
    ...options, history, lookupHandbook: lookup,
    onEvent: e => logs.push(e),
    log: { file: '', runId: '', flush: async () => {}, write: (type, data) => logs.push({ type, data }) },
    provider: { ...provider, async complete(request) {
      checkRequest(request);
      // 被动读屏后只能依据当前现场答复，不能改用旧任务的复盘作为证据。
      assert.equal(request.tools.some(t => t.name === 'read_recap'), calls === 0);
      calls++;
      assert.match(JSON.stringify(request.messages[0]), /上一题/);
      if (calls === 1) return { kind: 'tool_calls', calls: [{ name: 'read_calculator', arguments: {}, id: 'read' }] };
      return { kind: 'tool_calls', calls: [{ name: 'finish_task', arguments: { values: ['7'], prints: 0 }, id: 'done' }] };
    } },
    openCalculator: async () => f.context.mcp,
  });
  assert.equal(calls, 2);
  assert.equal(result.status, 'readback');
  assert.equal(result.answer, '7');
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(result.toolCallCount, 2);
  assert.deepEqual(result.keys, []);
  assert.ok(f.log.every(c => c.name === 'get_status' || c.name === 'read_stack_snapshot'));
  assert.match(JSON.stringify(logs), /figure1/);
  assert.doesNotMatch(JSON.stringify(logs), /Sample only|cG5n|private\/guide/);
});

test('缺原文库或零命中时按原请求进入序列，不向模型开放检索或设备工具', async () => {
  for (const missing of [true, false]) {
    const empty = emptyHandbook([missing ? 'db_missing' : 'no_hits']);
    if (!missing) empty.summary.mode = 'text';
    const result = await runAssistant({
      ...options, lookupHandbook: async () => empty,
      provider: { ...provider, async complete({ messages, tools }) {
        assert.deepEqual(messages, [{ role: 'user', content: intent }]);
        assert.ok(!tools.some(t => t.name === 'search_hp50g_manual' || t.name === 'press_keys'));
        return { kind: 'tool_calls', calls: [{ name: 'ask_user', id: 'ask', arguments: { question: '读哪一层？' } }] };
      } },
    });
    assert.equal(result.status, 'awaiting_confirmation');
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

test('本地取消、复盘和缺少检查点的续做不读取原文', async () => {
  for (const intent of ['/cancel', '/recap', '/resume']) {
    await runAssistant({ ...options, intent, lookupHandbook: unused });
  }
});
