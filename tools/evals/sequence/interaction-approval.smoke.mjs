// Use an actual local SSE stream and a private ROM. The scripted provider has no network access.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startWebServer } from '../../packages/mac50g-agent/dist/src/web.js'
import { withHost } from '../host.mjs'
import { edgeList, inspect, taps, unlocked } from './trial-device.mjs'

test('Automatic approval uses a measured batch once and cannot approve an opaque action', async t => {
  const logs = await mkdtemp(join(tmpdir(), 'm50-auto-'))
  const previous = process.env.MAC50G_AGENT_LOG_DIR
  process.env.MAC50G_AGENT_LOG_DIR = logs
  t.after(async () => {
    if (previous === undefined) delete process.env.MAC50G_AGENT_LOG_DIR
    else process.env.MAC50G_AGENT_LOG_DIR = previous
    await rm(logs, { recursive: true, force: true })
  })

  await withHost(['seven', 'enter'], async (client, edges) => {
    const before = await inspect(client)
    const steps = [{ push: '12' }, { push: '34' }, { cmd: '*' }]
    const decisions = [steps, [{ cmd: 'PR1' }]]
    const server = await startWebServer({
      port: 0, socketPath: '', serverEntry: '', webDist: logs, maxIterations: 4,
      createMCPClient: () => ({
        listTools: client.listTools.bind(client), callTool: client.callTool.bind(client),
        preview: client.preview.bind(client), async close() {},
      }),
      createProvider: () => ({
        name: 'script', async listModels() { return [] },
        async complete({ messages }) {
          await unlocked(client)
          const last = messages.at(-1)
          if (last.role === 'user') {
            return { kind: 'tool_calls', calls: [{ name: 'operate_calculator', id: 'local',
              arguments: { steps: decisions.shift(), purpose: 'Operate on the current stack.' } }] }
          }
          const data = JSON.parse(last.content)
          assert.equal(data.remaining, 0, data.error)
          return { kind: 'final', text: data.stack.levels[0].value }
        },
      }),
    })
    try {
      const post = (path, body) => fetch(server.url + '/api/' + path, {
        method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(45000),
      })
      const run = async intent => {
        const stream = await post('run', { intent, model: 'offline', apiKey: 'fixture', provider: 'openai',
          language: 'en', conversationId: 'local', vision: false })
        assert.equal(stream.status, 200)
        let pending = '', result
        const decisions = []
        for await (const data of stream.body.pipeThrough(new TextDecoderStream())) {
          const records = (pending + data).split('\n\n')
          pending = records.pop()
          for (const record of records) {
            const event = JSON.parse(record.slice(6))
            if (event.type === 'done') result = event.result
            if (event.type !== 'confirmation') continue
            assert.equal(event.kind, 'task')
            await unlocked(client)
            const reply = await post('confirm', { id: event.id, approved: true, source: 'automatic' })
            decisions.push(reply.status)
            if (event.highImpact) {
              assert.equal(reply.status, 409)
              assert.equal((await post('confirm', { id: event.id, approved: false })).status, 200)
            } else assert.equal(reply.status, 200)
          }
        }
        return { result, decisions }
      }
      const product = await run('Calculate 12 × 34')
      assert.deepEqual(product.decisions, [200])
      assert.equal(product.result.verified, true)
      assert.equal(product.result.answer, '408')
      const printed = await run('Print the top level')
      assert.equal(printed.result.status, 'rejected')
      assert.deepEqual(printed.decisions, [200, 409])
      const final = await inspect(client)
      assert.equal(final.stack.levels[0].value, '408')
      assert.deepEqual(final.identities.slice(1), before.identities)
      assert.deepEqual(final.paper, before.paper)
      assert.deepEqual(edgeList(edges), taps(['one', 'two', 'enter', 'three', 'four', 'enter', 'multiply']))
    } finally { await server.close() }
  })
})
