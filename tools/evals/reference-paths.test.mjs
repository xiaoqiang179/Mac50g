import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { englishPath, references } from './reference-paths.mjs'
import { suiteCards } from './score.mjs'

const rows = references()
const normalize = text => text.normalize('NFKC').replace(/\s+/g, '')
const numbers = text => text.normalize('NFKC').match(/\d+(?:\.\d+)?/g) ?? []

test('English path notes pair with all 131 turns and share only the original device paths', () => {
  assert.deepEqual(rows.map(row => row.id), [...suiteCards('full').ids, ...suiteCards('sim').ids])
  const turns = rows.flatMap(row => row.en.path.turns)
  assert.equal(turns.length, 131)
  assert.equal(turns.flatMap(turn => turn.path).length, 327)
  assert.equal(turns.filter(turn => !turn.path.length).length, 21)
  assert.equal(turns.flatMap(turn => turn.segments?.flat() ?? []).length, 1120)
  for (const { id, en, 'zh-Hans': original } of rows) {
    const { note, source, turns, ...mechanics } = en.path
    const { note: oldNote, source: oldSource, turns: oldTurns, ...expected } = original.path
    assert.doesNotMatch(JSON.stringify(en), /\p{Script=Han}/u, id)
    assert.deepEqual(mechanics, expected, id)
    assert.deepEqual(numbers(note), numbers(oldNote), id)
    assert.deepEqual(numbers(source), numbers(oldSource), id)
    for (const [i, { path, check, ...keys }] of turns.entries()) {
      const { path: steps, check: originalCheck, ...expectedKeys } = oldTurns[i]
      assert.deepEqual(keys, expectedKeys, id)
      assert.deepEqual(numbers(check), numbers(originalCheck), id)
      steps.forEach((step, j) => {
        assert.deepEqual(numbers(path[j]), numbers(step), id)
        if (!/\p{Script=Han}/u.test(step)) assert.equal(normalize(path[j]), normalize(step), id)
      })
    }
    if (en.card.lane === 'sim') {
      assert.equal('setupKeys' in en.path, false)
      assert.ok(turns.every(turn => !('segments' in turn)))
    }
  }
})

test('reject misplaced notes and attempts to override keys, setup, or segment counts', () => {
  const notes = JSON.parse(readFileSync(new URL('paths-en.jsonl', import.meta.url), 'utf8').split('\n')[0])
  const path = rows[0]['zh-Hans'].path
  for (const change of [{ id: 'other' }, { setupKeys: [] }, { count: 0 }, { turns: [] }, { note: ' ' }]) {
    assert.throws(() => englishPath(path, { ...notes, ...change }), /path/)
  }
  for (const change of [{ path: [] }, { count: 0 }, { segments: [] }, { check: ' ' }, { check: path.turns[0].check }]) {
    assert.throws(() => englishPath(path, { ...notes, turns: [{ ...notes.turns[0], ...change }] }), /checkpoint/)
  }
})

test('the standalone reviewer shows an English case and its key segments from any directory', () => {
  const file = fileURLToPath(new URL('reference-paths.mjs', import.meta.url))
  const review = JSON.parse(execFileSync(process.execPath, [file, 'calc-01'], { cwd: tmpdir(), encoding: 'utf8' }))
  assert.equal(review.path.turns[0].segments.length, 3)
  assert.equal(review.path.count, 13)
  assert.deepEqual(review, rows.find(row => row.id === 'calc-01').en)
})
