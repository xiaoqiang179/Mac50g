// The only paid routes are an inherited private sandbox or the isolated local baseline.
// A trial file is claimed once before the first request, even when the run fails.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { basename, join } from 'node:path'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { openConversationLog } from '../packages/mac50g-agent/dist/src/conversation-log.js'
import { privateSandbox } from '../packages/mac50g-agent/dist/src/sandbox/client.js'
import { SandboxSession } from '../packages/mac50g-agent/dist/src/sandbox/session.js'
import { meteredFlash } from './flash.mjs'
import { trialFor } from './s7-cases.mjs'
import { checkIsolation } from './sandbox-isolation.mjs'
import { rpnDec } from './host.mjs'

const path = process.env.MAC50G_SANDBOX_EVAL_DIR
const trial = process.env.MAC50G_S7_TRIAL
const write = (file, data) => writeFileSync(join(path, file), JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600 })

// Catch a swapped or overwritten dist even if two checkouts use the same trial names.
function agentBuild() {
  const src = new URL('../packages/mac50g-agent/dist/src/', import.meta.url)
  const hash = createHash('sha256')
  for (const file of readdirSync(src, { recursive: true }).filter(f => f.endsWith('.js')).sort())
    hash.update(file).update('\0').update(readFileSync(new URL(file, src))).update('\0')
  return hash.digest('hex')
}

// Match the foreground fixture before starting a different, model-controlled task.
// Never add preparation messages, setup keys or their receipts to that task.
async function prepare(sandbox) {
  const setup = sandbox.begin()
  const boot = await setup.perform({ action: 'start' })
  assert.equal(boot.display.kind, 'prompt')
  for (const keys of [['soft6'], ['soft6'], rpnDec]) {
    const screen = await setup.perform({ action: 'run', segments: [{ gestures: keys.map(key => ({ key })) }] })
    assert.deepEqual(screen.confirmed, keys.map(key => [key]))
  }
  const { display, stack, printer, image } = setup.latest
  assert.equal(display.kind, 'mainStack')
  assert.match(display.text, /^RAD .*DEC R=/)
  assert.equal(display.modifiers, 0)
  assert.equal(stack.depth, 0)
  assert.equal(printer.bytes, 0)
  return { display, stack, image, bytes: printer.bytes }
}

async function main() {
  const foreground = process.argv[2] === '--live-foreground'
  assert(foreground ? process.argv.length === 3 : process.argv.length === 2 &&
    process.env.MAC50G_SANDBOX_EVAL_MODE === 'series')
  assert(/^\/(?:private\/)?tmp\/m50s-[\w-]{6,}$/.test(path))
  const logs = join(path, 'logs')
  assert.equal(process.env.MAC50G_AGENT_LOG_DIR, logs)
  for (const dir of [path, logs]) {
    const info = lstatSync(dir)
    assert(info.isDirectory() && (info.mode & 0o777) === 0o700 && info.uid === process.getuid())
  }
  const { arm, fixture, task, round, intent } = trialFor(trial, foreground)
  const ready = (fixture ?? arm) === 'ready'
  const name = [arm, task, round].join('-')
  const language = 'zh-Hans'
  const options = { maxIterations: 48, timeoutMs: 600_000, vision: true }
  const apiKey = readFileSync(new URL('../../deepseek-apikey.txt', import.meta.url), 'utf8').trim()
  assert(apiKey && !/\s/.test(apiKey))
  let upper = 0, calls = 0
  const http = []
  const provider = meteredFlash({ apiKey, path, yuan: 16,
    onCharge(amount) { upper += amount; if (amount > 0) calls++ },
    async send(url, request) {
      if (!foreground) checkIsolation(JSON.parse(request.body))
      const response = await fetch(url, request)
      http.push(response.status)
      return response
    },
  })
  provider.checkBudget()
  const socket = foreground ? undefined : new Socket({ fd: 0, readable: true, writable: true })
  const sandbox = socket && new SandboxSession(privateSandbox(socket))
  const log = await openConversationLog({ executor: 'sequence', intent, provider: provider.name, model: provider.model,
    conversationId: sandbox?.conversation, turnId: 1, options: { ...options, sandboxOnly: !foreground, thinking: true } })
  const header = { task, round, arm, file: basename(log.file), runId: log.runId, fixture, build: agentBuild() }
  write(name + '.start.json', header)
  const forbidden = async () => assert.fail('Unexpected foreground access')
  let start = performance.now()
  let result, audit, failure
  try {
    if (foreground) {
      const { runForeground } = await import('./s7-foreground.mjs')
      ;({ result, audit } = await runForeground({ intent, provider, log, language, options }))
    } else {
      if (ready) {
        audit = { before: await prepare(sandbox) }
        start = performance.now()
      }
      result = await runAssistant({ intent, provider, log, language, sandbox, sandboxOnly: true, options,
        sequenceReview: { confirm: forbidden }, openCalculator: forbidden, confirmClear: forbidden })
    }
  } catch (error) {
    failure = { type: error.name, reason: error.reason === 'budget' ? 'budget' : undefined }
    audit = error.audit
  } finally {
    try { await log.flush(); await sandbox?.close() } finally { socket?.destroy() }
  }
  const rows = readFileSync(log.file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  if (!foreground) {
    for (const row of rows) checkIsolation(row)
    assert(!rows.some(s => ['mcp_call', 'device_step', 'confirmation_result'].includes(s.type)))
    assert(rows.filter(s => s.type === 'sandbox_step').every(s => s.role === 'sandbox' && s.parentId && s.toolCallId))
    assert(!result?.keys?.length)
  }
  const report = { ...header, status: result?.status, verified: result?.verified,
    answerDelivered: result?.answerDelivered, durationMs: Math.round(performance.now() - start),
    http, calls, upper, failure }
  write(name + '.json', { ...report, audit })
  console.log('S7', JSON.stringify(report))
  // Incomplete model runs remain in the denominator. Infrastructure errors stop the driver.
  if (failure || !calls || rows.at(-1)?.type !== 'run_end') process.exitCode = 1
}

main().catch(error => {
  console.error('S7 evaluation stopped', error.name, error.code,
    error.stack?.split('\n').find(s => s.includes('s7-live.mjs:')))
  process.exitCode = 1
})
