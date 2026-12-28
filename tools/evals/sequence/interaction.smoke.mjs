// Compare control and long-form calculations on an isolated ROM. These are test inputs only.
// The user task is graded by measured stack and paper, independently of the chosen gestures.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeStackObject } from '../../packages/shared/dist/src/index.js'
import { encodeObject } from '../../packages/mac50g-agent/dist/src/sequence/object.js'
import { encodeCommand } from '../../packages/mac50g-agent/dist/src/sequence/command.js'

const [root, formula] = JSON.parse(readFileSync(new URL('interaction-baseline.json', import.meta.url)))
const keys = step => 'push' in step ? encodeObject(step.push).keys : encodeCommand(step.cmd).keys

test('ROM reference measurements retain the initial object and round only the last value', () => {
  const rows = [
    { label: root.intent, segments: root.foreground[0].steps.map(keys) },
    { label: formula.intent, segments: '123.45 SQ 67.89 SQ + √ 9876.543 3. INV ^ + 2026. LN 365. LOG + / 1.0375 12 ^ * 8 RND'
      .split(' ').map(token => keys(/^\d/.test(token) ? { push: token } : { cmd: token })) },
  ]
  const frames = JSON.parse(execFileSync('python3', ['-B', '-m', 'tools.evals.sequence.encoding_probe'], {
    cwd: new URL('../../../', import.meta.url), input: JSON.stringify(rows), timeout: 120_000,
  }))
  const expected = [13, ((Math.hypot(123.45, 67.89) + Math.cbrt(9876.543)) /
    (Math.log(2026) + Math.log10(365))) * (1 + 3.75 / 100) ** 12]
  for (const [i, samples] of frames.entries()) {
    const last = samples.at(-1)
    assert.deepEqual(last.rpl.slice(1), samples[0].rpl)
    assert.equal(last.paper, '')
    const top = decodeStackObject(Buffer.from([...last.rpl[0]].map(n => parseInt(n, 16))).toString('base64'))
    assert.equal(Number(top.value), Number(expected[i].toFixed(8)))
  }
})
