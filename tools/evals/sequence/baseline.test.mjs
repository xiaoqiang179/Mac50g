import assert from 'node:assert/strict'
import test from 'node:test'
import { checkRecord } from './baseline.mjs'

test('a complete trial requires a final state, cumulative transitions, call count, and unlock receipt', () => {
  const edges = [{ key: 'one', down: true }, { key: 'one', down: false }]
  const record = { id: 'Q01', finished: 'done', edges, attempts: [{ steps: [{}], edges }],
    calls: [{ name: 'press_keys' }, { name: 'unlock_input' }] }
  checkRecord(record, 'Q01')
  for (const patch of [
    { id: 'Q02' }, { finished: null }, { edges: [] }, { attempts: [] },
    { calls: record.calls.slice(1) }, { calls: record.calls.slice(0, 1) },
    { calls: [{ name: 'press_keys', error: true }, { name: 'unlock_input' }] },
  ]) assert.throws(() => checkRecord({ ...record, ...patch }, 'Q01'))
})
