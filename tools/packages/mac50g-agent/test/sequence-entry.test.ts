import assert from 'node:assert/strict';
import test from 'node:test';
import { entryKeys } from '../src/rpn-entry.js';
import { commandPaths } from '../src/sequence/command.js';
import { pendingEntry } from '../src/sequence/entry.js';
import { encodeObject } from '../src/sequence/object.js';
import { fixture } from './sequence-host.js';
import { observe } from './sequence-sample.js';

test('Verify ALPHA text, single shifts, and numeric input along approved paths without guessing', () => {
  for (const path of commandPaths()) {
    const { keys, name } = path;
    for (let i = 1; i < keys.length; i++) {
      const prefix = keys.slice(0, i);
      const entry = pendingEntry(prefix);
      assert.ok(entry, name);
      if (keys[0] === 'alpha') {
        const text = entry.text ?? '';
        assert.ok(name.startsWith(text));
        const written = text ? entryKeys(text).slice(0, -1) : [];
        assert.deepEqual(entry.modifiers === 4 ? [...written, 'alpha'] : written, prefix);
      } else {
        assert.deepEqual(entry, { modifiers: keys[0] === 'leftShift' ? 1 : 2 });
      }
    }
  }
  assert.deepEqual(pendingEntry(['zero', 'decimal', 'five']), { text: '0.5', modifiers: 0 });
  for (const keys of [[], ['alpha', 'alpha'], ['leftShift', 'add'], Array(20).fill('three')]) {
    assert.equal(pendingEntry(keys), undefined);
  }
});

test('A step cannot consume an unverified entry or enter an unverifiable editor', async () => {
  const f = await fixture();
  for (const steps of [
    [{ keys: ['two', 'enter', 'enter', 'add'] }],
    [{ keys: ['two', 'enter', 'leftShift'] }, { keys: ['squareRoot'] }],
  ]) {
    const r = await f.run(steps);
    assert.equal(r.status, 'rejected');
    assert.equal(r.error.code, 'packed_actions');
  }
  for (const value of ['{1 2}', '[[2 3][4 5]]', "'X+1'", '(3,4)']) {
    const keys = encodeObject(value).keys;
    f.state.permit.intent = value;
    f.state.permit.inputs = [{ value }];
    const r = await f.run([{ keys: keys.slice(0, -1) }, { keys: ['enter'] }], { sequence: f.authorization() });
    assert.equal(r.status, 'rejected', value);
    assert.equal(r.error.code, 'unsupported_split');
  }
  assert.deepEqual(f.log, []);
});

test('Match the draft and cursor position across steps and block ENTER on mismatch, dialogs, or extra modifiers', async () => {
  for (const variant of ['ok', 'blink', 'wrong', 'hidden', 'position', 'shift', 'dialog', 'missingLine', 'editor']) {
    const f = await fixture();
    const draft = f.raw(7);
    const { display } = draft;
    const line = variant === 'wrong' ? '3◄' : variant === 'blink' ? '2' : '2◄';
    if (variant !== 'hidden') display.text = display.text.replace('\nF1:', '\n' + line + '\nF1:');
    if (variant === 'editor') display.text = display.text.replace("'X'", "'X' PRG");
    if (variant === 'shift') draft.modifiers = 1;
    const row = { text: line, x: variant === 'position' ? 1 : 0, y: 64, height: 8, selected: variant === 'dialog' };
    if (variant !== 'missingLine') Object.assign(display, { elements: [row, ...display.elements] });
    // A new session cannot use an old draft as its main screen. Only the sequence
    // that typed those keys can verify the draft.
    if (variant === 'ok' || variant === 'blink') assert.equal((await observe(draft)).issue, 'not_main_stack');
    f.frames.splice(1, 0, draft);
    const result = await f.run([{ keys: ['two'] }, { keys: ['enter'] }]);
    if (variant === 'ok' || variant === 'blink') {
      assert.equal(result.status, 'completed');
      assert.deepEqual(result.steps.map(s => s.stack?.levels[0].value), ['7', '2']);
      assert.deepEqual(f.press(), [['two'], ['enter']]);
    } else {
      assert.ok(result.status === 'unknown' || result.status === 'interrupted', variant);
      assert.equal(result.error.code, variant === 'shift' ? 'modifier_pending' : 'entry_mismatch', variant);
      assert.deepEqual(f.press(), [['two']]);
    }
  }
});
