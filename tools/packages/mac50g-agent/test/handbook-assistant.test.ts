import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { assembleHandbook, embeddingModel, emptyHandbook, handbookFormat } from '../src/handbook-content.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';
import { ModelError } from '../src/providers/models.js';
import { answerText, fixture } from './sequence-host.js';
import { idle } from './sequence-sample.js';

const intent = '读一下当前栈顶';
const unused = async (): Promise<never> => assert.fail('Unexpected lookup, model request, or device connection');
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

const lookupCall: LLMResponse = {
  kind: 'tool_calls', calls: [{ name: 'search_manual', id: 'source', arguments: { query: 'RPN stack' } }],
};

function checkRequest({ messages, tools }: Request, first: boolean) {
  assert.equal(messages[0].role, 'user');
  assert.match(JSON.stringify(messages[0].content), new RegExp(intent));
  assert.doesNotMatch(JSON.stringify(messages[0]), /Sample only|cG5n/);
  if (first) {
    assert.equal(messages.length, 1);
    assert.ok(tools.some(t => t.name === 'search_manual'));
    return;
  }
  const result = messages.find(m => m.role === 'tool_result' && m.name === 'search_manual');
  assert.ok(result?.role === 'tool_result' && Array.isArray(result.content));
  assert.equal(result.toolCallId, 'source');
  assert.deepEqual(result.content.slice(1), context.parts);
  assert.equal(JSON.stringify(messages).split('Sample only').length, 2);
}

test('A chosen lookup, passive read and answer keep one source exchange and expose only its summary', async t => {
  const logs: unknown[] = [];
  const lookup = t.mock.fn(async (query: string) => {
    assert.equal(query, 'RPN stack');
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
      checkRequest(request, calls === 0);
      // After a passive read, the model must use the current state. An
      // old task's recap cannot supply evidence.
      if (calls === 2) assert.ok(!request.tools.some(t => t.name === 'read_recap'));
      if (calls === 0) assert.equal(lookup.mock.callCount(), 0);
      calls++;
      assert.match(JSON.stringify(request.messages[0]), /上一题/);
      if (calls === 1) return lookupCall;
      if (calls === 2) return { kind: 'tool_calls', calls: [{ name: 'read_calculator', arguments: {}, id: 'read' }] };
      return answerText('栈顶为 7。');
    } },
    openCalculator: async () => f.context.mcp,
  });
  assert.equal(calls, 3);
  assert.equal(result.status, 'readback');
  assert.equal(result.answer, '栈顶为 7。');
  assert.equal(result.answerDelivered, true);
  assert.equal(result.verified, false);
  assert.equal(result.stack?.text, '7');
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(result.toolCallCount, 2);
  assert.deepEqual(result.keys, []);
  assert.ok(f.log.every(c => c.name === 'get_status' || c.name === 'read_stack_snapshot'));
  assert.match(JSON.stringify(logs), /figure1/);
  assert.doesNotMatch(JSON.stringify(logs), /Sample only|cG5n|private\/guide/);
});

test('Missing manuals or zero hits preserve the original request and allow clarification', async () => {
  for (const missing of [true, false]) {
    const empty = emptyHandbook([missing ? 'db_missing' : 'no_hits']);
    if (!missing) empty.summary.mode = 'text';
    const result = await runAssistant({
      ...options, lookupHandbook: async () => empty,
      provider: { ...provider, async complete({ messages, tools }) {
        assert.deepEqual(messages[0], { role: 'user', content: intent });
        if (messages.length === 1) return lookupCall;
        const last = messages.at(-1)!;
        assert.equal(last.role, 'tool_result');
        assert.ok(JSON.stringify(last).includes(empty.summary.issues[0]));
        assert.ok(!tools.some(t => t.name === 'search_hp50g_manual' || t.name === 'press_keys'));
        return { kind: 'tool_calls', calls: [{ name: 'ask_user', id: 'ask', arguments: { question: '读哪一层？' } }] };
      } },
    });
    assert.equal(result.status, 'awaiting_confirmation');
  }
});

test('Cancelling a requested lookup stops before any follow-up inference', async () => {
  const controller = new AbortController();
  const events: unknown[] = [];
  let calls = 0;
  await assert.rejects(runAssistant({
    ...options, signal: controller.signal, onEvent: event => events.push(event),
    provider: { ...provider, async complete() { calls++; return lookupCall; } },
    lookupHandbook: async (_, signal) => {
      assert.ok(signal);
      queueMicrotask(() => controller.abort());
      return new Promise(() => {});
    },
  }), { reason: 'cancelled' });
  assert.equal(calls, 1);
  assert.match(JSON.stringify(events), /cancelled/);
  assert.doesNotMatch(JSON.stringify(events), /Sample only|cG5n/);
});

test('Check figures separately from LCD preferences and stop before sending them to a text-only model', async () => {
  const logs: string[] = [];
  let calls = 0;
  const result = await runAssistant({
    ...options, provider: { ...provider, name: 'deepseek', model: 'deepseek-v4-pro', async complete(request) {
      assert.equal(++calls, 1);
      assert.doesNotMatch(JSON.stringify(request.messages), /Sample only|cG5n/);
      return lookupCall;
    } },
    log: { file: '', runId: '', flush: async () => {}, write: type => logs.push(type) },
  });
  assert.equal(result.status, 'rejected');
  assert.equal(result.answer, new ModelError('unsupported_vision_model').localized());
  assert.equal(logs.filter(type => type === 'model_request').length, 1);
  assert.equal(calls, 1);
});

test('Local cancellation, recap, and resume without a checkpoint skip manual retrieval', async () => {
  for (const intent of ['/cancel', '/recap', '/resume']) {
    await runAssistant({ ...options, intent, lookupHandbook: unused });
  }
});
