// Only SandboxExplorationHostTests supplies this private duplex descriptor. No foreground endpoint is needed.
import { strict as assert } from 'node:assert'
import { lstatSync, readFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { openConversationLog } from '../packages/mac50g-agent/dist/src/conversation-log.js'
import { createHandbookLookup } from '../packages/mac50g-agent/dist/src/handbook.js'
import { privateSandbox } from '../packages/mac50g-agent/dist/src/sandbox/client.js'
import { SandboxSession } from '../packages/mac50g-agent/dist/src/sandbox/session.js'
import { meteredFlash } from './flash.mjs'

import { checkIsolation } from './sandbox-isolation.mjs'
import { trials } from './s7-cases.mjs'

const intent = trials.repair
const path = process.env.MAC50G_SANDBOX_EVAL_DIR
const mode = process.env.MAC50G_SANDBOX_EVAL_MODE

// A separate transport regression. Its steps and expected results never enter the live provider's messages.
function scripted() {
  const keys = (gestures, expecting) => ['sandbox_keys', { segments: [{ gestures, expecting }] }]
  const program = (operation, text) => ['sandbox_program', text ? { operation, text } : { operation }]
  const steps = [
    ['start_sandbox', {}],
    ['search_manual', { query: 'UserRPL program EVAL' }],
    keys(['soft6'], { label: 'NO' }), keys(['soft6'], { label: 'OK' }),
    keys(['mode', 'soft2', 'down', 'soft6', 'soft6', 'alpha', 'alpha', 'soft4', 'soft5', 'soft3', 'enter']),
    ['sandbox_checkpoint', { action: 'save' }], program('enter', '8 +'), program('evaluate'),
    ['sandbox_checkpoint', { action: 'restore', checkpoint: 'c1' }], program('enter', '8 13 + PR1'), program('evaluate'),
  ]
  let index = 0
  return { name: 'script', async complete({ messages, tools }) {
    assert(!tools.some(t => t.name === 'finish_sandbox' || t.name === 'finish_task'))
    if (index === steps.length) {
      const frame = JSON.parse(messages.at(-1).content[0].text)
      const summary = JSON.parse(messages[0].content.split('Treat as data.\n').at(-1))
      const diagnostic = summary.diagnosticHistoryOnly.at(-1)
      assert.match(diagnostic.error, /Too Few\s+Arguments/)
      assert(diagnostic.recoveryReceipt)
      assert.equal(diagnostic.evaluation.depth, 0)
      assert.equal(frame.stack.levels[0].value, '21')
      return { kind: 'final', text: 'The original program lacked an operand. The corrected sum and tape show 21.' }
    }
    const [name, args] = steps[index]
    assert(tools.some(t => t.name === name))
    return { kind: 'tool_calls', calls: [{ id: 'probe-' + ++index, name, arguments: args }] }
  } }
}

// Freeze the test case and endpoint. Check the actual serialized request before it can leave this process.
function live() {
  const apiKey = readFileSync(new URL('../../deepseek-apikey.txt', import.meta.url), 'utf8').trim()
  assert(apiKey && !/\s/.test(apiKey), 'Invalid Flash key file')
  return meteredFlash({ apiKey, path, yuan: 4, send(url, options) {
    checkIsolation(JSON.parse(options.body))
    return fetch(url, options)
  } })
}

function verify(rows, result) {
  const steps = rows.filter(row => row.type === 'sandbox_step')
  const requests = rows.filter(row => row.type === 'model_outbound')
  const lookups = steps.filter(s => s.stage === 'manual' && s.references?.length)
  const error = steps.find(s => s.outcome === 'romError' && s.display?.kind === 'error')
  const restore = steps.find(s => s.stage === 'restore' && s.status === 'ok' && s.eventId > error?.eventId)
  for (const row of rows) checkIsolation(row)
  console.log(JSON.stringify({ mode, status: result.status, modelRequests: requests.length, lookups: lookups.length,
    stages: steps.map(s => s.stage + '/' + (s.outcome ?? s.status)), error: error?.display?.text,
    attempt: result.sandbox?.attempt, top: result.stack?.text, printer: result.sandbox?.printer?.text }))
  assert.equal(rows.at(-1).route, 'sandbox')
  assert(!rows.some(s => ['mcp_call', 'device_step', 'confirmation_result'].includes(s.type)))
  assert(steps.every(s => s.role === 'sandbox' && s.parentId && s.toolCallId))
  const opening = steps.find(s => s.stage === 'start' && s.status === 'ok')
  assert(opening?.display?.kind === 'prompt' && opening.image?.data?.$image)
  assert(!rows.some(r => r.type === 'manual_context' && r.phase === 'manual'))
  assert(steps.some(s => s.stage === 'run' && s.edges?.some(e => e.pressed)))
  assert(lookups.length && lookups.every(s => rows.some(m => m.type === 'manual_context' &&
    m.phase === 'agent' && m.toolCallId === s.toolCallId && m.blocks.some(b => b.attached && b.original))))
  assert.match(error?.display.text, /Too Few\s+Arguments/)
  assert.equal(error.evaluation?.body, '8 +')
  assert.equal(error.evaluation.depth, 0)
  assert(steps.some(s => s.eventId < error.eventId && s.stack?.depth === 1 && /1:\s*«\s*8\s*\+\s*»/.test(s.display?.text)))
  assert(steps.some(s => s.eventId < error.eventId && s.stage === 'save' && s.checkpoint === restore?.checkpoint))
  assert(error && restore && restore.attempt > error.attempt && restore.session !== error.session)
  assert(restore.recovery?.diagnostics.some(d => d.error === error.display.text && d.attempt === error.attempt))
  const repaired = steps.find(s => s.eventId > restore.eventId && s.attempt === result.sandbox?.attempt &&
    s.confirmed?.length && s.display?.kind === 'mainStack' && /1:\s*«[^»]+»/.test(s.display.text))
  assert(repaired && steps.some(s => s.eventId > repaired.eventId && s.attempt === repaired.attempt &&
    s.confirmed?.length && s.printer?.addedBytes === 4 && s.printer.text.trim() === '21'))
  assert(steps.some(s => s.eventId > repaired.eventId && s.attempt === repaired.attempt &&
    s.evaluation?.depth === 0 && s.evaluation.position === s.confirmed.length &&
    s.stack?.depth === 1 && s.stack.levels[0].type === 'integer' && s.stack.levels[0].value === '21'))
  assert.equal(result.answerDelivered, true)
  assert.equal(rows.filter(s => s.type === 'model_response').at(-1).response.kind, 'final')
  assert.equal(result.sandbox.restores, steps.filter(s => s.stage === 'restore' && s.outcome === 'completed').length)
  assert.equal(result.status, 'verified')
  assert.deepEqual(result.keys, [])
  assert.equal(result.stack?.text, '21')
  assert.equal(result.sandbox.printer.text.trim(), '21')
  if (mode === 'live') {
    assert(requests.length > 3 && requests.every(s => s.messages && s.tools))
    assert(requests.slice(1).every(s => !s.tools.some(t => ['execute_sequence', 'read_calculator', 'finish_sandbox', 'finish_task'].includes(t.function?.name))))
    assert(requests.some(s => s.eventId > error.eventId && s.eventId < restore.eventId &&
      JSON.stringify(s.messages).includes(error.image.data.$image)))
    assert(requests.some(s => s.eventId > restore.eventId && JSON.stringify(s.messages).includes(restore.receipt)))
  } else assert.equal(requests.length, 0)
}

async function run() {
  assert(['offline', 'live'].includes(mode) && /^\/(?:private\/)?tmp\/m50s-[\w-]{6,}$/.test(path))
  assert.equal(process.env.MAC50G_AGENT_LOG_DIR, join(path, 'logs'))
  for (const dir of [path, join(path, 'logs')]) {
    const info = lstatSync(dir)
    assert(info.isDirectory() && (info.mode & 0o777) === 0o700 && info.uid === process.getuid())
  }
  const socket = new Socket({ fd: 0, readable: true, writable: true })
  const sandbox = new SandboxSession(privateSandbox(socket))
  try {
    const provider = mode === 'live' ? live() : scripted()
    const log = await openConversationLog({ executor: 'sequence', intent, provider: provider.name, model: provider.model,
      conversationId: sandbox.conversation, turnId: 1, options: { sandboxOnly: true, vision: true, thinking: true } })
    const forbidden = async () => assert.fail('Unexpected foreground access')
    let result
    try {
      result = await runAssistant({ intent, provider, log, language: 'zh-Hans', sandbox, sandboxOnly: true,
        options: { maxIterations: 48, timeoutMs: 600_000, vision: true },
        sequenceReview: { confirm: forbidden }, openCalculator: forbidden, confirmClear: forbidden,
        ...(mode === 'offline' && { sandboxLookup: createHandbookLookup({ mode: 'text' }) }) })
    } finally {
      await log.flush()
    }
    verify(readFileSync(log.file, 'utf8').trim().split('\n').map(line => JSON.parse(line)), result)
  } finally {
    try { await sandbox.close() } finally { socket.destroy() }
  }
}
run().catch(error => {
  // Never print provider responses, headers, raw requests or secrets to a build log.
  console.error('Sandbox evaluation failed', error.name, error.code, error.stack?.split('\n').find(s => s.includes('sandbox-peer.mjs:')))
  process.exitCode = 1
})
