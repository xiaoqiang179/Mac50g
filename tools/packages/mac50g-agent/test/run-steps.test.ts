import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyHandbook } from '../src/handbook-content.js';
import type { ContentPart, LLMProvider } from '../src/providers/provider.js';
import { requestModel } from '../src/run-steps.js';

test('Keep manual instructions conditional and append references once after the full request on each call', async () => {
  const sent: Parameters<LLMProvider['complete']>[0][] = [];
  const provider: LLMProvider = {
    name: 'test',
    async listModels() { return []; },
    async complete(request) {
      sent.push(request);
      return { kind: 'final', text: 'Done' };
    },
  };
  const handbook = emptyHandbook();
  const input: ContentPart[] = [
    { type: 'text', text: '读一下当前栈顶' },
    { type: 'image', mediaType: 'image/png', data: 'AQID' },
  ];
  const request = { system: 'Calculator protocol.', messages: [{ role: 'user' as const, content: input }], tools: [] };
  const initial = structuredClone(request);
  const send = (iteration: number) => requestModel({ provider, handbook }, { phase: 'agent', iteration }, request);
  await send(1);
  assert.equal(sent[0].system, initial.system);
  assert.deepEqual(sent[0].messages, initial.messages);

  handbook.parts.push({ type: 'text', text: 'Example: 99 PR1' }, { type: 'image', mediaType: 'image/png', data: 'BAUG' });
  await send(2);
  await send(3);
  assert.equal(sent.length, 3);
  assert.equal(sent[1].system, sent[2].system);
  for (const { system, messages } of sent.slice(1)) {
    assert.ok(system.startsWith(initial.system + '\n'));
    assert.doesNotMatch(system, /\p{Script=Han}|99 PR1/u);
    assert.match(system, /manual passages and figures.*for reference only/);
    assert.match(system, /Cite only the material provided/);
    assert.deepEqual(messages, [{ role: 'user', content: [...input, ...handbook.parts] }]);
  }
  assert.deepEqual(request, initial);
});
