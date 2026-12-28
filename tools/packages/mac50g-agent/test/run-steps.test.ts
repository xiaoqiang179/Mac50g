import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyHandbook } from '../src/handbook-content.js';
import type { ContentPart, ConversationMessage, LLMProvider } from '../src/providers/provider.js';
import { requestModel } from '../src/run-steps.js';

test('A manual result stays bound to the lookup that requested it across subsequent responses', async () => {
  const sent: Parameters<LLMProvider['complete']>[0][] = [];
  const provider: LLMProvider = {
    name: 'test',
    async listModels() { return []; },
    async complete(request) {
      sent.push(request);
      if (sent.length === 1) return { kind: 'tool_calls', calls: [
        { id: 'book', name: 'search_manual', arguments: { query: 'RPN' } },
      ] };
      return { kind: 'final', text: 'Done' };
    },
  };
  const handbook = emptyHandbook();
  const input: ContentPart[] = [
    { type: 'text', text: '读一下当前栈顶' },
    { type: 'image', mediaType: 'image/png', data: 'AQID' },
  ];
  const request = { system: 'Calculator protocol.', messages: [{ role: 'user' as const, content: input }],
    tools: [{ name: 'search_manual' }] };
  const initial = structuredClone(request);
  const { response } = await requestModel({ provider }, { phase: 'agent', iteration: 1 }, request);
  assert.equal(response.kind, 'tool_calls');
  assert.equal(sent[0].system, initial.system);
  assert.deepEqual(sent[0].messages, initial.messages);

  handbook.parts.push({ type: 'text', text: 'Example: 99 PR1' }, { type: 'image', mediaType: 'image/png', data: 'BAUG' });
  const messages: ConversationMessage[] = [...initial.messages,
    { role: 'assistant', content: '', toolCalls: response.calls },
    { role: 'tool_result', toolCallId: response.calls[0].id, name: 'search_manual', content: handbook.parts },
  ];
  for (const iteration of [2, 3]) {
    await requestModel({ provider }, { phase: 'agent', iteration }, { ...request, messages });
  }
  assert.equal(sent.length, 3);
  assert.equal(sent[1].system, sent[2].system);
  for (const { system, messages } of sent.slice(1)) {
    assert.equal(system, initial.system);
    assert.doesNotMatch(system, /\p{Script=Han}|99 PR1/u);
    assert.equal(messages.length, 3);
    assert.deepEqual(messages[0], initial.messages[0]);
    assert.deepEqual(messages[2], { role: 'tool_result', toolCallId: 'book', name: 'search_manual', content: handbook.parts });
    assert.equal(JSON.stringify(messages).split('99 PR1').length, 2);
  }
  assert.deepEqual(request, initial);
});
