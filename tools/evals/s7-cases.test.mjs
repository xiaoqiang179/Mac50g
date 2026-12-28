import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { a3Cases, a3Group, exploration, pairedTrials, taskFor, trialFor, trials } from './s7-cases.mjs'

test('A3 pairs 48 new slots and 12 separate regression slots without changing the route', () => {
  const seen = new Set([...Object.values(pairedTrials), ...Object.values(trials),
    ...Object.values(exploration).map(([, intent]) => intent)])
  const counts = { fresh: 0, regression: 0 }
  for (const [task, [fixture, intent]] of Object.entries(a3Cases)) {
    assert.equal(seen.has(intent), a3Group(task) === 'regression')
    for (const round of [1, 2, 3]) for (const arm of ['old', 'new']) {
      const id = arm + task + '-' + round
      const group = a3Group(task)
      assert.deepEqual(trialFor(id, fixture === 'foreground'), { arm, fixture, group, task, round, intent })
      assert.throws(() => trialFor(id, fixture !== 'foreground'))
      counts[group]++
    }
  }
  assert.deepEqual(counts, { fresh: 48, regression: 12 })
  for (const id of ['newlogic-0', 'oldlogic-4', 'newconstructor-1', 'oldpilot-2']) assert.throws(() => trialFor(id))
})
import { checkIsolation } from './sandbox-isolation.mjs'

test('freeze three independent requests per case without expected results or replay instructions', () => {
  const requests = new Set()
  for (const [task, intent] of Object.entries(trials)) {
    for (const round of [1, 2, 3]) {
      const id = task + '-' + round
      assert.deepEqual(taskFor(id), { task, intent, round })
      requests.add(id)
    }
  }
  assert.equal(requests.size, 15)
  for (const value of ['sine-4', 'sine-01', 'other-1', 'constructor-2', '../sine-1', 'plot-2/extra', undefined])
    assert.throws(() => taskFor(value))
})

test('block the synthetic foreground value and host fields on the outbound path', () => {
  checkIsolation({ messages: [{ content: 'trace-7391-1 and 17391' }] })
  for (const content of ['stack level one = 7391', { object: { nibblesBase64: '' } }, [{ controlSocket: '' }],
    { paperID: 'private' }, { socketPath: 'private' }, { authorization: 'private' }])
    assert.throws(() => checkIsolation({ messages: [{ content }] }))
})

test('pair the same five unseen prompts and fixtures across two builds, separate from regressions', () => {
  const files = new Set()
  assert.equal(new Set([...Object.values(trials), ...Object.values(pairedTrials)]).size, 10)
  for (const [task, intent] of Object.entries(pairedTrials)) {
    for (const arm of ['base', 'fix']) for (const round of [1, 2, 3]) {
      const id = arm + task + '-' + round
      const fixture = ['sqrt', 'angle'].includes(task) ? 'sandbox' : 'ready'
      assert.match(id, /^[a-z]+-[1-3]$/)
      assert.deepEqual(trialFor(id), { arm, fixture, task, round, intent })
      files.add([arm, task, round].join('-'))
      assert.throws(() => trialFor(id, true))
    }
  }
  assert.equal(files.size, 30)
  for (const id of ['angle-1', 'fixsine-1', 'basecurve-0', 'fixfault-4', 'readybasepaper-2', '../fixsqrt-1'])
    assert.throws(() => trialFor(id))
  assert.deepEqual(trialFor('sine-1'), { arm: 'sandbox', ...taskFor('sine-1') })
  assert.deepEqual(trialFor('sine-1', true), { arm: 'foreground', ...taskFor('sine-1') })
  assert.deepEqual(trialFor('readysine-1'), { arm: 'ready', ...taskFor('sine-1') })
})

test('isolate the A2 pilots and reject a mismatched device before any provider access', () => {
  for (const [task, [fixture, intent]] of Object.entries(exploration)) {
    const id = 'pilot' + task + '-1'
    const foreground = fixture === 'foreground'
    assert.deepEqual(trialFor(id, foreground), { arm: 'pilot', fixture, task, round: 1, intent })
    assert.throws(() => trialFor(id, !foreground))
    assert.throws(() => trialFor(id + '1', foreground))
    assert(!Object.hasOwn(pairedTrials, task))
  }
})
