import assert from 'node:assert/strict';
import test from 'node:test';
import { calculator, type ObjectRead } from '../src/planning/observe.js';
import { ensureObject } from '../src/planning/restore-object.js';

const home = "RAD XYZ DEC R= 'X'\n{HOME}\n1: 10\nF1: EDIT | F2: VIEW | F5: PURGE | F6: CLEAR";
const integer = (text: string): ObjectRead => ({ available: true, depth: 1, objectType: 'integer', text });
const matrix = (formula: string): ObjectRead => ({ available: true, depth: 1, objectType: 'matrix', formula });
const row = '[-1 2 -3 4 -5 6 -7 8 -9 0]';
const large = matrix('[' + Array(10).fill(row).join(' ') + ']');

function host(result: ObjectRead, stack = [integer('10')], fault = '') {
  const batches: string[][] = [];
  let statusReads = 0;
  let busy = false;
  let text = fault === 'approx' ? home.replace('R=', 'R~') : home;
  const calc = calculator(async (name, args) => {
    switch (name) {
      case 'get_status': {
        statusReads++;
        const status = { cpuIdle: !busy, keyboardPending: busy && fault === 'queued',
          heldKeys: busy && fault === 'held' ? ['enter'] : [], shutdown: busy && fault === 'off',
          stackDepth: stack.length, stackDepthValid: fault !== 'depth' };
        if (fault === 'transient') busy = false;
        return status;
      }
      case 'read_display_text': return { available: true, text };
      case 'read_stack': return { ...stack[Number(args?.level) - 1], depth: stack.length };
      case 'press_keys': {
        const keys = args?.keys as string[];
        assert.equal(args?.holdMs, 60);
        assert.equal(args?.intervalMs, 150);
        batches.push(keys);
        busy = ['transient', 'busy', 'queued', 'held', 'off'].includes(fault);
        if (fault === 'partial') return { accepted: keys.slice(0, -1) };
        if (keys.at(-1) === 'enter') {
          if (fault === 'replace') stack.shift();
          if (fault === 'change') stack[0] = integer('99');
          stack.unshift(result);
          text = home;
        } else if (fault !== 'lost') {
          text = home.replace('\nF1:', '\n… -3 4 -5 6◄]\nF1:');
        }
        return { accepted: keys, display: { available: true, text } };
      }
      default: assert.fail(name);
    }
  });
  return { calc, batches, stack, statusReads: () => statusReads };
}

test('目标仍在栈顶时返回当前读回，不重复录入；要求原地操作时拒绝替换', async () => {
  const target = { ...integer('10'), nibblesBase64: 'AAAB' };
  const h = host(target, [target, integer('9')]);
  assert.deepEqual(await ensureObject(h.calc, target, true), { ...target, depth: 2 });
  await assert.rejects(ensureObject(h.calc, { ...target, nibblesBase64: 'AAAC' }, true), /原地/);
  assert.deepEqual(h.batches, []);
});

test('空栈可以恢复负整数，全程保留十进制原值', async () => {
  const saved = integer('-9007199254740993');
  const h = host(saved, []);
  assert.deepEqual(await ensureObject(h.calc, saved), saved);
  assert.deepEqual(h.batches, [[
    'nine', 'zero', 'zero', 'seven', 'one', 'nine', 'nine', 'two',
    'five', 'four', 'seven', 'four', 'zero', 'nine', 'nine', 'three', 'negate', 'enter',
  ]]);
});

test('10×10 整数矩阵跨批次只提交一次，原秩留在第二层', async () => {
  const h = host(large);
  assert.deepEqual(await ensureObject(h.calc, large), { ...large, depth: 2 });
  const oneRow = ('leftShift multiply one negate space two space three negate space four space five negate ' +
    'space six space seven negate space eight space nine negate space zero').split(' ');
  assert.deepEqual(h.batches.flat(), [
    'leftShift', 'multiply', ...oneRow, ...Array(9).fill(['right', ...oneRow]).flat(), 'enter',
  ]);
  assert.equal(h.batches.length, 4);
  assert.ok(h.batches.every(batch => batch.length <= 256));
  assert.deepEqual(h.stack, [large, integer('10')]);
});

test('批次之间短暂忙碌只重读状态，每个录入批次仍只执行一次', async () => {
  const h = host(large, undefined, 'transient');
  assert.deepEqual(await ensureObject(h.calc, large), { ...large, depth: 2 });
  assert.equal(h.statusReads(), 9);
  assert.equal(h.batches.length, 4);
  assert.equal(h.batches.flat().filter(key => key === 'enter').length, 1);
});

test('持续忙碌只有限等待，按键排队、长按或关机时立即停止', async () => {
  for (const fault of ['busy', 'queued', 'held', 'off']) {
    const h = host(large, undefined, fault);
    await assert.rejects(ensureObject(h.calc, large), /尚未就绪/);
    assert.equal(h.statusReads(), fault === 'busy' ? 7 : 2);
    assert.equal(h.batches.length, 1);
  }
});

test('未完整读回、无法安全重录或超限的对象均在首键前拒绝', async () => {
  for (const invalid of [
    { ...integer('8'), available: false }, { ...integer('8'), objectType: 'string' },
    integer('1+2'), integer('1'.repeat(101)), matrix(''), matrix('[[1 2] [3]]'),
    matrix('[[1] [2] [3] [4…]]'), matrix('[' + row.repeat(11) + ']'),
    matrix('[' + Array(10).fill('[' + Array(10).fill('12345').join(' ') + ']').join(' ') + ']'),
  ]) {
    const h = host(invalid);
    await assert.rejects(ensureObject(h.calc, invalid));
    assert.deepEqual(h.batches, []);
  }
  for (const fault of ['depth', 'approx']) {
    const h = host(large, undefined, fault);
    await assert.rejects(ensureObject(h.calc, large));
    assert.deepEqual(h.batches, []);
  }
});

test('局部接收或编辑现场丢失后停止，禁止继续补键', async () => {
  for (const fault of ['partial', 'lost']) {
    const h = host(large, undefined, fault);
    await assert.rejects(ensureObject(h.calc, large), /未完整接收|编辑现场/);
    assert.equal(h.batches.length, 1);
  }
});

test('读回对象、栈深及旧栈顶必须逐一相符', async () => {
  const h = host(integer('42'));
  await assert.rejects(ensureObject(h.calc, integer('41')), /重录结果/);
  for (const fault of ['replace', 'change']) {
    const h = host(integer('42'), undefined, fault);
    await assert.rejects(ensureObject(h.calc, integer('42')), /栈深度|原栈顶/);
    assert.equal(h.batches.length, 1);
  }
});
