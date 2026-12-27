// Isolated ROM regression. The fixed planner and independent approval driver never call a provider.
import assert from 'node:assert/strict'
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { rpnDec, sendKeys, waitForScreen } from './host.mjs'
import { entryKeys } from '../packages/mac50g-agent/dist/src/rpn-entry.js'
import { emptyHandbook } from '../packages/mac50g-agent/dist/src/handbook-content.js'
import { Mac50gMCPClient } from '../packages/mac50g-agent/dist/src/mcp-client.js'
import { privateSandbox } from '../packages/mac50g-agent/dist/src/sandbox/client.js'
import { readSequenceSnapshot } from '../packages/mac50g-agent/dist/src/sequence/readback.js'
import { startWebServer } from '../packages/mac50g-agent/dist/src/web.js'

const directory = process.env.MAC50G_HANDOFF_EVAL_DIR
assert(/^\/(?:private\/)?tmp\/m50h-[\w-]{6,}$/.test(directory))
const logs = join(directory, 'logs')
assert.equal(process.env.MAC50G_AGENT_LOG_DIR, logs)
for (const dir of [directory, logs]) {
  const status = lstatSync(dir)
  assert(status.isDirectory() && (status.mode & 0o777) === 0o700 && status.uid === process.getuid())
}
const serverEntry = fileURLToPath(new URL('../packages/mac50g-mcp/dist/src/index.js', import.meta.url))
const socketPath = join(directory, 'control.sock')
assert(lstatSync(socketPath).isSocket())
const channel = new Socket({ fd: 0, readable: true, writable: true })
const presses = () => readFileSync(join(directory, 'edges.txt'), 'utf8').split('\n').filter(Boolean)
const save = (name, data) => writeFileSync(join(directory, name), data, { mode: 0o600, flag: 'wx' })

async function foreground(name, actions) {
  const client = new Mac50gMCPClient({ command: process.execPath, args: [serverEntry],
    env: { MAC50G_CONTROL_SOCKET: socketPath } })
  try {
    await client.connect(AbortSignal.timeout(8000))
    await actions?.(client)
    await waitForScreen(client)
    const snapshot = await readSequenceSnapshot(client, { passive: true })
    assert.equal(snapshot.issue, undefined, snapshot.issue)
    if (name) save(name + '.png', Buffer.from(snapshot.frame.lcd.data, 'base64'))
    return { levels: snapshot.stack.levels.map(l => l.value), paper: snapshot.paper.text,
      display: snapshot.frame.display.text, bytes: snapshot.paper.bytes }
  } catch (error) {
    const frame = await client.callTool('read_display', {})
    console.error('Last foreground display', JSON.stringify(frame.text))
    if (frame.pngBase64) save('unexpected.png', Buffer.from(frame.pngBase64, 'base64'))
    throw error
  } finally { await client.close() }
}

function script(kind) {
  const keys = gestures => ['sandbox_keys', { segments: [{ gestures }] }]
  const enter = text => ['sandbox_program', { operation: 'enter', text }]
  const evaluate = ['sandbox_program', { operation: 'evaluate' }]
  const program = kind === 'approve' ? { goal: 'repair', original: '8 +', emptyStack: true, restore: true }
    : kind === 'document' ? { goal: 'run', emptyStack: true } : undefined
  const steps = [['start_sandbox', program ? { program } : {}], keys(['soft6']), keys(['soft6']), keys(rpnDec)]
  if (kind === 'approve') {
    steps.push(['sandbox_checkpoint', { action: 'save' }], enter('8 +'), evaluate,
      ['sandbox_checkpoint', { action: 'restore', checkpoint: 'c1' }], enter('11 10 +'), evaluate)
  } else if (kind === 'document') {
    steps.push(enter('6 7 *'), evaluate)
  } else steps.push(keys(['two', 'enter', 'three', 'add']))
  if (kind === 'approve' || kind === 'document') steps.push(enter('PR1'), evaluate)
  let i = 0
  return { name: 'script', async complete({ messages, tools }) {
    assert(!tools.some(t => t.name === 'execute_sequence' || t.name === 'document'))
    const [name, args] = steps[i] ?? (() => {
      const frame = JSON.parse(messages.at(-1).content[0].text)
      const expected = kind === 'approve' ? '21' : kind === 'document' ? '42' : '5'
      assert.equal(frame.stack?.levels[0].value, expected, frame.display?.text)
      return ['finish_sandbox', { receipt: frame.receipt, values: [expected],
        printed: kind === 'approve' || kind === 'document', restores: +(kind === 'approve'),
        checks: [{ requirement: 'Check the private result', status: 'met', evidence: [frame.receipt],
          finding: 'Measured {{f1}}.' }], answer: 'The private result is {{f1}}.' }]
    })()
    assert(tools.some(t => t.name === name), name)
    return { kind: 'tool_calls', calls: [{ id: 'handoff-' + ++i, name, arguments: args }] }
  } }
}

let kind
const server = await startWebServer({
  port: 0, serverEntry, socketPath, webDist: join(directory, 'unused'), maxIterations: 20, timeoutMs: 120_000,
  createProvider: () => script(kind), sandbox: privateSandbox(channel),
  sandboxLookup: () => async () => ({ ...emptyHandbook(), references: [] }),
})
const post = (path, body) => fetch(server.url + '/api/' + path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const receipts = []
async function stream(path, body, onReview) {
  const reply = await post(path, body)
  assert.equal(reply.status, 200)
  const decoder = new TextDecoder()
  let buffer = '', done, reviews = 0
  for await (const chunk of reply.body) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split('\n\n')
    buffer = lines.pop()
    for (const line of lines) {
      const event = JSON.parse(line.slice(6))
      if (event.type === 'error') assert.fail(event.message)
      if (event.type === 'confirmation') {
        assert(onReview && ++reviews === 1)
        await onReview(event)
      }
      if (event.type === 'done') done = event.result
    }
  }
  assert(done && !buffer)
  if (onReview) assert.equal(reviews, 1, done.answer)
  return done
}

try {
  const initial = await foreground('foreground-before', async client => {
    await waitForScreen(client, text => text.includes('Try To Recover Memory?'))
    await sendKeys(client, ['soft6'])
    await waitForScreen(client, text => text.includes('Memory Clear'))
    await sendKeys(client, ['soft6'])
    await waitForScreen(client, text => text.includes('ALG'))
    // A document runs at the app's selected speed. Establish the stack
    // before typing DEC rather than crossing a dialog transition in a timed batch.
    await sendKeys(client, ['mode'])
    await waitForScreen(client, text => text.includes('CALCULATOR MODES') && text.includes('F2: CHOOS'))
    await sendKeys(client, ['soft2'])
    await waitForScreen(client, text => text.includes('Algebraic') && text.includes('RPN'))
    await sendKeys(client, ['down', 'enter'])
    await waitForScreen(client, text => text.includes('CALCULATOR MODES') && text.includes('RPN') && text.includes('F6: OK'))
    await sendKeys(client, ['soft6'])
    await waitForScreen(client, text => text.includes('{HOME}') && !text.includes('ALG'))
    await sendKeys(client, entryKeys('DEC'))
    await waitForScreen(client, text => /^RAD .*DEC R=/.test(text) && !text.includes('ALG'))
    await sendKeys(client, ['seven', 'three', 'enter'])
  })
  assert.deepEqual(initial.levels, ['73'])
  assert.equal(initial.bytes, 0)
  for (kind of ['decline', 'stale', 'approve', 'document']) {
    if (kind === 'approve') {
      // Exercise the slowest foreground without changing the sandbox or the setup driver.
      save('slow.request', '')
      const ready = join(directory, 'slow.ready')
      for (let i = 0; i < 100 && !existsSync(ready); i++) await wait(50)
      assert(existsSync(ready))
    }
    const before = presses()
    const base = { conversationId: 'isolated-' + kind, language: 'en', debugLink: true }
    const result = await stream('run', { ...base, provider: 'openai', apiKey: 'offline', sandboxOnly: true,
      intent: 'Check a private calculation before deciding what to do with it.' })
    assert.equal(result.status, 'verified', result.answer)
    assert.deepEqual(result.keys, [])
    assert.deepEqual(presses(), before)
    save('private-' + kind + '.png', Buffer.from(result.sandbox.image.data, 'base64'))
    const document = kind === 'document'
    assert(result.handoff?.document && (document || result.handoff.apply), JSON.stringify(result.handoff))
    const payload = { ...base, action: document ? 'document' : 'apply', ticket: result.handoff.ticket }
    let review, observed = before
    const terminal = await stream('handoff', payload, document ? undefined : async event => {
      assert.equal(event.handoff, true)
      assert.deepEqual(presses(), before)
      assert.equal(event.preservedDepth, 1)
      assert.deepEqual(event.operations, kind === 'approve'
        ? ['PUSH 11', 'PUSH 10', '+', 'PR1'] : ['PUSH 2', 'PUSH 3', '+'])
      assert.equal(event.prints.length, +(kind === 'approve'))
      const { id, operations, prints, preservedDepth } = event
      review = { operations, prints, preservedDepth }
      assert.equal((await post('confirm', { id, approved: true, source: 'automatic' })).status, 409)
      assert.deepEqual(presses(), before)
      if (kind === 'stale') {
        const reentry = await foreground('foreground-reentered', client =>
          sendKeys(client, ['backspace', 'seven', 'three', 'enter']))
        assert.deepEqual(reentry, initial)
        observed = presses()
        assert.equal(observed.length - before.length, 8)
      }
      assert.equal((await post('confirm', { id, approved: kind !== 'decline' })).status, 200)
    })
    assert.equal((await post('handoff', payload)).status, 409)
    let readback
    const edges = presses().slice(observed.length)
    if (document) {
      assert.match(terminal.answer, /Opened/)
      assert.equal(terminal.verified, false)
      assert.deepEqual(edges, [])
    } else if (kind === 'approve') {
      assert.equal(terminal.status, 'verified', terminal.answer)
      assert.equal(terminal.stack.text, '21')
      const taps = ['one', 'one', 'enter', 'one', 'zero', 'enter', 'add',
        'alpha', 'symbolic', 'alpha', 'squareRoot', 'one', 'enter']
      assert.deepEqual(edges, taps.flatMap(key => ['+' + key, '-' + key]))
      readback = await foreground('foreground-applied')
      assert.deepEqual(readback.levels, ['21', '73'])
      assert.equal(readback.bytes, 4)
      assert.equal(readback.paper, '21')
    } else {
      assert.equal(terminal.verified, false)
      assert.deepEqual(edges, [])
      readback = await foreground('foreground-' + kind)
      assert.deepEqual(readback, initial)
    }
    receipts.push({ kind, private: result.stack?.text, tape: result.sandbox.printer.text, review,
      foregroundTaps: edges.length / 2, response: terminal.answer, readback })
    console.log('Handoff', JSON.stringify(receipts.at(-1)))
  }
  const records = readdirSync(logs).map(path => readFileSync(join(logs, path), 'utf8'))
  assert.equal(records.length, 8)
  assert(records.every(log => log.includes('"run_end"') && !log.includes('"ticket"')))
  assert(records.some(log => log.includes('"stage":"handoff"') && log.includes('"status":"opened"')))
  save('receipts.json', JSON.stringify(receipts, null, 2))
} finally {
  await server.close()
  channel.destroy()
}
