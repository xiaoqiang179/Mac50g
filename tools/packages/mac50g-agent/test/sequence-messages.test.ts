import assert from 'node:assert/strict';
import test from 'node:test';
import { createProvider, type ProviderName } from '../src/providers/factory.js';
import type { ContentPart, ConversationMessage } from '../src/providers/provider.js';
import { sequenceDelivery } from '../src/sequence/delivery.js';
import { sequenceTool } from '../src/sequence/input.js';
import { SequenceReplay } from '../src/sequence/replay.js';

// Two distinct 1×1 PNGs test message binding so a manual figure cannot be confused with a device frame.
const figure = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
const frame = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==';
const original = 'DUP returns a copy of the argument (or the object on level 1).';
const id = 'seq_1';
const input = { steps: [{ push: '12' }, { cmd: 'DUP' }, { cmd: '+' }] };
const stack = (...values: string[]) => ({
  depth: values.length, levels: values.map((value, i) => ({ level: i + 1, type: 'integer', value })),
});
const trace = {
  status: 'completed', executed: 3, total: 3,
  steps: [stack('12'), stack('12', '12'), stack('24')].map((snapshot, i) => ({
    step: i + 1, op: input.steps[i], stack: snapshot,
  })),
  stack: stack('24'), display: { text: '1: 24', softkeys: ['DUP', '', '', '', '', ''] },
  printer: { available: true, text: '', bytes: 0 },
};

// Stub HTTP only. The actual SDK processes tool calls and messages for the next turn.
function response(name: ProviderName, first: boolean) {
  const args = JSON.stringify(input);
  const events: { type?: string; [key: string]: unknown }[] = name === 'claude' ? [
    { type: 'message_start', message: { id: 'm1', role: 'assistant', usage: { input_tokens: 2 } } },
    { type: 'content_block_start', index: 0, content_block: first
      ? { type: 'tool_use', id, name: sequenceTool.name, input: {} } : { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: first
      ? { type: 'input_json_delta', partial_json: args } : { type: 'text_delta', text: '24' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: first ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 3 } },
    { type: 'message_stop' },
  ] : [
    { choices: [{ index: 0, delta: first ? { tool_calls: [
      { index: 0, id, type: 'function', function: { name: sequenceTool.name, arguments: args } },
    ] } : { content: '24' } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: first ? 'tool_calls' : 'stop' }] },
  ];
  const data = events.map(e => (e.type ? `event: ${e.type}\n` : '') + `data: ${JSON.stringify(e)}\n\n`).join('');
  return new Response(data + (name === 'claude' ? '' : 'data: [DONE]\n\n'),
    { headers: { 'content-type': 'text/event-stream' } });
}

for (const name of ['claude', 'openai', 'deepseek'] as const) {
  test(`${name} keeps first-turn source text and figures and pairs full step stacks and LCD by call ID on the next turn`, async () => {
    const requests: Request[] = [];
    const provider = createProvider(name, {
      apiKey: 'test-key', baseURL: 'https://compatible.invalid/v1',
      fetch: async (url, init) => {
        requests.push(new Request(url, init));
        return response(name, requests.length === 1);
      },
    });
    const content: ContentPart[] = [
      { type: 'text', text: original }, { type: 'image', mediaType: 'image/png', data: figure },
    ];
    const messages: ConversationMessage[] = [{ role: 'user', content }];
    const prompt = { system: '助手', messages, tools: [sequenceTool] };
    const turn = await provider.complete(prompt);
    assert.equal(turn.kind, 'tool_calls');
    assert.deepEqual(turn.calls, [{ id, name: sequenceTool.name, arguments: input }]);
    const call = turn.calls[0];
    const lcd = { type: 'image', mediaType: 'image/png', data: frame };
    const replay = new SequenceReplay([{ input, reply: { result: trace, lcd } }]);
    const reply = await replay.execute(call.arguments);
    const { message } = sequenceDelivery(call.id, call.arguments, reply);
    messages.push({ role: 'assistant', content: '', toolCalls: turn.calls, replay: turn.replay }, message);
    assert.equal((await provider.complete(prompt)).kind, 'final');

    assert.equal(requests.length, 2);
    const [first, second] = await Promise.all(requests.map(async r => JSON.parse(await r.text()).messages));
    const image = (data: string) => name === 'claude'
      ? { type: 'image', source: { type: 'base64', media_type: 'image/png', data } }
      : { type: 'image_url', image_url: { url: 'data:image/png;base64,' + data } };
    assert.deepEqual(first.at(-1), { role: 'user', content: [{ type: 'text', text: original }, image(figure)] });
    assert.deepEqual(second.slice(0, first.length), first);
    const tail = second.slice(first.length);
    const [assistant, result, screen] = tail;
    assert.equal(assistant.role, 'assistant');
    if (name === 'claude') {
      assert.equal(tail.length, 2);
      assert.deepEqual(assistant.content.at(-1), { type: 'tool_use', id, name: sequenceTool.name, input });
      assert.equal(result.role, 'user');
      assert.equal(result.content.length, 1);
      const block = result.content[0];
      assert.equal(block.type, 'tool_result');
      assert.equal(block.tool_use_id, id);
      assert.equal(block.content.length, 2);
      assert.equal(block.content[0].type, 'text');
      assert.deepEqual(JSON.parse(block.content[0].text), trace);
      assert.deepEqual(block.content[1], image(frame));
    } else {
      assert.equal(tail.length, 3);
      assert.equal(assistant.tool_calls[0].id, id);
      assert.equal(assistant.tool_calls[0].function.name, sequenceTool.name);
      assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), input);
      assert.equal(result.role, 'tool');
      assert.equal(result.tool_call_id, id);
      assert.deepEqual(JSON.parse(result.content), trace);
      assert.deepEqual(screen, { role: 'user', content: [{ type: 'text', text: `LCD (${id})` }, image(frame)] });
    }
  });
}

test('Disabling vision removes manual figures and LCD frames while preserving verified text', async () => {
  const requests: Request[] = [];
  const provider = createProvider('deepseek', {
    apiKey: 'test', model: 'custom', vision: false, baseURL: 'https://compatible.invalid/v1',
    fetch: async (url, init) => {
      requests.push(new Request(url, init));
      return response('deepseek', false);
    },
  });
  const messages: ConversationMessage[] = [
    { role: 'user', content: [{ type: 'text', text: original }, { type: 'image', mediaType: 'image/png', data: figure }] },
    { role: 'assistant', content: '', toolCalls: [{ id, name: sequenceTool.name, arguments: input }] },
    { role: 'tool_result', name: sequenceTool.name, toolCallId: id, content: [
      { type: 'text', text: 'verified stack reading' }, { type: 'image', mediaType: 'image/png', data: frame },
    ] },
  ];
  await provider.complete({ system: '助手', messages, tools: [sequenceTool] });
  assert.equal(requests.length, 1);
  const body = JSON.parse(await requests[0].text());
  assert.doesNotMatch(JSON.stringify(body), /image_url|iVBOR|data:image/);
  assert.equal(body.messages.at(-1).content, 'verified stack reading');
  assert.equal(body.messages[1].content, original);
  assert.match(JSON.stringify(messages), /iVBOR/);
});
