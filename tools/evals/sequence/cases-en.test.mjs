import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { runAssistant } from '../../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../../packages/mac50g-agent/dist/src/checkpoint.js'
import { preflightSequence } from '../../packages/mac50g-agent/dist/src/sequence/preflight.js'
import { cases, initial, version } from './cases-en.mjs'
import { cases as originals, initial as originalSetup } from './cases.mjs'
import { finishArgs } from './finish-fixture.mjs'
import { fixture, scene, sequenceSuite } from './preflight-fixtures.mjs'
import { sequenceTrial } from './trial-fixtures.mjs'

test('freeze the English Q01–Q16 requests separately and preserve the original scoring criteria', () => {
  assert.equal(version, 'sequence-16-en-v1')
  assert.equal(sequenceSuite().version, 'sequence-16-v1')
  assert.equal(sequenceSuite().cases, originals)
  assert.equal(sequenceSuite('en').cases, cases)
  for (const language of ['', 'EN', 'zh', null, 0]) assert.throws(() => sequenceSuite(language), RangeError)
  assert.deepEqual(initial, originalSetup)
  assert.notEqual(initial.stack, originalSetup.stack)
  assert.equal(cases.length, 16)
  const questions = cases.map(({ id, query }) => [id, query])
  assert.equal(createHash('sha256').update(JSON.stringify(questions)).digest('hex'),
    'ef3a1ae33f3b53069a9fb71d21040d093f934c2c862a43aaa046b7960be6430a')
  for (const [index, { query, ...criteria }] of cases.entries()) {
    const { query: original, ...reference } = originals[index]
    assert.doesNotMatch(query, /\p{Script=Han}/u)
    assert.notEqual(query, original)
    assert.deepEqual(criteria, reference)
    assert.notEqual(criteria.stack, reference.stack)
  }
})

test('both languages preflight identical operations, dependencies, input limits, generations and print order', () => {
  for (const [index, { id, query }] of cases.entries()) {
    const { steps, permit } = fixture(index, 'en')
    const original = fixture(index)
    assert.deepEqual(steps, original.steps, id)
    assert.deepEqual(permit, { ...original.permit, intent: query }, id)
    const trial = sequenceTrial(index, 'en')
    const source = sequenceTrial(index)
    assert.equal(source.revision, id)
    assert.equal(trial.revision, version + ':' + id)
    assert.deepEqual(trial.task, { permit, goals: source.task.goals }, id)
    const plan = preflightSequence({ steps }, permit, scene)
    assert.deepEqual(plan.steps?.at(-1).expected, [...trial.task.goals, { level: 1 }], id)
    assert.deepEqual(plan, preflightSequence({ steps: original.steps }, original.permit, scene), id)
  }
  // Mutating this trial or proposal must not affect later runs of either suite.
  const copy = sequenceTrial(15, 'en')
  copy.task.goals[0].args[0].generation++
  copy.task.permit.prints.length = 0
  fixture(15, 'en').permit.prints[0].target.args[0].generation++
  for (const language of ['zh-Hans', 'en']) {
    const { task } = sequenceTrial(15, language)
    assert.equal(task.goals[0].args[0].generation, 1)
    assert.equal(task.permit.prints.length, 2)
    assert.equal(task.permit.prints[0].target.args[0].generation, 1)
  }
})

test('only the exact question for the selected trial can expose a device tool', async t => {
  const openCalculator = t.mock.fn(() => assert.fail('A scripted pause cannot open the calculator'))
  for (const language of ['zh-Hans', 'en']) {
    for (const [index, { query }] of sequenceSuite(language).cases.entries()) {
      for (const grant of ['zh-Hans', 'en']) {
        const result = await runAssistant({
          intent: query, language, checkpoint: createCheckpoint(), openCalculator,
          sequenceTrial: sequenceTrial(index, grant),
          provider: { name: 'script', async complete({ system, tools, messages }) {
            assert.match(system, language === 'en' ? /Answer in English/ : /Answer in Simplified Chinese/)
            assert.deepEqual(messages, [{ role: 'user', content: query }])
            const names = tools.map(tool => tool.name)
            assert.equal(names.includes('execute_sequence'), language === grant)
            assert.equal(names.includes('read_calculator'), language === grant)
            return { kind: 'tool_calls', calls: [{ id: 'hold', name: 'pause_request', arguments: { reason: 'unsupported' } }] }
          } },
        })
        assert.equal(result.status, 'rejected')
        assert.match(result.answer, language === 'en' ? /paused/ : /已暂停/)
        assert.deepEqual(result.keys, [])
      }
    }
  }
  assert.equal(openCalculator.mock.callCount(), 0)
})

test('English scripted claims report the same raw values and references as the original fixture', () => {
  for (const [values, prints] of [[[], 0], [['4'], 0], [['0'], 1], [['2', '0'], 2]]) {
    const claim = finishArgs(values, prints, 'en')
    const legacy = finishArgs(values, prints)
    assert.deepEqual(claim.values, values)
    assert.equal(claim.prints, prints)
    assert.deepEqual(claim.checks[0].evidence, legacy.checks[0].evidence)
    assert.doesNotMatch(JSON.stringify(claim), /\p{Script=Han}/u)
    assert.match(legacy.checks[0].requirement, /核对栈值/)
  }
})
