import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { meteredFlash } from './flash.mjs'

test('Flash 仅发送至指定模型，按用量结算；丢失响应后即使重启也不能突破总预算', async t => {
  const path = mkdtempSync(join(tmpdir(), 'mac50g-budget-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  let count = 0
  const send = async (url, init) => {
    count++
    const data = JSON.parse(init.body)
    assert.equal(data.model, 'deepseek-flash')
    assert.equal(data.max_tokens, 2048)
    assert.equal(init.redirect, 'error')
    if (count > 1) throw Error('offline')
    const blocks = [
      { choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 20, completion_tokens: 3, total_tokens: 23 } },
    ]
    return new Response(blocks.map(x => 'data: ' + JSON.stringify(x) + '\n\n').join('') + 'data: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } })
  }
  const call = () => meteredFlash({ apiKey: 'local-only', path, yuan: 3, send })
    .complete({ system: 'test', tools: [], messages: [{ role: 'user', content: 'test' }] })
  assert.equal((await call()).text, 'ok')
  assert.equal(JSON.parse(readFileSync(join(path, 'budget.json'))).upper, 64)
  await assert.rejects(call())
  await assert.rejects(call(), /预算/)
  assert.equal(count, 2)
})
