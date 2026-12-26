import assert from 'node:assert/strict';
import test from 'node:test';
import { entryKeys } from '../src/rpn-entry.js';
import { commandPaths } from '../src/sequence/command.js';
import { compileSequence } from '../src/sequence/compile.js';
import { encodeObject } from '../src/sequence/object.js';
import { sequenceReplySchema } from '../src/sequence/result.js';
import type { InputGrant } from '../src/sequence/source.js';

const grant: InputGrant = { value: '17' };
const compile = (steps: unknown[], budget = 512) => compileSequence({ steps }, [grant], budget);

test('Keep input, entry IDs, and keys per step without adding copies, swaps, or confirmations', () => {
  const input = [{ push: '17' }, { cmd: 'SQ' }, { keys: ['enter', 'multiply'] }];
  const result = compile(input);
  assert.ok('steps' in result);
  assert.deepEqual(result.steps.map(s => s.op), input);
  assert.deepEqual(result.steps.map(s => s.step), [1, 2, 3]);
  assert.deepEqual(result.steps.map(s => s.keys), [
    ['one', 'seven', 'enter'], ['leftShift', 'squareRoot'], ['enter', 'multiply'],
  ]);
  assert.equal(result.keyCount, 7);
  const [action] = result.steps[0].actions;
  assert.ok(action.type === 'push');
  assert.equal(action.index, 0);
  assert.equal(action.object.text, grant.value);
  input[0].push = '0';
  input[2].keys!.push('on');
  assert.deepEqual(result.steps[0].op, { push: '17' });
  assert.deepEqual(result.steps[2].keys, ['enter', 'multiply']);
});

test('Splitting a key path anywhere preserves the same command or authorized object', () => {
  for (const command of commandPaths()) {
    const { name, keys } = command;
    for (let i = 1; i <= keys.length; i++) {
      const result = compile([{ keys: keys.slice(0, i) }, ...(i < keys.length ? [{ keys: keys.slice(i) }] : [])]);
      assert.ok('steps' in result, name);
      const actions = result.steps.flatMap(s => s.actions);
      assert.equal(actions.length, 1);
      assert.deepEqual(actions[0], { type: 'cmd', firstStep: 1, command });
      assert.deepEqual(result.steps.flatMap(s => s.keys), keys);
    }
  }
  for (const text of ['17', '[[2 -3][5 7]]', '(3,4)', "'X^3+2*X'", '{1 2}']) {
    const keys = encodeObject(text).keys;
    const result = compileSequence({ steps: [{ keys: keys.slice(0, -1) }, { keys: ['enter'] }] },
      [{ value: text }], 256);
    assert.ok('steps' in result);
    assert.deepEqual(result.steps[0].actions, []);
    const [action] = result.steps[1].actions;
    assert.ok(action.type === 'push');
    assert.equal(action.object.text, text);
    assert.equal(action.firstStep, 1);
  }
});

test('Invalid final steps, unauthorized input, split shifts, unknown soft keys, bad commands, and key overruns yield no prefix', () => {
  const first = { push: '17' };
  for (const [steps, step, code, budget] of [
    [[first, { cmd: 'PRINT' }], 2, 'unsupported_command'],
    [[first, { cmd: 'PR1', grant: true }], 2, 'invalid_input'],
    [[first, { push: '9' }], 2, 'unauthorized'],
    [[first, { keys: ['one', 'seven', 'enter'] }], 2, 'unauthorized'],
    [[first, { keys: ['rightShift'] }, { keys: ['backspace'] }], 3, 'unauthorized'],
    [[first, { keys: ['alpha'] }, { cmd: 'SQ' }], 2, 'unsafe_keys'],
    [[first, { keys: entryKeys('PRINT') }], 2, 'unsafe_keys'],
    [[first, { keys: ['soft6'] }], 2, 'unsafe_keys'],
    [[first, { keys: Array(257).fill('enter') }], 2, 'key_budget'],
    [[first, { cmd: 'SQ' }], 2, 'key_budget', 4],
    [[first, { push: '1.234567890123' }], 2, 'unsupported_object'],
  ] as const) {
    const result = compile([...steps], budget);
    assert.ok('result' in result, code);
    const reply = sequenceReplySchema.parse(result).result;
    assert.equal(reply.status, 'rejected');
    assert.equal(reply.error.step, step);
    assert.equal(reply.error.code, code);
    assert.equal(reply.error.inputSent, false);
    assert.deepEqual(reply.steps, []);
  }
});
