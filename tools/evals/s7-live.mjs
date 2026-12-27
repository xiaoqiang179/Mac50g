// The only paid routes are an inherited private sandbox or the isolated local baseline.
// A trial file is claimed once before the first request, even when the run fails.
import { strict as assert } from 'node:assert'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { basename, join } from 'node:path'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { openConversationLog } from '../packages/mac50g-agent/dist/src/conversation-log.js'
import { privateSandbox } from '../packages/mac50g-agent/dist/src/sandbox/client.js'
import { SandboxSession } from '../packages/mac50g-agent/dist/src/sandbox/session.js'
import { meteredFlash } from './flash.mjs'
import { taskFor } from './s7-cases.mjs'
import { checkIsolation } from './sandbox-isolation.mjs'

const path = process.env.MAC50G_SANDBOX_EVAL_DIR
const trial = process.env.MAC50G_S7_TRIAL
const write = (file, data) => writeFileSync(join(path, file), JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600 })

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
  const { task, round, intent } = taskFor(trial)
  const arm = foreground ? 'foreground' : 'sandbox'
  const name = arm + '-' + trial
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
  const header = { task, round, arm, file: basename(log.file), runId: log.runId }
  write(name + '.start.json', header)
  const forbidden = async () => assert.fail('Unexpected foreground access')
  const start = performance.now()
  let result, audit, failure
  try {
    if (foreground) {
      const { runForeground } = await import('./s7-foreground.mjs')
      ;({ result, audit } = await runForeground({ intent, provider, log, language, options }))
    } else {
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
  const report = { ...header, status: result?.status, verified: result?.verified, durationMs: Math.round(performance.now() - start),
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
