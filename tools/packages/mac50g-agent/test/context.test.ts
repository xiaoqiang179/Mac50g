import test from 'node:test';
import assert from 'node:assert/strict';
import { compactMessages, forModel, progressGuard } from '../src/context.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { ConversationMessage } from '../src/providers/provider.js';

test('压缩保留原题、真实计划进度及完整工具配对，关闭后返回原上下文', () => {
  const messages: ConversationMessage[] = [{ role: 'user', content: '原题' }];
  const record = createCheckpoint();
  record.begin('原题');
  record.setPlan(['RANM', 'RANK'], 1);
  for (let n = 1; n <= 9; n++) {
    const id = String(n);
    messages.push({ role: 'assistant', content: '', toolCalls: [{ name: 'read_stack', id, arguments: { level: 1 } }],
      replay: { reasoningContent: '字段' + n } });
    messages.push({ role: 'tool_result', name: 'read_stack', toolCallId: id, content: id });
  }
  const compact = compactMessages(messages, 1, record);
  assert.equal(compact[0], messages[0]);
  assert.match(String(compact[1].content), /RANM/);
  assert.deepEqual(compact.slice(2), messages.slice(-12));
  assert.equal(compactMessages(messages, 1, record, 'no-compression'), messages);
});

test('对照实验只改变传入模型的材料，不修改本地原始证据', () => {
  const value = { display: { text: '1', elements: [1] }, nibblesBase64: 'raw' };
  assert.deepEqual(JSON.parse(forModel(value, 'no-layout')), { display: { text: '1' } });
  assert.deepEqual(JSON.parse(forModel(value, 'no-compression')), value);
  assert.deepEqual(JSON.parse(forModel(value)), { display: value.display });
});

test('重复工具错误或无变化观测触发停止，不限制合法连续输入', () => {
  const check = progressGuard();
  const repeat = (name: string, content: string) => check({ name, id: 'x', arguments: {} },
    { role: 'tool_result', name, toolCallId: 'x', content });
  for (let i = 0; i < 6; i++) assert.equal(repeat('press_keys', '1'), false);
  for (let i = 0; i < 4; i++) assert.equal(repeat('read_stack', '1'), i === 3);
  assert.equal(repeat('read_stack', '2'), false);
});

test('读屏和查手册不能掩盖连续失败的输入，成功输入后重新计数', () => {
  const check = progressGuard();
  const step = (name: string, content: string) => check({ name, id: 'x', arguments: {} },
    { role: 'tool_result', name, toolCallId: 'x', content });
  for (const attempts of [5, 6]) {
    assert.equal(step('press_keys', '已接收'), false);
    for (let n = 1; n <= attempts; n++) {
      assert.equal(step('get_status', '空闲'), false);
      assert.equal(step('search_hp50g_manual', '手册第' + n + '页'), false);
      assert.equal(step(n % 2 ? 'press_keys' : 'execute_plan', '工具调用失败：菜单不符'), n === 6);
    }
  }
});

test('压缩多轮后仍原样保留本次所有序列、同轮工具、签名和附件，近期序列不重复', () => {
  const messages: ConversationMessage[] = [{ role: 'user', content: '原题' }];
  const record = createCheckpoint();
  record.begin('原题');
  const expected: ConversationMessage[] = [];
  for (let n = 0; n < 12; n++) {
    const id = String(n);
    const calls = [{ name: 'read_display_text', id, arguments: {} }];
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
