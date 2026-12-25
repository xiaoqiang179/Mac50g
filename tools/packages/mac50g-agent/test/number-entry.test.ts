import assert from 'node:assert/strict'
import { test } from 'node:test'
import { numberKeys } from '../src/number-entry.js'

test('按十进制原文生成按键，符号在数字后，恰好确认一次', () => {
  assert.deepEqual(numberKeys('140000'), ['one', 'four', 'zero', 'zero', 'zero', 'zero', 'enter'])
  assert.deepEqual(numberKeys(' −.5 '), ['zero', 'decimal', 'five', 'negate', 'enter'])
  assert.deepEqual(numberKeys('+12.'), ['one', 'two', 'decimal', 'enter'])
  assert.deepEqual(numberKeys('-20000.75'),
    ['two', 'zero', 'zero', 'zero', 'zero', 'decimal', 'seven', 'five', 'negate', 'enter'])
  for (const v of [1, '', '.', '-', '1,200', '3.4.5', '1E2', '1 2', '1\nCLEAR', '4'.repeat(101)]) {
    assert.throws(() => numberKeys(v))
  }
})
