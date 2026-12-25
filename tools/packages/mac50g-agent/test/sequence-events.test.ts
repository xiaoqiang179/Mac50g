import assert from 'node:assert/strict';
import test from 'node:test';
import { sequenceStart } from '../src/events.js';
import { sequenceDelivery } from '../src/sequence/delivery.js';
import { rejected } from '../src/sequence/validation.js';

test('开始事件只携带校验过的序列，不受模型原始对象后续修改影响', () => {
  const input = { steps: [{ push: '2' }, { cmd: 'SQ' }, { keys: ['enter'] }] };
  const event = sequenceStart('plan-1', input);
  assert.deepEqual(event, { type: 'tool_start', id: 'plan-1', name: 'execute_sequence', args: input });
  input.steps[2].keys?.push('backspace');
  assert.deepEqual(event.args.steps, [{ push: '2' }, { cmd: 'SQ' }, { keys: ['enter'] }]);
});

test('无效提案在开始和拒绝事件中都不泄漏附带的内部参数', () => {
  for (const input of [
    { steps: [{ cmd: 'DUP' }], token: 'secret' },
    { steps: [{ push: '2', permit: 'secret' }] },
    { steps: [{ keys: ['enter'] }, { raw: 'secret' }] },
    'secret',
  ]) {
    const start = sequenceStart('untrusted', input);
    const { event } = sequenceDelivery('untrusted', input, rejected(0, null, 'invalid', '无效序列'));
    assert.deepEqual(start.args, {});
    assert.deepEqual(event.args, start.args);
    assert.equal(event.id, start.id);
    assert.doesNotMatch(JSON.stringify([start, event]), /secret|permit|token|raw/);
  }
});
