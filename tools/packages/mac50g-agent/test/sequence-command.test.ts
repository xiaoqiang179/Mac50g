import assert from 'node:assert/strict';
import test from 'node:test';
import { isHP50gKeyName } from '@mac50g/shared';
import { entryKeys } from '../src/rpn-entry.js';
import { commandPaths, encodeCommand, knownCommands } from '../src/sequence/command.js';
import { sequenceStepSchema } from '../src/sequence/input.js';

test('Check spelling, encoding, and model support separately because Q15 can spell PRINT only as a name', () => {
  for (const cmd of ['PRINT', 'NOOP', 'UNKNOWN', 'PRNT', 'DROPN', 'CLEAR', 'CLST', 'PURGE', 'STO',
    'EVAL', 'RCL', 'SINV', 'SF', 'CF', 'RAD', 'DEG', 'MODE', 'RDZ', 'ROLL', 'PICK', 'DEPTH']) {
    assert.ok(sequenceStepSchema.safeParse({ cmd }).success, cmd);
    assert.equal(entryKeys(cmd).at(-1), 'enter');
    assert.throws(() => encodeCommand(cmd), /HP 50g/, cmd);
  }
  for (const cmd of ['DUP DROP', ' PR1', 'PR1\n', 'pr1', 'PR１', 'РR1', '__proto__', 'constructor',
    '∫', '∂', '→NUM', 'SQRT', 'ARG', '']) {
    assert.throws(() => encodeCommand(cmd), /HP 50g/, cmd);
  }
});

test('Preserve native symbol semantics and distinguish elementwise ADD from list concatenation with +', () => {
  for (const [cmd, key] of [['+', 'add'], ['-', 'subtract'], ['*', 'multiply'], ['/', 'divide'], ['^', 'power'],
    ['√', 'squareRoot'], ['SIN', 'sine'], ['COS', 'cosine'], ['TAN', 'tangent'], ['INV', 'reciprocal']]) {
    assert.deepEqual(encodeCommand(cmd).keys, [key]);
  }
  for (const [symbol, name] of [['×', '*'], ['−', '-'], ['÷', '/'], ['!', 'FACT']]) {
    assert.deepEqual(encodeCommand(symbol), encodeCommand(name));
  }
  assert.deepEqual(encodeCommand('ADD').keys, entryKeys('ADD'));
  assert.notDeepEqual(encodeCommand('ADD').keys, encodeCommand('+').keys);
  assert.deepEqual(encodeCommand('SQ').keys, ['leftShift', 'squareRoot']);
  assert.deepEqual(encodeCommand('LN').keys, ['rightShift', 'power']);
});

test('Classify two-result commands, transpose, derivation, copies, reordering, consumption, and three print scopes', () => {
  for (const [names, inputs, outputs, effect] of [
    ['RAND', 0, 1, 'compute'], ['RANM DET RANK TRN TRAN SQ SIN LN DERVX', 1, 1, 'compute'],
    ['+ - * / ^ ADD DOT CROSS GCD LCM DERIV', 2, 1, 'compute'], ['IDIV2', 2, 2, 'compute'],
    ['DUP', 1, 2, 'dup'], ['DUP2', 2, 4, 'dup2'], ['OVER', 2, 3, 'over'],
    ['SWAP', 2, 2, 'swap'], ['ROT', 3, 3, 'rot'], ['DROP', 1, 0, 'drop'], ['DROP2', 2, 0, 'drop2'],
    ['PR1', 1, 1, 'print'], ['PRST', 0, 0, 'printStack'], ['PRLCD', 0, 0, 'printScreen'],
  ] as const) {
    for (const name of names.split(' ')) {
      const { keys, ...actual } = encodeCommand(name);
      assert.deepEqual(actual, { name, inputs, outputs, effect });
      assert.ok(keys.length > 0);
    }
  }
});

test('Reverse lookup is unique for full ALPHA sequences and shortcuts with matching effects and permissions', () => {
  const paths = commandPaths();
  const byKey = new Map(paths.map(p => [p.keys.join(' '), p.name]));
  assert.equal(byKey.size, paths.length);
  for (const { name, keys } of knownCommands()) {
    assert.equal(byKey.get(keys.join(' ')), name);
    if (/^[A-Z]/.test(name)) assert.equal(byKey.get(entryKeys(name).join(' ')), name);
  }
  for (const path of paths) {
    assert.ok(path.keys.every(isHP50gKeyName));
    assert.ok(sequenceStepSchema.safeParse({ cmd: path.name }).success, path.name);
    const primary = encodeCommand(path.name);
    assert.deepEqual({ ...path, keys: primary.keys }, primary);
    // Reverse lookup must never commit part of a longer command as a shorter command.
    for (let i = 1; i < path.keys.length; i++) assert.ok(!byKey.has(path.keys.slice(0, i).join(' ')), path.name);
  }
  assert.equal(byKey.get('enter'), 'DUP');
  assert.equal(byKey.get('backspace'), 'DROP');
  assert.equal(byKey.get('right'), 'SWAP');
  assert.equal(byKey.get('rightShift backspace'), undefined);
  assert.equal(byKey.get(entryKeys('PRINT').join(' ')), undefined);
});

test('Changes to returned keys and effects leave the command table intact', () => {
  const first = encodeCommand('DUP');
  first.keys.push('backspace');
  first.effect = 'drop';
  knownCommands().find(c => c.name === 'DUP')!.keys[0] = 'on';
  commandPaths().find(c => c.name === 'DUP')!.keys.length = 0;
  assert.deepEqual(encodeCommand('DUP'), { name: 'DUP', inputs: 1, outputs: 2, keys: ['enter'], effect: 'dup' });
});
