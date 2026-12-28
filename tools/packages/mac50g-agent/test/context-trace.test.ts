import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import type { ConversationLog } from '../src/conversation-log.js';
import { traceModel } from '../src/context-trace.js';
import { emptyHandbook } from '../src/handbook-content.js';
import { createProvider } from '../src/providers/factory.js';
import type { ConversationMessage } from '../src/providers/provider.js';
import { requestModel } from '../src/run-steps.js';

function capture() {
  const events: Record<string, any>[] = [];
  const log: ConversationLog = {
    trace: true, runId: 'mock', file: '', async flush() {},
    write(type, data) { events.push({ type, ...data }); },
  };
  return { events, log };
}

const prompt = {
  system: '设备协议',
  messages: [{ role: 'user', content: '本轮' }] as ConversationMessage[],
  tools: [{ name: 'read_calculator', inputSchema: { type: 'object', properties: {} } }],
};

for (const name of ['claude', 'deepseek', 'openai'] as const) {
  test(`${name} sends English instructions and original conversation before choosing any retrieval`, async () => {
    const sent: Request[] = [];
    const provider = createProvider(name, {
      apiKey: 'test-credential', baseURL: 'https://offline.invalid',
      fetch: async (url, init) => {
        sent.push(new Request(url, init));
        return new Response('{}', { status: 400 });
      },
    });
    const unused = async (): Promise<never> => assert.fail('Unexpected device access');
    for (const language of ['en', 'zh-Hans'] as const) {
      const result = await runAssistant({
        intent: '再读一次。', history: [{ role: 'user', content: '读栈顶。' }, { role: 'assistant', content: '结果是 2。' }],
        language, provider, lookupHandbook: async () => assert.fail('No lookup was requested'),
        openCalculator: unused, sequenceReview: { confirm: unused },
      });
      assert.equal(result.status, 'rejected');
      assert.deepEqual(result.keys, []);
    }
    assert.equal(sent.length, 2);
    const [en, zh] = await Promise.all(sent.map(async request => {
      const body = JSON.parse(await request.text());
      const system = name === 'claude' ? body.system[0].text : body.messages[0].content;
      assert.doesNotMatch(JSON.stringify([body.system, body.tools, ...body.messages.slice(0, -1)]), /\p{Script=Han}/u);
      assert.match(JSON.stringify(body.tools), /execute_sequence/);
      assert.match(JSON.stringify(body.tools), /search_manual/);
      const user = body.messages.at(-1);
      assert.equal(user.role, 'user');
      const original = 'Recent conversation:\nUser: 读栈顶。\nAssistant: 结果是 2。\n\nCurrent request: 再读一次。';
      if (Array.isArray(user.content)) assert.deepEqual(user.content, [{ type: 'text', text: original }]);
      else assert.equal(user.content, original);
      return { system, tools: body.tools };
    }));
    assert.match(en.system, /Answer in English/);
    assert.match(zh.system, /Answer in Simplified Chinese/);
    assert.equal(zh.system, en.system.replace('Answer in English', 'Answer in Simplified Chinese'));
    assert.deepEqual(zh.tools, en.tools);
  });

  test(`${name} separates initial, assembled, and outbound SDK inputs and preserves evidence on transport failure`, async () => {
    const { events, log } = capture();
    const sent: Record<string, any>[] = [];
    const provider = createProvider(name, {
      apiKey: 'test-credential', baseURL: 'https://private-endpoint.invalid',
      fetch: async (url, init) => {
        sent.push(await new Request(url, init).json() as Record<string, unknown>);
        return new Response('{"error":{"message":"offline"}}', { status: 400 });
      },
    });
    const handbook = emptyHandbook();
    handbook.parts.push({ type: 'text', text: '原文' }, { type: 'image', mediaType: 'image/png', data: 'AAAA' });
    const messages: ConversationMessage[] = [
      { role: 'user', content: '历史' }, ...prompt.messages,
      { role: 'assistant', content: '', toolCalls: [{ id: 'book', name: 'search_manual', arguments: { query: 'RPN' } }] },
      { role: 'tool_result', toolCallId: 'book', name: 'search_manual', content: handbook.parts },
      { role: 'assistant', content: '', toolCalls: [{ id: 'x', name: 'read_calculator', arguments: {} }],
        replay: { reasoningContent: 'private-reasoning' } },
      { role: 'tool_result', toolCallId: 'x', name: 'read_calculator', content: [
        { type: 'text', text: '123' }, { type: 'image', mediaType: 'image/png', data: 'AQID' },
      ] },
    ];
    await assert.rejects(requestModel({ provider, log }, { phase: 'agent', iteration: 2, recovery: true },
      { ...prompt, messages, userIndex: 1 }));
    assert.equal(sent.length, 1);
    assert.deepEqual(events.map(e => e.type), ['model_request', 'model_context', 'model_outbound', 'model_error']);
    const [request, context, wire] = events;
    assert.equal(request.messages[1].content, '本轮');
    assert.equal(context.userIndex, 1);
    assert.equal(context.messages[1].content, '本轮');
    assert.deepEqual(context.messages[3].content, handbook.parts);
    assert.equal(context.messages[3].toolCallId, 'book');
    assert.deepEqual(context.tools, prompt.tools);
    assert.deepEqual([wire.phase, wire.iteration, wire.recovery, wire.attempt], ['agent', 2, true, 1]);
    assert.equal(wire.model, sent[0].model);
    assert.deepEqual(wire.tools, sent[0].tools);
    assert.deepEqual(wire.system, sent[0].system);
    assert.deepEqual(wire.thinking, sent[0].thinking);
    assert.deepEqual(wire.reasoning_effort, sent[0].reasoning_effort);
    if (name === 'deepseek') {
      const assistant = sent[0].messages.findLast((m: ConversationMessage) => m.role === 'assistant');
      assert.equal(assistant.reasoning_content, 'private-reasoning');
      delete assistant.reasoning_content;
    }
    assert.deepEqual(wire.messages, sent[0].messages);
    const encoded = JSON.stringify(wire.messages);
    assert.ok(encoded.includes('原文') && encoded.includes('AAAA') && encoded.includes('AQID'));
    if (name !== 'claude') {
      assert.match(encoded, /Manual figure \(book\)/);
      assert.match(encoded, /LCD \(x\)/);
    }
    assert.doesNotMatch(JSON.stringify([context, wire]), /test-credential|private-endpoint|private-reasoning/);
  });
}

test('Debug views omit reasoning signatures and hidden blocks and leave unreadable request bodies missing', () => {
  const { log, events } = capture();
  const observe = traceModel(log, { phase: 'agent', iteration: 1 }, prompt, 0)!;
  observe(JSON.stringify({
    metadata: { outside: 'private-meta' }, thinking: { type: 'enabled' },
    messages: [{ role: 'assistant', content: [
      { type: 'thinking', thinking: 'private-content', signature: 'private-signature' },
      { type: 'redacted_thinking', data: 'private-data' },
      { type: 'text', text: '可见' },
    ] }],
  }));
  observe(undefined);
  observe('not JSON');
  assert.doesNotMatch(JSON.stringify(events), /private-/);
  assert.equal(events[1].messages[0].content[2].text, '可见');
  assert.deepEqual(events[1].thinking, { type: 'enabled' });
  assert.deepEqual(events.slice(2).map(e => [e.attempt, e.issue, e.messages]), [
    [2, 'body_unavailable', undefined], [3, 'invalid_body', undefined],
  ]);
});

test('Responses traces distinguish public reasoning settings from private replay and keep tool-owned images', () => {
  const { log, events } = capture();
  const observe = traceModel(log, { phase: 'agent', iteration: 2 }, prompt, 0)!;
  const output = { type: 'function_call_output', call_id: 'c1', output: [
    { type: 'input_text', text: '123' }, { type: 'input_image', image_url: 'data:image/png;base64,AQID' },
  ] };
  const input = [
    { role: 'user', content: [{ type: 'input_text', text: 'Read the screen.' }] },
    { type: 'reasoning', id: 'private-id', encrypted_content: 'private-data', summary: ['private-summary'] },
    { type: 'reasoning', content: [{ type: 'reasoning_text', text: 'private-reasoning' }] },
    { type: 'function_call', name: 'read_calculator', arguments: '{}', call_id: 'c1' }, output,
  ];
  const tools = [{ type: 'function', name: 'read_calculator', parameters: { type: 'object', properties: {} } }];
  observe(JSON.stringify({ model: 'sample', instructions: 'system', input, tools, stream: true, store: false,
    reasoning: { effort: 'high', content: 'private-content' }, max_output_tokens: 16384,
    parallel_tool_calls: false, previous_response_id: 'private-response', metadata: { credential: 'private-meta' } }));
  const wire = events[1];
  assert.deepEqual(wire.input, [input[0], { type: 'reasoning', omitted: true }, { type: 'reasoning', omitted: true },
    input[3], output]);
  assert.deepEqual(wire.reasoning, { effort: 'high' });
  assert.equal(wire.instructions, 'system');
  assert.equal(wire.max_output_tokens, 16384);
  assert.equal(wire.parallel_tool_calls, false);
  assert.equal(wire.store, false);
  assert.deepEqual(wire.tools, tools);
  assert.equal(wire.messages, undefined);
  assert.doesNotMatch(JSON.stringify(events), /private-/);
});

test('Private replay reaches the provider and caller without reaching either log observer', async () => {
  for (const trace of [true, false]) {
    const { log, events } = capture();
    const replay = { reasoningContent: 'private-reasoning' };
    const messages: ConversationMessage[] = [...prompt.messages, { role: 'assistant', content: 'ok', toolCalls: [], replay }];
    const result = await requestModel({
      log: { ...log, trace },
      provider: { name: 'fake', async listModels() { return []; }, async complete(request) {
        assert.deepEqual(request.messages, messages);
        return { kind: 'final', text: 'done', replay };
      } },
    }, { phase: 'agent', iteration: 2 }, { ...prompt, messages });
    assert.deepEqual(result.response.replay, replay);
    assert.equal(events.at(-1)?.response.text, 'done');
    assert.doesNotMatch(JSON.stringify(events), /private-|replay/);
  }
});

test('Concurrent calls isolate observers and preserve model traffic despite observer edits or exceptions', async () => {
  const sent: string[] = [];
  const provider = createProvider('deepseek', { apiKey: 'test', baseURL: 'https://offline.invalid', fetch: async (_, init) => {
    sent.push(JSON.parse(String(init?.body)).messages.at(-1).content);
    const data = { choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] };
    return new Response('data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } });
  } });
  await Promise.all(['甲', '乙'].map(async content => {
    const { log, events } = capture();
    const write = log.write;
    log.write = (type, data) => {
      write(type, data);
      if (type === 'model_context') {
        data!.tools = [];
        (data!.messages as ConversationMessage[])[0].content = '篡改';
        throw Error('context');
      }
      if (type === 'model_outbound') throw Error('outbound');
    };
    const result = await requestModel({ provider, log }, { phase: 'agent', iteration: 1 },
      { ...prompt, messages: [{ role: 'user', content }] });
    assert.equal(result.response.kind, 'final');
    const wire = events.filter(e => e.type === 'model_outbound');
    assert.equal(wire.length, 1);
    assert.equal(wire[0].messages.at(-1).content, content);
    assert.equal(wire[0].tools.length, 1);
  }));
  assert.deepEqual(sent.sort(), ['甲', '乙'].sort());
});

test('Local rejection emits no outbound event and summary observers receive no context', async () => {
  const { events, log } = capture();
  const provider = createProvider('deepseek', {
    model: 'new-model', apiKey: 'test', maxOutputTokens: 0, fetch: async () => assert.fail('No request should be sent'),
  });
  assert.equal(traceModel({ ...log, trace: false }, { phase: 'agent', iteration: 1 }, prompt, 0), undefined);
  const handbook = emptyHandbook();
  handbook.parts.push({ type: 'image', mediaType: 'image/png', data: 'AQID' });
  const messages: ConversationMessage[] = [...prompt.messages,
    { role: 'assistant', content: '', toolCalls: [{ id: 'book', name: 'search_manual', arguments: { query: 'RPN' } }] },
    { role: 'tool_result', toolCallId: 'book', name: 'search_manual', content: handbook.parts },
  ];
  await assert.rejects(requestModel({ log, provider }, { phase: 'agent', iteration: 2 }, { ...prompt, messages }),
    { code: 'model_request_failed' });
  assert.deepEqual(events.map(e => e.type), ['model_request', 'model_context', 'model_error']);
});
