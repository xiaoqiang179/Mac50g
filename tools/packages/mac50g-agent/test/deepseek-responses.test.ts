import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProvider } from '../src/providers/factory.js';
import type { LLMProvider } from '../src/providers/provider.js';

const prompt = {
  system: 'Report only observed values.',
  messages: [{ role: 'user', content: 'Read the first stack level.' }],
  tools: [{ name: 'read_calculator', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }],
} satisfies Parameters<LLMProvider['complete']>[0];
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==';
const usage = {
  input_tokens: 80, input_tokens_details: { cached_tokens: 32 },
  output_tokens: 13, output_tokens_details: { reasoning_tokens: 9 }, total_tokens: 93,
};
const expectedUsage = { inputTokens: 80, cachedInputTokens: 32, outputTokens: 13, reasoningTokens: 9, textTokens: 4 };

// DeepSeek ends SSE with a response event. It streams reasoning_text, not OpenAI summaries.
function reply(turn: 'read' | 'answer') {
  const response = {
    id: 'resp_' + turn, object: 'response', model: 'deepseek-flash', created_at: 1793084908,
    status: 'in_progress', output: [], usage: null, store: false, previous_response_id: null,
    parallel_tool_calls: true, reasoning: { effort: 'high', summary: null },
  };
  const events: string[] = [];
  function send(type: string, fields: object) {
    const data = JSON.stringify({ type, sequence_number: events.length, ...fields });
    events.push(`event: ${type}\ndata: ${data}\n\n`);
  }
  send('response.created', { response });
  send('response.in_progress', { response });
  const output: object[] = [];
  function textItem(type: 'reasoning' | 'message', deltas: string[]) {
    const item = {
      id: type + '_' + turn, type, status: 'in_progress', content: [],
      ...(type === 'message' && { role: 'assistant', phase: 'final_answer' }),
    };
    const part = type === 'reasoning' ? { type: 'reasoning_text' } : { type: 'output_text', annotations: [], logprobs: [] };
    const index = { output_index: output.length, item_id: item.id, content_index: 0 };
    send('response.output_item.added', { output_index: output.length, item });
    send('response.content_part.added', { ...index, part: { ...part, text: '' } });
    for (const delta of deltas) send(`response.${part.type}.delta`, { ...index, delta });
    const text = deltas.join('');
    send(`response.${part.type}.done`, { ...index, text });
    send('response.content_part.done', { ...index, part: { ...part, text } });
    const done = { ...item, status: 'completed', content: [{ ...part, text }] };
    send('response.output_item.done', { output_index: output.length, item: done });
    output.push(done);
  }
  if (turn === 'read') {
    textItem('reasoning', ['fixture-', 'read']);
    // Deliberately distinguish the output item ID from the ID used to pair the result.
    const item = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read_calculator',
      arguments: '', status: 'in_progress' };
    const index = { output_index: output.length, item_id: item.id };
    send('response.output_item.added', { output_index: output.length, item });
    send('response.function_call_arguments.delta', { ...index, delta: '{}' });
    send('response.function_call_arguments.done', { ...index, name: item.name, arguments: '{}' });
    const done = { ...item, status: 'completed', arguments: '{}' };
    send('response.output_item.done', { output_index: output.length, item: done });
    output.push(done);
  } else {
    textItem('reasoning', ['fixture-answer']);
    textItem('message', ['42']);
  }
  send('response.completed', { response: { ...response, status: 'completed', output, usage } });
  return new Response(events.join(''), { headers: { 'content-type': 'text/event-stream' } });
}

test('Default DeepSeek Responses replays plain reasoning and the LCD with the matching function result', async () => {
  const requests: Request[] = [];
  const provider = createProvider('deepseek', {
    apiKey: 'fixture',
    fetch: async (input, init) => {
      requests.push(new Request(input, init));
      return reply(requests.length === 1 ? 'read' : 'answer');
    },
  });
  const deltas: string[] = [];
  const first = await provider.complete({ ...prompt, callbacks: { onReasoningDelta: text => deltas.push(text) } });
  assert.equal(first.kind, 'tool_calls');
  assert.deepEqual(first.calls, [{ id: 'call_1', name: 'read_calculator', arguments: {} }]);
  assert.equal(deltas.join(''), 'fixture-read');
  assert.deepEqual(first.usage, expectedUsage);
  const answer = await provider.complete({
    ...prompt,
    messages: [
      ...prompt.messages,
      { role: 'assistant', content: '', toolCalls: first.calls, replay: first.replay },
      { role: 'tool_result', name: 'read_calculator', toolCallId: 'call_1', content: [
        { type: 'text', text: '1: 42' }, { type: 'image', mediaType: 'image/png', data: png },
      ] },
    ],
  });
  assert.equal(answer.kind, 'final');
  assert.equal(answer.text, '42');
  assert.deepEqual(answer.usage, expectedUsage);
  assert.equal(requests.length, 2);
  const [initial, next] = await Promise.all(requests.map(async request => {
    assert.equal(request.url, 'https://api.deepseek.com/responses');
    assert.equal(request.headers.get('authorization'), 'Bearer fixture');
    const body = JSON.parse(await request.text());
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.stream, true);
    assert.equal(body.reasoning.effort, 'high');
    assert.equal(body.max_output_tokens, 16_384);
    for (const key of ['store', 'include', 'previous_response_id', 'messages', 'thinking']) {
      assert.equal(key in body, false, key);
    }
    assert.equal(body.input[0].role, 'system');
    assert.equal(body.input[0].content, prompt.system);
    assert.equal(body.input[1].role, 'user');
    assert.equal(body.tools[0].type, 'function');
    assert.equal(body.tools[0].name, 'read_calculator');
    return body.input;
  }));
  assert.equal(initial.length, 2);
  assert.equal(next.length, 5);
  const [, , reasoning, call, result] = next;
  assert.equal(reasoning.type, 'reasoning');
  assert.deepEqual(reasoning.content, [{ type: 'reasoning_text', text: 'fixture-read' }]);
  assert.equal('summary' in reasoning || 'encrypted_content' in reasoning, false);
  assert.equal(call.type, 'function_call');
  assert.equal(call.name, 'read_calculator');
  assert.equal(call.call_id, 'call_1');
  assert.equal(result.type, 'function_call_output');
  assert.equal(result.call_id, call.call_id);
  assert.deepEqual(result.output, [
    { type: 'input_text', text: '1: 42' },
    { type: 'input_image', image_url: 'data:image/png;base64,' + png },
  ]);
});
