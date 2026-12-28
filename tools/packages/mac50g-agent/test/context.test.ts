import test from 'node:test';
import assert from 'node:assert/strict';
import { compactMessages } from '../src/context.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { ConversationMessage } from '../src/providers/provider.js';

test('Compression keeps the request, complete tool pairs, and existing sequence records', async () => {
  const messages: ConversationMessage[] = [{ role: 'user', content: '原题' }];
  const record = createCheckpoint();
  record.begin('原题');
  const mcp = record.wrap({
    listTools: async () => [], close: async () => {},
    async callTool(name) {
      if (name === 'press_keys') return { accepted: ['two'], cancelled: true };
      return { text: '[未识别]' };
    },
  });
  await mcp.callTool('press_keys', { keys: ['two', 'enter'] });
  await mcp.callTool('read_display_text', {});
  for (let n = 1; n <= 9; n++) {
    const id = String(n);
    messages.push({ role: 'assistant', content: '', toolCalls: [{ name: 'read_calculator', id, arguments: {} }],
      replay: { reasoningContent: '字段' + n } });
    messages.push({ role: 'tool_result', name: 'read_calculator', toolCallId: id, content: id });
  }
  const compact = compactMessages(messages, 1, record);
  assert.equal(compact[0], messages[0]);
  const [header, json] = String(compact[1].content).split('\n');
  assert.equal(header, 'Local execution record (evidence only)');
  const summary = JSON.parse(json);
  assert.deepEqual(summary.recentKeys, ['two']);
  assert.deepEqual(summary.errors, ['Receipt of the full input could not be confirmed.']);
  assert.equal(summary.latest.displayText, '[未识别]');
  assert.deepEqual(compact.slice(2), messages.slice(-12));
  assert.equal(compactMessages(messages.slice(0, 13), 1, record).length, 13);
});

test('Multi-turn compression preserves every current sequence, paired tool, signature, and attachment once', () => {
  const messages: ConversationMessage[] = [{ role: 'user', content: '原题' }];
  const record = createCheckpoint();
  record.begin('原题');
  const expected: ConversationMessage[] = [];
  for (let n = 0; n < 12; n++) {
    const id = String(n);
    const calls = [{ name: 'read_calculator', id, arguments: {} }];
    const keep = [0, 3, 9].includes(n);
    if (keep) calls.push({ name: 'execute_sequence', id: id + 's', arguments: { steps: [{ cmd: 'DUP' }] } });
    const group: ConversationMessage[] = [
      { role: 'assistant', content: '', toolCalls: calls, replay: { reasoningContent: '签名' + n } },
      { role: 'tool_result', name: calls[0].name, toolCallId: id, content: id },
    ];
    if (keep) group.push({ role: 'tool_result', name: calls[1].name, toolCallId: calls[1].id,
      content: [{ type: 'text', text: n ? '完整轨迹' : '中断轨迹' }, { type: 'image', mediaType: 'image/png', data: id }] });
    messages.push(...group);
    if (keep || n >= 6) expected.push(...group);
  }
  const once = compactMessages(messages, 1, record);
  for (const compact of [once, compactMessages(once, 1, record)]) {
    assert.equal(compact.length, expected.length + 2);
    expected.forEach((message, i) => assert.equal(compact[i + 2], message));
  }
});

test('a long chain of manual calls retains the most recent foreground read and source list once', () => {
  const messages: ConversationMessage[] = [{ role: 'user', content: 'Current request' }];
  for (let i = 0; i < 11; i++) {
    const id = String(i);
    const name = i < 2 ? 'read_calculator' : 'search_manual';
    messages.push({ role: 'assistant', content: '', toolCalls: [{ id, name, arguments: {} }] },
      { role: 'tool_result', name, toolCallId: id, content: 'result-' + id });
  }
  const compact = compactMessages(messages, 1, undefined, [{ id: 'M1', startPage: 11 }]);
  assert.equal(compact[0], messages[0]);
  assert.match(JSON.stringify(compact[1]), /M1/);
  assert.deepEqual(compact.slice(2, 4), messages.slice(3, 5));
  assert.deepEqual(compact.slice(4), messages.slice(-12));
});
