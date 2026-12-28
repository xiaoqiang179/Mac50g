import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TraceEncoder } from '../src/trace-log.js';

test('The logger assigns event order and parents within each run and keeps reused call IDs separate by turn', () => {
  const log = new TraceEncoder('example');
  const row = (type: string, data = {}) => JSON.parse(log.encode(type, data));
  assert.equal(row('run_start', { runId: 'wrong', type: 'wrong' }).type, 'run_start');
  for (let round = 0; round < 2; round++) {
    const model = row('model_request');
    assert.equal(model.parentId, 1);
    assert.equal(row('model_outbound').parentId, model.eventId);
    assert.equal(row('model_response').parentId, model.eventId);
    const tool = row('tool_start', { id: 'again' });
    assert.equal(row('mcp_call', { toolCallId: 'again' }).parentId, tool.eventId);
    assert.equal(row('tool_result', { id: 'again' }).parentId, tool.eventId);
  }
  const final = row('run_end', { eventId: -1, sequence: -1, runId: 'wrong' });
  assert.deepEqual([final.eventId, final.sequence, final.runId, final.parentId], [14, 14, 'example', 1]);
});

test('Outbound, manual, and device images share traceable attachments within a run', () => {
  const log = new TraceEncoder('example');
  const data = 'iVBORw0KGgo=';
  const text = '原文'.repeat(400);
  const manual = JSON.parse(log.encode('manual_context', { original: text, image: { type: 'image', data } }));
  const next = JSON.parse(log.encode('model_outbound', { messages: [
    { text }, { url: 'data:image/png;base64,' + data }, { source: { type: 'base64', media_type: 'image/png', data } },
  ] }));
  assert.equal(manual.traceImages[manual.image.data.$image], data);
  assert.equal(manual.traceTexts[manual.original.$text], text);
  assert.deepEqual(next.messages[0].text, manual.original);
  assert.deepEqual(next.messages[1].url, manual.image.data);
  assert.deepEqual(next.messages[2].source.data, manual.image.data);
  assert.equal(next.traceImages, undefined);
  assert.equal(next.traceTexts, undefined);
});

test('Redact nested objects, private replay, errors, and argument strings without changing caller values', () => {
  const log = new TraceEncoder('example');
  const source = {
    apiKey: 'private-1', headers: { Authorization: 'private-2' }, lockToken: 'private-3',
    baseURL: 'https://private-4/path', replay: { signature: 'private-5' }, reasoning: 'private-6',
    arguments: JSON.stringify({ secret: 'private-7', steps: [{ push: '12' }] }),
    items: [{ type: 'thinking', thinking: 'private-8' }, { type: 'text', text: 'Bearer private-9' }],
    usage: { reasoningTokens: 23 }, thinking: true,
  };
  const recorded = log.encode('model_outbound', source);
  assert.doesNotMatch(recorded, /private-/);
  const data = JSON.parse(recorded);
  assert.deepEqual(JSON.parse(data.arguments), { steps: [{ push: '12' }] });
  assert.equal(data.usage.reasoningTokens, 23);
  assert.equal(data.thinking, true);
  assert.equal(source.lockToken, 'private-3');
  assert.equal(JSON.parse(log.encode('custom', { bad: 1n })).type, 'log_serialize_error');
  assert.equal(JSON.parse(log.encode('run_end', {})).type, 'run_end');
});

test('Responses logs redact private blocks before indexing or attaching data and keep public effort and usage', () => {
  const log = new TraceEncoder('example');
  const hidden = 'private-'.repeat(100);
  const data = 'iVBORw0KGgo=';
  const line = log.encode('model_outbound', {
    input: [{ type: 'reasoning', encrypted_content: hidden, content: [{ type: 'reasoning_text', text: hidden }] },
      { type: 'item_reference', id: hidden }, { type: 'function_call_output', call_id: 'c1', output: [
        { type: 'input_text', text: JSON.stringify({ reasoningEncryptedContent: hidden, value: 42 }) },
        { type: 'input_image', image_url: 'data:image/png;base64,' + data },
      ] }],
    reasoning: { effort: 'medium', summary: hidden, encrypted_content: hidden }, previous_response_id: hidden,
    metadata: { encrypted_content: hidden, itemId: hidden, reasoning: { effort: hidden }, reasoningTokens: 9 },
  });
  assert.doesNotMatch(line, /private-/);
  const row = JSON.parse(line);
  assert.deepEqual(row.reasoning, { effort: 'medium' });
  assert.deepEqual(row.metadata, { reasoningTokens: 9 });
  assert.equal(row.input[2].call_id, 'c1');
  assert.deepEqual(JSON.parse(row.input[2].output[0].text), { value: 42 });
  assert.equal(row.traceImages[row.input[2].output[1].image_url.$image], data);
  assert.equal(row.traceTexts, undefined);
});

test('Reference complete JSON argument and receipt strings to preserve long matrices, number formats, and images', () => {
  const log = new TraceEncoder('example');
  const matrix = '[[ ' + '1 2 3 '.repeat(100) + ']]';
  const argumentsText = '  { "steps": [ { "push": "' + matrix + '" } ], "count": 1.000e+02 }\n';
  const receipt = JSON.stringify({
    stack: { depth: 1, levels: [{ level: 1, type: 'matrix', value: matrix }] },
    image: { type: 'image', data: 'iVBORw0KGgo=' }, url: 'data:image/png;base64,iVBORw0KGgo=',
  });
  const model = JSON.parse(log.encode('model_context', { messages: [
    { role: 'tool_result', content: [{ type: 'text', text: receipt }] },
  ] }));
  const outbound = JSON.parse(log.encode('model_outbound', { messages: [
    { role: 'assistant', tool_calls: [{ function: { arguments: argumentsText } }] },
    { role: 'tool', content: receipt },
  ] }));
  const ref = model.messages[0].content[0].text;
  assert.equal(model.traceTexts[ref.$text], receipt);
  assert.equal(model.traceImages, undefined);
  assert.deepEqual(outbound.messages[1].content, ref);
  assert.equal(outbound.traceTexts[outbound.messages[0].tool_calls[0].function.arguments.$text], argumentsText);
  assert.deepEqual(Object.values(outbound.traceTexts), [argumentsText]);
  assert.equal(JSON.parse(log.encode('tool_result', { text: receipt })).text, receipt);
});

test('Recursively redact nested JSON arrays in messages and errors while retaining tool value types and reasoning usage', () => {
  const log = new TraceEncoder('example');
  const matrix = '[[ ' + '4 5 6 '.repeat(100) + ']]';
  const fields = { push: matrix, number: 42, accepted: true, optional: null };
  const content = ' \n' + JSON.stringify([
    { type: 'text', text: JSON.stringify({ steps: [{ ...fields, lockToken: 'private-1' }] }) },
    { type: 'thinking', thinking: 'private-2' }, { reasoning_content: 'private-3', reasoningTokens: 18 },
  ]);
  const line = log.encode('model_outbound', {
    messages: [{ content }], error: { message: '{"reasoning_content":"private-4","code":400}' },
    'proxy-authorization': 'private-5',
  });
  assert.doesNotMatch(line, /private-/);
  const data = JSON.parse(line);
  const items = JSON.parse(data.traceTexts[data.messages[0].content.$text]);
  assert.deepEqual(JSON.parse(items[0].text), { steps: [fields] });
  assert.deepEqual(items.slice(1), [{ type: 'thinking', omitted: true }, { reasoningTokens: 18 }]);
  assert.deepEqual(JSON.parse(data.error.message), { code: 400 });
});

test('Mask full authorization headers, cookies, and credentials with spaces while preserving the next diagnostic line', () => {
  const log = new TraceEncoder('example');
  for (const label of [
    'API key: private-1', 'Authorization: Basic private-2', 'Cookie: user=private-3; sid=private-4',
    'Set-Cookie: session=private-5; Path=/', 'Proxy-Authorization: Digest user=private-6',
    'api_key="quoted private-7"', "access key = 'quoted private-8'", 'refresh_token=private-9',
    'error: {"reasoning_content":"private-10"}', 'reasoningText: private-11 private-12',
    'input_lock_token: private-13', 'X-API-Key: private-14', 'issue encrypted_content: private-15',
    'reasoningEncryptedContent=private-16',
  ]) {
    const line = log.encode('model_error', { error: { message: label + '\r\nHTTP 400' } });
    assert.doesNotMatch(line, /private-/);
    assert.match(JSON.parse(line).error.message, /\r\nHTTP 400$/);
  }
  const publicText = 'reasoningTokens: 41, tokenCount: 2, [ [1 2] [3 4] ]';
  assert.equal(JSON.parse(log.encode('model_error', { message: publicText })).message, publicText);
});

test('Associate overlapping proposals with the same ID by turn and keep ambiguous receipts from consuming mappings', () => {
  const log = new TraceEncoder('example');
  const row = (type: string, data = {}) => JSON.parse(log.encode(type, data));
  row('run_start');
  const first = row('tool_start', { id: 'same', iteration: 1 });
  const next = row('tool_start', { id: 'same', iteration: 2 });
  assert.equal(row('tool_result', { id: 'same' }).parentId, 1);
  assert.equal(row('tool_result', { id: 'same', iteration: 1 }).parentId, first.eventId);
  assert.equal(row('mcp_call', { toolCallId: 'same', iteration: 2 }).parentId, next.eventId);
  assert.equal(row('tool_result', { id: 'same', iteration: 2 }).parentId, next.eventId);
});

test('Index actual calls, retry types, and error codes in the final line without inferring commands from requests or values', () => {
  const log = new TraceEncoder('example');
  log.encode('run_start', { intent: 'PR1 RANK' });
  log.encode('model_request', { recovery: true });
  log.encode('model_response', { modelMetrics: { transportRetries: 2 },
    response: { calls: [{ name: 'execute_sequence', arguments: { steps: [{ push: 'RANM' }, { cmd: 'DET' }] } }] } });
  log.encode('tool_start', { name: 'execute_sequence' });
  log.encode('tool_result', { result: { error: { code: 'unsupported_object' } } });
  log.encode('agent_decision', { status: 'retry' });
  log.encode('model_request', { recovery: true });
  log.encode('model_error', { recovery: true, blocked: 'budget' });
  const end = JSON.parse(log.encode('run_end', { result: { keys: [] }, traceIndex: { terms: ['untrusted'] } }));
  assert.deepEqual(end.traceIndex, { modelCalls: 1, recoveries: 1, transportRetries: 2, corrections: 1,
    terms: ['execute_sequence', 'DET', 'unsupported_object', 'budget'] });
});
