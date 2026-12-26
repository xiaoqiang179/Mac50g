import assert from 'node:assert/strict'
import { test } from 'node:test'
import { numberKeys } from '../src/number-entry.js'

test('Encode literal decimals with the sign after the digits and exactly one confirmation', () => {
  assert.deepEqual(numberKeys('140000'), ['one', 'four', 'zero', 'zero', 'zero', 'zero', 'enter'])
  assert.deepEqual(numberKeys(' −.5 '), ['zero', 'decimal', 'five', 'negate', 'enter'])
  assert.deepEqual(numberKeys('+12.'), ['one', 'two', 'decimal', 'enter'])
  assert.deepEqual(numberKeys('-20000.75'),
    ['two', 'zero', 'zero', 'zero', 'zero', 'decimal', 'seven', 'five', 'negate', 'enter'])
  for (const v of [1, '', '.', '-', '1,200', '3.4.5', '1E2', '1 2', '1\nCLEAR', '4'.repeat(101)]) {
    assert.throws(() => numberKeys(v))
  }
})
