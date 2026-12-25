import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TraceEncoder } from '../src/trace-log.js';

test('同一运行的序号和父事件由记录器生成，重复调用编号不串轮', () => {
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

test('出站、手册和设备图在同次运行内共用附件，保留可关联的标识', () => {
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

test('脱敏覆盖嵌套对象、私有回放、异常文本和参数字符串，不修改调用者原值', () => {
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
