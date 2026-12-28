import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProvider } from '../src/providers/factory.js';
import type { ConversationMessage, LLMProvider } from '../src/providers/provider.js';
import { modelMessages } from '../src/providers/messages.js';
import { runAssistant } from '../src/assistant.js';
import { traceModel } from '../src/context-trace.js';

const prompt = {
  system: 'Check the display.',
  messages: [{ role: 'user', content: 'Read the stack.' }],
  tools: [{ name: 'read_calculator', inputSchema: { type: 'object', properties: {} } }],
} satisfies Parameters<LLMProvider['complete']>[0];

const model = 'gpt-5.4-mini-2026-03-17';
const response = { id: 'resp_1', model, created_at: 1793084908 };
const created = { type: 'response.created', response };
const completed = { type: 'response.completed', response: {
  ...response, status: 'completed', usage: { input_tokens: 44, output_tokens: 17, total_tokens: 61 },
} };
const call = { type: 'function_call', id: 'fc_a', name: 'read_calculator', call_id: 'call_a', arguments: '' };
const read = [
  { type: 'response.output_item.added', output_index: 1, item: call },
  { type: 'response.function_call_arguments.delta', item_id: call.id, output_index: 1, delta: '{}' },
  { type: 'response.function_call_arguments.done', item_id: call.id, output_index: 1, arguments: '{}' },
  { type: 'response.output_item.done', output_index: 1, item: { ...call, status: 'completed', arguments: '{}' } },
];
const answer = [
  { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg_1', phase: 'final_answer' } },
  { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, content_index: 0, delta: '42' },
  { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'msg_1', phase: 'final_answer' } },
];

function stream(...events: object[]) {
  return new Response(events.map((event, sequence_number) =>
    'data: ' + JSON.stringify({ sequence_number, ...event }) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } });
}

test('OpenAI Responses preserves encrypted reasoning without a summary and binds the LCD to the local call', async () => {
  const requests: Request[] = [];
  const reasoning = { type: 'reasoning', id: 'rs_a', summary: [] };
  const provider = createProvider('openai', {
    apiKey: 'fixture', baseURL: 'https://api.openai.com/v1/',
    async fetch(input, init) {
      requests.push(new Request(input, init));
      return requests.length === 1 ? stream(created,
        { type: 'response.output_item.added', output_index: 0, item: reasoning },
        { type: 'response.output_item.done', output_index: 0, item: { ...reasoning, encrypted_content: 'opaque-secret' } },
        ...read, completed) : stream(created, ...answer, completed);
    },
  });
  const first = await provider.complete(prompt);
  assert.equal(first.kind, 'tool_calls');
  assert.deepEqual(first.calls, [{ id: 'call_a', name: call.name, arguments: {} }]);
  assert.equal(first.usage?.inputTokens, 44);
  assert.equal(first.usage?.outputTokens, 17);
  assert.equal(first.usage?.reasoningTokens, undefined);
  assert.equal(first.usage?.textTokens, undefined);
  const messages: ConversationMessage[] = [...prompt.messages,
    { role: 'assistant', content: '', toolCalls: first.calls, replay: first.replay },
    { role: 'tool_result', name: call.name, toolCallId: 'call_a', content: [
      { type: 'text', text: '1: 42' }, { type: 'image', mediaType: 'image/png', data: 'AAAA' },
    ] },
  ];
  const traces: unknown[] = [];
  const onOutbound = traceModel({ trace: true, runId: 'fixture', file: '', flush: async () => {},
    write: (type, data) => traces.push({ type, ...data }) }, { phase: 'agent' }, { ...prompt, messages }, 0);
  const next = await provider.complete({ ...prompt, messages, callbacks: { onOutbound } });
  assert.equal(next.kind, 'final');
  assert.equal(next.text, '42');
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(requests[0].headers.get('authorization'), 'Bearer fixture');
  const body = await requests[1].json() as any;
  assert.equal(body.model, 'gpt-5.4-mini');
  assert.equal(body.reasoning.effort, 'medium');
  assert.equal(body.store, false);
  assert.equal(body.max_output_tokens, 16384);
  assert.equal(body.parallel_tool_calls, false);
  assert.equal(body.previous_response_id, undefined);
  assert.equal(body.tools[0].strict, false);
  assert.equal(body.input[0].role, 'developer');
  const [replayed, functionCall, output] = body.input.slice(2);
  assert.equal(replayed.type, 'reasoning');
  assert.equal(replayed.encrypted_content, 'opaque-secret');
  assert.equal(functionCall.call_id, 'call_a');
  assert.equal(output.type, 'function_call_output');
  assert.equal(output.call_id, 'call_a');
  assert.deepEqual(output.output, [
    { type: 'input_text', text: '1: 42' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
  ]);
  assert.doesNotMatch(JSON.stringify(traces), /opaque-secret|rs_a/);
  for (const [name, protocol] of [['openai', 'chat'], ['deepseek', 'responses'], ['claude', 'messages']] as const) {
    assert.doesNotMatch(JSON.stringify(modelMessages(messages, name, protocol)), /opaque-secret|rs_a/);
  }
});

test('Responses rejects interrupted, incomplete, failed and unapproved streams even after a parseable call', async () => {
  for (const [end, code] of [
    [[], 'model_request_failed'],
    [[{ type: 'response.incomplete', response: { ...response, incomplete_details: { reason: 'max_output_tokens' } } }], 'model_truncated'],
    [[{ type: 'response.incomplete', response }], 'model_request_failed'],
    [[{ type: 'response.incomplete', response }, completed], 'model_request_failed'],
    [[{ type: 'response.failed', response: { ...response, error: { code: 'server_error', message: 'failed' } } }], 'model_request_failed'],
    [[{ ...completed, response: { ...completed.response, model: 'unknown' } }], 'unsupported_reasoning_model'],
    [[{ ...completed, response: { ...completed.response, reasoning: { effort: 'none' } } }], 'unsupported_reasoning_model'],
  ] as const) {
    let count = 0;
    const provider = createProvider('openai', {
      apiKey: 'test', model: 'gpt-6.1-terra', baseURL: 'https://api.openai.com/v1',
      async fetch() { count++; return stream(created, ...read, ...end); },
    });
    await assert.rejects(provider.complete(prompt), { code });
    assert.equal(count, 1);
  }
});

test('A parallel or partially assembled Responses proposal never reaches the device', async () => {
  const second = { ...call, id: 'fc_b', call_id: 'call_b' };
  const added = { type: 'response.output_item.added', output_index: 2, item: second };
  const done = { type: 'response.output_item.done', output_index: 2,
    item: { ...second, arguments: '{}', status: 'completed' } };
  for (const name of ['deepseek', 'openai'] as const) {
    const model = name === 'deepseek' ? 'deepseek-flash' : 'gpt-6.1-terra';
    const baseURL = name === 'deepseek' ? 'https://api.deepseek.com' : 'https://api.openai.com/v1';
    const start = { ...created, response: { ...response, model } };
    const finish = { ...completed, response: { ...completed.response, model } };
    for (const tail of [[added, done, finish], [added, finish], []]) {
      let opened = 0;
      let sent = 0;
      const provider = createProvider(name, { apiKey: 'test', model, baseURL,
        async fetch() { sent++; return stream(start, ...read, ...tail); },
      });
      const result = await runAssistant({
        provider, intent: 'Read the display.', options: { maxIterations: 1 },
        openCalculator: async () => { opened++; return assert.fail('Unexpected access'); },
        sequenceReview: { confirm: async () => assert.fail('Unexpected approval') },
      });
      assert.equal(sent, 1);
      assert.equal(opened, 0);
      assert.equal(result.toolCallCount, 0);
      assert.deepEqual(result.keys, []);
      assert.equal(result.status, 'rejected');
    }
  }
});

test('Cancelling an official request propagates to the network without a protocol fallback', async () => {
  const controller = new AbortController();
  let sent = 0;
  const provider = createProvider('openai', { apiKey: 'fixture', baseURL: 'https://api.openai.com/v1',
    async fetch(input, init) {
      sent++;
      const { signal } = new Request(input, init);
      controller.abort();
      signal.throwIfAborted();
      return stream(created, ...read, completed);
    },
  });
  await assert.rejects(provider.complete({ ...prompt, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(sent, 1);
});

test('A completed envelope cannot authorize an incomplete or mismatched tool item', async () => {
  for (const change of [{ status: 'incomplete' }, { call_id: 'call_b' }, { name: 'execute_sequence' }]) {
    const item = { ...call, arguments: '{}', status: 'completed', ...change };
    const provider = createProvider('openai', { apiKey: 'fixture', baseURL: 'https://api.openai.com/v1',
      async fetch() { return stream(created, ...read.slice(0, -1), { ...read.at(-1), item }, completed); },
    });
    await assert.rejects(provider.complete(prompt), { code: 'model_request_failed' });
  }
});
