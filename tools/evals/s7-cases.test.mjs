import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { taskFor, trials } from './s7-cases.mjs'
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
