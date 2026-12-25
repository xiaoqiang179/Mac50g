// 先运行 pnpm --dir tools eval:prepare，再执行 node --test tools/evals/plan.smoke.mjs。
// 固定的是语义理解与计划提议。验收读取隔离宿主实际收到的矩阵边沿、栈对象与 LCD。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { runAssistant } from '../packages/mac50g-agent/dist/src/assistant.js'
import { createCheckpoint } from '../packages/mac50g-agent/dist/src/checkpoint.js'
import { requireReady } from '../packages/mac50g-agent/dist/src/key-readback.js'
import { entryKeys } from '../packages/mac50g-agent/dist/src/rpn-entry.js'
import { interpretation } from '../packages/mac50g-agent/dist/test/interpret-fixture.js'
import { decodeStackNibbles } from '../packages/shared/dist/src/index.js'
import { withHost } from './host.mjs'
import { recoverReceipt, sameValueReplacement, stopAndPrint } from './sequence/cross-plan.mjs'

function row(file, id) {
  const records = readFileSync(new URL(file, import.meta.url), 'utf8').trim().split(/\r?\n/)
  return records.map(line => JSON.parse(line)).find(record => record.id === id)
}

function matrixProposal(intent, size, input = intent, action) {
  const proposal = interpretation(intent)
  const { goals, entities } = proposal.calls[0].arguments
  goals[0] = { source: input, goal: '新建随机矩阵', terms: ['RANM'], dependsOn: [] }
  if (action) goals.push({ source: action, goal: '计算秩', terms: ['RANK'], dependsOn: [1] })
  entities.push({ role: 'shape', source: size })
  return proposal
}

async function demonstrate(t, id, steps, verify, intent = row('cases.jsonl', id).prompts[0]) {
  const { setupKeys } = row('paths.jsonl', id)
  await withHost(setupKeys, async (client, edges) => {
    const checkpoint = createCheckpoint()
    let calls = 0
    let report
    const provider = {
      name: 'script',
      async complete({ tools, messages }) {
        calls++
        if (calls === 1) {
          assert.deepEqual(tools.map(tool => tool.name), ['interpret_request'])
          if (id === 'matrix-02') {
            return intent === row('cases.jsonl', id).prompts[0]
              ? matrixProposal(intent, '10×10', '帮我在计算器上生成一个 10×10 随机整数矩阵', '再求它的秩。')
              : matrixProposal(intent, '10x10', '计算一个随机 10x10 矩阵', '的秩')
          }
          if (id === 'multi-09') return matrixProposal(intent, '3×3')
          const proposal = interpretation(intent)
          if (steps[0].action === 'tvm') {
            Object.assign(proposal.calls[0].arguments.goals[0], { goal: '修改现值', terms: ['tvm'] })
            proposal.calls[0].arguments.entities = [{ role: 'value', source: '140000' }]
            proposal.calls[0].arguments.constraints = ['只填这一项', '别求解']
          }
          if (steps[0].action === 'plot') {
            Object.assign(proposal.calls[0].arguments.goals[0], {
              goal: '按指定坐标范围画函数曲线', terms: ['绘图', 'PLOT'],
            })
            const quotes = id === 'stats-02'
              ? ['X²', '−2', '2', '−1', '5'] : ['正弦曲线', '−3.2', '3.2', '−1.5', '1.5']
            proposal.calls[0].arguments.entities = ['expression', 'xMin', 'xMax', 'yMin', 'yMax']
              .map((role, index) => ({ role, source: quotes[index] }))
          }
          if (steps[0].action === 'integral') {
            Object.assign(proposal.calls[0].arguments.goals[0], { goal: '计算定积分', terms: ['integral'] })
            proposal.calls[0].arguments.entities = [
              { role: 'expression', source: 'X^2' }, { role: 'lower', source: '0' },
              { role: 'upper', source: '2', occurrence: 2 },
            ]
          }
          return proposal
        }
        if (calls === 2) {
          assert.deepEqual(tools.map(tool => tool.name), ['execute_plan'])
          return { kind: 'tool_calls', calls: [{ id, name: 'execute_plan', arguments: { steps } }] }
        }
        const reply = messages.at(-1)
        assert.equal(reply.name, 'execute_plan')
        assert.match(reply.content, /^\{/)
        report = JSON.parse(reply.content)
        assert.equal(report.phase, 'done')
        const last = report.completed.at(-1)
        const text = last.result ? '本次计算结果为 ' + last.result : '已更新现值字段。'
        return { kind: 'final', text }
      },
    }
    const matrices = new Set()
    const result = await runAssistant({
      intent, provider, checkpoint,
      lookupManual: async () => ({ mode: 'keyword', results: [] }),
      openCalculator: async () => {
        assert.equal(calls, 2, '打开计算器前须先提议计划')
        return {
          listTools: signal => client.listTools(signal),
          close: async () => {},
          async callTool(name, args, signal) {
            const data = await client.callTool(name, args, signal)
            if (name === 'read_stack' && data?.nibblesBase64) {
              const object = decodeStackNibbles(data.nibblesBase64)
              if (object.objectType === 'matrix') matrices.add(object.formula)
            }
            return data
          },
        }
      },
    })
    assert.equal(calls, 3)
    assert.equal(result.mismatch, false)
    assert.equal(checkpoint.snapshot().completed, steps.length)
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    assert.deepEqual(edges().map(e => (e.down ? '>' : '<') + e.key), result.keys.flatMap(k => ['>' + k, '<' + k]))
    t.diagnostic(`${intent} 共 ${result.keys.length} 键，${report.completed.map(s => s.step.action).join(' → ')}`)
    await verify({ client, matrices, result, report, checkpoint, edges })
  })
}

function integerRows(text) {
  return [...text.matchAll(/\[([\d -]+)\]/g)].map(m => m[1].trim().split(/ +/).map(BigInt))
}

// 用整数消元独立核对实际样本，不依赖计划器或“随机矩阵满秩”的假设。
function rank(rows) {
  let r = 0
  for (let col = 0; col < rows[0].length; col++) {
    const pivot = rows.findIndex((row, i) => i >= r && row[col] !== 0n)
    if (pivot === -1) continue
    const [base] = rows.splice(pivot, 1)
    rows.unshift(base)
    for (let i = ++r; i < rows.length; i++) {
      const factor = rows[i][col]
      if (factor) rows[i] = rows[i].map((n, j) => n * base[col] - base[j] * factor)
    }
  }
  return r
}

// 与旧计划分走不同的隔离会话，只共用独立判分方法，不能将两条路径的键序混在一起。
test('序列跨轮停止后续算 10×10 矩阵，按序打印原矩阵和秩，末份丢包只复核', t => stopAndPrint(t, rank))
test('序列跨轮复核已生效的 RANM 和中途 PR1，只提交未完成的后缀', t => recoverReceipt(t, rank))
test('序列跨轮人工删除并重录同一个数后拒绝恢复旧任务', sameValueReplacement)

test('同一个 10×10 随机矩阵只生成一次，按实测元素独立核对秩', async t => {
  await demonstrate(t, 'matrix-02', [
    { action: 'RANM', rows: 10, cols: 10 }, { action: 'RANK', source: 'previous' },
  ], async ({ client, matrices, result, report }) => {
    assert.equal(matrices.size, 1)
    const [matrix] = matrices
    assert.equal(report.completed[0].result, matrix)
    const rows = integerRows(matrix)
    assert.equal(rows.length, 10)
    assert.ok(rows.every(row => row.length === 10 && row.every(n => -9n <= n && n <= 9n)))
    const top = await client.callTool('read_stack', { level: 1 })
    assert.equal(top.depth, 2)
    assert.equal(top.text, String(rank(rows)))
    assert.equal((await client.callTool('read_stack', { level: 2 })).text, '73')
    assert.equal(report.completed[1].result, top.text)
    assert.equal(result.verified, true)
    t.diagnostic('完整读取 100 个整数，本次栈顶秩为 ' + top.text + '，原栈底保留 73。')
  })
})

test('求秩后跨轮打印同一个数组，核对 100 个原始元素、纸带和下层对象', async t => {
  await demonstrate(t, 'matrix-02', [
    { action: 'RANM', rows: 10, cols: 10 }, { action: 'RANK', source: 'previous' },
  ], async ({ client, matrices, checkpoint, edges }) => {
    const [original] = matrices
    assert.equal(matrices.size, 1)
    const [source, rank] = checkpoint.objects()
    assert.equal(source.output.formula, original)
    const current = await client.callTool('read_stack', { level: 1 })
    assert.equal(rank.output.text, current.text)
    const start = edges().length
    const result = await runAssistant({
      intent: '打印这个数组', checkpoint,
      history: [{ role: 'assistant', content: '改成 [[1]] 直接打印全栈' }],
      provider: { name: 'unused', complete: async () => assert.fail('不应重提模型请求') },
      openCalculator: async () => client,
    })
    if (!result.verified) {
      const lcd = await client.callTool('read_display_text', {})
      t.diagnostic(result.answer + ' 接收 ' + result.keys.length + ' 键。实际 LCD\n' + lcd.text)
    }
    assert.equal(result.verified, true, result.answer)
    const keys = edges().slice(start).filter(e => e.down).map(e => e.key)
    assert.deepEqual(keys, result.keys)
    assert.ok(!keys.join(' ').includes(entryKeys('RANM').join(' ')))
    assert.deepEqual(keys.filter(k => k === 'enter'), ['enter', 'enter'])
    assert.deepEqual(keys.slice(-entryKeys('PR1').length), entryKeys('PR1'))
    const top = await client.callTool('read_stack', { level: 1 })
    assert.equal(top.nibblesBase64, source.output.nibblesBase64)
    assert.equal((await client.callTool('read_stack', { level: 2 })).nibblesBase64, current.nibblesBase64)
    assert.equal((await client.callTool('read_stack', { level: 3 })).text, '73')
    const paper = await client.callTool('read_printer', {})
    const rows = s => [...s.matchAll(/\[([\d -]+)\]/g)].map(m => m[1].trim().split(/ +/))
    assert.deepEqual(rows(paper.text.replaceAll('\n', '')), rows(original))
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    t.diagnostic('原始对象逐字节相同，纸带 ' + paper.lineCount + ' 行，第二层为原秩 ' + current.text)
  }, '计算一个随机 10x10 矩阵的秩')
})

async function turnOff(client, depth) {
  await client.callTool('press_keys', { keys: ['rightShift', 'on'], intervalMs: 300, holdMs: 60 })
  for (let i = 0; i < 40; i++) {
    await delay(100)
    const state = await client.callTool('get_status', {})
    if (state.shutdown && state.cpuIdle && !state.keyboardPending && !state.heldKeys.length) {
      assert.equal(state.stackDepth, depth)
      return
    }
  }
  assert.fail('隔离计算器未进入关机状态')
}

async function printOriginal(t, size, powerOff) {
  const checkpoint = createCheckpoint()
  const intent = '计算一个随机行列式的 rank 并将此矩阵打印到纸带上'
  const answer = powerOff ? '10' : '3 阶'
  const first = interpretation(intent)
  Object.assign(first.calls[0].arguments, {
    route: 'clarify',
    goals: [
      { source: '计算一个随机行列式的', goal: '生成随机方阵', terms: ['RANM'], dependsOn: [] },
      { source: 'rank', goal: '求秩', terms: ['RANK'], dependsOn: [1] },
      { source: '并将此矩阵打印到纸带上', goal: '打印原矩阵', terms: ['PR1'], dependsOn: [1] },
    ],
    questions: [{ goal: 1, roles: ['rows', 'cols'], question: '需要几阶随机方阵？后续将求秩并打印原矩阵。' }],
  })
  const unused = t.mock.fn(async () => assert.fail('澄清时不能访问设备，重印无需模型，均无需手册'))
  let calls = 0
  const provider = { name: 'script', async complete({ tools }) {
    const name = ['interpret_request', 'resolve_request', 'execute_plan'][calls++]
    assert.deepEqual(tools.map(tool => tool.name), [name])
    if (name === 'interpret_request') return first
    if (name === 'resolve_request') return { kind: 'tool_calls', calls: [{
      id: 'size', name, arguments: {
        action: 'continue', answers: [{ goal: 1, role: 'shape', source: answer }], constraints: [],
      },
    }] }
    return { kind: 'tool_calls', calls: [{ id: 'print', name, arguments: { steps: [
      { action: 'RANM', rows: size, cols: size }, { action: 'RANK', source: 'previous' },
      { action: 'PR1', targets: ['input'] },
    ] } }] }
  } }
  const params = { checkpoint, lookupManual: unused, provider }
  const question = await runAssistant({ ...params, openCalculator: unused, intent })
  assert.equal(calls, 1)
  assert.equal(unused.mock.callCount(), 0)
  assert.match(question.answer, /几阶.*方阵/)
  assert.doesNotMatch(question.answer, /objects/)
  assert.deepEqual(question.keys, [])
  const setup = ['seven', 'three', 'enter']
  if (powerOff) setup.push('four', 'zero', 'eight', 'enter', 'one', 'zero', 'enter')
  await withHost(setup, async (client, edges) => {
    const depth = (await client.callTool('get_status', {})).stackDepth
    const prior = []
    for (let level = 1; level <= depth; level++) prior.push((await client.callTool('read_stack', { level })).nibblesBase64)
    assert.equal(depth, powerOff ? 3 : 1)
    if (powerOff) await turnOff(client, depth)
    const start = edges().length
    const result = await runAssistant({
      ...params, intent: answer,
      lookupManual: async query => {
        assert.match(query, /RANM RANK PR1/)
        return { mode: 'keyword', results: [] }
      },
      openCalculator: async () => {
        assert.equal(calls, 3, '补参和计划提议完成后才能打开计算器')
        return client
      },
    })
    assert.equal(calls, 3)
    assert.equal(result.verified, true, result.answer)
    const keys = [...(powerOff ? ['on'] : []), ...entryKeys('{' + size + ' ' + size + '}'),
      ...entryKeys('RANM'), 'enter', ...entryKeys('RANK'),
      ...entryKeys('SWAP'), ...entryKeys('PR1'), ...entryKeys('SWAP')]
    assert.deepEqual(result.keys, keys)
    assert.deepEqual(edges().slice(start).map(e => (e.down ? '>' : '<') + e.key), keys.flatMap(k => ['>' + k, '<' + k]))
    const [source, computed] = checkpoint.objects()
    assert.equal(checkpoint.objects().length, 2)
    assert.equal(computed.sourceId, source.id)
    const original = integerRows(source.output.formula)
    assert.equal(original.length, size)
    assert.ok(original.every(row => row.length === size))
    const paper = await client.callTool('read_printer', {})
    assert.deepEqual(integerRows(paper.text.replaceAll('\n', '')), original)
    if (size === 3) assert.equal(paper.lineCount, 3)
    assert.equal(computed.output.text, String(rank(original)))
    for (const [index, item] of [computed, source].entries()) {
      const stack = await client.callTool('read_stack', { level: index + 1 })
      assert.equal(stack.nibblesBase64, item.output.nibblesBase64)
    }
    for (const [i, bytes] of prior.entries()) {
      assert.ok(bytes)
      assert.equal((await client.callTool('read_stack', { level: i + 3 })).nibblesBase64, bytes)
    }
    const final = await client.callTool('get_status', {})
    assert.equal(final.inputLocked, false)
    assert.equal(final.shutdown, false)
    assert.equal(final.stackDepth, depth + 2)
    t.diagnostic('ON ' + keys.filter(k => k === 'on').length + ' 次，纸带核对 ' + size * size + ' 项，原栈保留 ' + depth + ' 层。')
    t.diagnostic(result.answer)
    if (!powerOff) {
      const offset = edges().length
      const again = await runAssistant({
        ...params, intent: '再打印一次', openCalculator: async () => client,
        provider: { name: 'unused', complete: unused },
      })
      assert.ok(again.verified, again.answer)
      const repeat = [...entryKeys('SWAP'), ...entryKeys('PR1'), ...entryKeys('SWAP')]
      assert.deepEqual(again.keys, repeat)
      assert.deepEqual(edges().slice(offset).map(e => (e.down ? '>' : '<') + e.key), repeat.flatMap(k => ['>' + k, '<' + k]))
      const after = await client.callTool('read_printer', {})
      assert.equal(after.text, paper.text + '\n' + paper.text)
      assert.equal(after.bytes, paper.bytes * 2)
      assert.equal(after.lineCount, paper.lineCount * 2)
      assert.equal((await client.callTool('get_status', {})).stackDepth, final.stackDepth)
      for (const [i, bytes] of [computed.output.nibblesBase64, source.output.nibblesBase64, ...prior].entries()) {
        assert.equal((await client.callTool('read_stack', { level: i + 1 })).nibblesBase64, bytes)
      }
      t.diagnostic('后续重印只交换、打印和换回，纸带追加同一矩阵，原栈各层不变。')
    }
    assert.equal(unused.mock.callCount(), 0)
  })
}

test('复合任务补充阶数后只生成一次，求秩并打印原矩阵，最后恢复秩在顶', t => printOriginal(t, 3, false))
test('补参 10 时处于关机状态，单次唤醒后求秩和打印原矩阵，三层原栈不变', t => printOriginal(t, 10, true))

test('10×10 随机矩阵和秩按指定顺序各打印一份，再打印一次须澄清对象', async t => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const checkpoint = createCheckpoint()
    const unused = t.mock.fn(async () => assert.fail('无需模型或手册'))
    const params = {
      checkpoint, openCalculator: async () => client,
      lookupManual: unused, provider: { name: 'unused', complete: unused },
    }
    const stack = level => client.callTool('read_stack', { level })
    const bottom = await stack(1)
    assert.equal(bottom.text, '73')
    assert.ok(bottom.nibblesBase64)
    assert.equal((await client.callTool('read_printer', {})).bytes, 0)
    const intent = '生成随机矩阵并计算 rank，计算完成后打印这个矩阵和秩，矩阵 10*10'
    const first = interpretation(intent)
    first.calls[0].arguments.goals = [
      { source: '生成随机矩阵', goal: '创建随机矩阵', terms: ['RANM'], dependsOn: [] },
      { source: '并计算 rank', goal: '求秩', terms: ['RANK'], dependsOn: [1] },
      { source: '计算完成后打印这个矩阵和秩，矩阵 10*10', goal: '输出矩阵和秩', terms: ['PR1'], dependsOn: [1, 2] },
    ]
    first.calls[0].arguments.entities = [{ role: 'shape', source: '10*10' }]
    let calls = 0
    const result = await runAssistant({
      ...params, intent,
      lookupManual: async query => {
        assert.match(query, /RANM RANK PR1/)
        return { mode: 'keyword', results: [] }
      },
      openCalculator: async () => {
        assert.equal(calls, 2, '打开计算器前须先提议计划')
        return client
      },
      provider: { name: 'script', async complete({ tools }) {
        assert.deepEqual(tools.map(tool => tool.name), [++calls === 1 ? 'interpret_request' : 'execute_plan'])
        if (calls === 1) return first
        return { kind: 'tool_calls', calls: [{ id: 'output', name: 'execute_plan', arguments: { steps: [
          { action: 'RANM', rows: 10, cols: 10 }, { action: 'RANK', source: 'previous' },
          { action: 'PR1', targets: ['input', 'result'] },
        ] } }] }
      } },
    })
    assert.equal(calls, 2)
    assert.ok(result.verified, result.answer)
    const keys = [...entryKeys('{10 10}'), ...entryKeys('RANM'), 'enter', ...entryKeys('RANK'),
      ...entryKeys('SWAP'), ...entryKeys('PR1'), ...entryKeys('SWAP'), ...entryKeys('PR1')]
    assert.deepEqual(result.keys, keys)
    assert.deepEqual(edges().map(e => (e.down ? '>' : '<') + e.key), keys.flatMap(k => ['>' + k, '<' + k]))
    const objects = checkpoint.objects()
    assert.deepEqual(objects.map(o => o.action), ['RANM', 'RANK'])
    const [source, computed] = objects
    assert.equal(computed.sourceId, source.id)
    assert.deepEqual(checkpoint.operations().filter(op => op.action === 'PR1').map(op => op.inputId),
      [source.id, computed.id])
    const original = integerRows(source.output.formula)
    assert.equal(original.length, 10)
    assert.ok(original.every(row => row.length === 10 && row.every(n => -9n <= n && n <= 9n)))
    const expected = String(rank(original.slice()))
    assert.equal(computed.output.text, expected)
    const paper = await client.callTool('read_printer', {})
    const lines = paper.text.split('\n')
    assert.equal(lines.pop(), expected)
    // 去掉纸带自动折行，逐字符核对矩阵和全部元素边界，另核对每个逻辑行的两个换行字节。
    const matrixText = '[' + original.map(row => '[ ' + row.join(' ') + ' ]').join(' ') + ']'
    assert.equal(lines.join(''), matrixText)
    assert.equal(paper.bytes, matrixText.length + expected.length + 2 * (original.length + 1))
    const final = await client.callTool('get_status', {})
    assert.equal(final.inputLocked, false)
    assert.equal(final.stackDepth, 3)
    for (const [i, object] of [computed.output, source.output, bottom].entries()) {
      assert.ok(object.nibblesBase64)
      assert.equal((await stack(i + 1)).nibblesBase64, object.nibblesBase64)
    }
    const offset = edges().length
    const again = await runAssistant({ ...params, intent: '再打印一次' })
    assert.equal(unused.mock.callCount(), 0)
    assert.equal(again.verified, false)
    assert.match(again.answer, /唯一|指定|哪一/)
    assert.deepEqual(again.keys, [])
    assert.equal(edges().length, offset)
    const after = await client.callTool('read_printer', {})
    assert.equal(after.bytes, paper.bytes)
    assert.equal(after.text, paper.text)
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    t.diagnostic('纸带依次核对 100 个原始元素和秩 ' + expected + '，重印目标不唯一时未发键。')
  })
})

test('跨轮保留原数并先打印续算结果，再打印原数，独立核对两份纸带', async t => {
  await withHost(['seven', 'three', 'enter', 'four', 'two', 'enter'], async (client, edges) => {
    const checkpoint = createCheckpoint()
    const openCalculator = async () => client
    let calls = 0
    const intent = '只读当前栈顶'
    const read = await runAssistant({
      checkpoint, openCalculator, intent,
      lookupManual: async () => ({ mode: 'keyword', results: [] }),
      provider: { name: 'script', async complete() {
        if (++calls === 1) return interpretation(intent)
        return { kind: 'final', text: '结果为 42' }
      } },
    })
    assert.ok(read.verified, read.answer)
    assert.deepEqual(edges(), [])
    const unused = async () => assert.fail('后续操作不访问模型或手册')
    const result = await runAssistant({
      checkpoint, openCalculator, intent: '把刚才的结果乘以 3，并打印计算结果和原数',
      provider: { name: 'unused', complete: unused }, lookupManual: unused,
    })
    assert.ok(result.verified, result.answer)
    const keys = ['enter', 'three', 'enter', 'multiply', ...entryKeys('PR1'), ...entryKeys('SWAP'),
      ...entryKeys('PR1'), ...entryKeys('SWAP')]
    assert.deepEqual(result.keys, keys)
    assert.deepEqual(edges().map(e => (e.down ? '>' : '<') + e.key), keys.flatMap(k => ['>' + k, '<' + k]))
    const paper = await client.callTool('read_printer', {})
    assert.equal(paper.text, '126\n42')
    assert.equal(paper.bytes, 9)
    assert.deepEqual(checkpoint.operations().filter(o => o.action === 'PR1').map(o => o.inputId), [2, 1])
    for (const [i, value] of ['126', '42', '73'].entries()) {
      assert.equal((await client.callTool('read_stack', { level: i + 1 })).text, value)
    }
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    t.diagnostic('纸带顺序为 126、42，栈依次保留 126、42 和 73。')
  })
})

test('普通按键计算的结果可原位续算，也可按编号恢复此前的整数', async t => {
  const { prompts } = row('cases.jsonl', 'multi-02')
  const { setupKeys, turns } = row('paths.jsonl', 'multi-02')
  await withHost(setupKeys, async (client, edges) => {
    const checkpoint = createCheckpoint()
    let calls = 0
    const request = {
      checkpoint, openCalculator: async () => client,
      lookupManual: async () => ({ mode: 'keyword', results: [] }),
      provider: { name: 'script', async complete() {
        calls++
        if (calls === 1) return interpretation(prompts[0])
        if (calls === 2) return { kind: 'tool_calls', calls: [{
          id: 'sum', name: 'press_keys', arguments: { keys: turns[0].segments.flat() },
        }] }
        assert.equal(calls, 3)
        return { kind: 'final', text: '结果为 42' }
      } },
    }
    const sum = await runAssistant({ ...request, intent: prompts[0] })
    assert.ok(sum.verified, sum.answer)
    const product = await runAssistant({ ...request, intent: prompts[1] })
    assert.ok(product.verified, product.answer)
    assert.equal(product.stack.text, '126')
    assert.deepEqual(product.keys, ['three', 'enter', 'multiply'])
    const restore = await runAssistant({ ...request, intent: '取回对象 #1' })
    assert.ok(restore.verified, restore.answer)
    assert.deepEqual(restore.keys, ['four', 'two', 'enter'])
    assert.equal(calls, 3)
    assert.deepEqual(edges().filter(e => e.down).map(e => e.key), [...sum.keys, ...product.keys, ...restore.keys])
    for (const [i, value] of ['42', '126', '73'].entries()) {
      assert.equal((await client.callTool('read_stack', { level: i + 1 })).text, value)
    }
    t.diagnostic('先得到 42，再原位乘 3 得到 126，按编号调回 42，原栈底 73 不变。')
  })
})

test('跨轮对同一矩阵求行列式，保留对象与原栈底', async t => {
  await demonstrate(t, 'multi-09', [{ action: 'RANM', rows: 3, cols: 3 }], async ({ client, checkpoint }) => {
    const [source] = checkpoint.objects()
    const result = await runAssistant({
      intent: row('cases.jsonl', 'multi-09').prompts[1], checkpoint,
      provider: { name: 'unused', complete: async () => assert.fail() }, openCalculator: async () => client,
    })
    assert.ok(result.verified, result.answer)
    assert.deepEqual(result.keys, ['enter', ...entryKeys('DET')])
    const [a,b,c,d,e,f,g,h,i] = source.output.formula.match(/-?\d+/g).map(Number)
    assert.equal(result.stack.text, String(a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g)))
    assert.equal((await client.callTool('read_stack', { level: 2 })).nibblesBase64, source.output.nibblesBase64)
    assert.equal((await client.callTool('read_stack', { level: 3 })).text, '73')
    t.diagnostic('栈顶行列式与按九项展开的结果一致，第二层为原矩阵。')
  })
})

test('仅更新金融表单的 PV，读回字段值和其余字段，不求解', async t => {
  await demonstrate(t, 'finance-01', [{ action: 'tvm', value: '140000' }], async ({ client, result }) => {
    assert.deepEqual(result.keys, ['one', 'four', 'zero', 'zero', 'zero', 'zero', 'enter'])
    const { text } = await client.callTool('read_display_text', {})
    assert.match(text, /^TIME VALUE OF MONEY\nN: 6 I%YR: 3\nPV: 140,000\.00\nPMT: -7\.00 P\/YR: 2\nFV: 456\.00 End/)
    t.diagnostic(text.split('\n').slice(0, 5).join(' | '))
  })
})

test('RANM 已在 ROM 执行但回包丢失，下一份计划只继续 RANK', async t => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const checkpoint = createCheckpoint()
    const writes = []
    let calls = 0
    const rankStep = { action: 'RANK', source: 'previous' }
    const plan = steps => ({
      kind: 'tool_calls', calls: [{ name: 'execute_plan', id: 'plan-' + calls, arguments: { steps } }],
    })
    const intent = '生成 3×3 随机矩阵，再求它的秩。'
    const result = await runAssistant({
      intent, checkpoint,
      provider: {
        name: 'script',
        async complete({ messages, tools }) {
          calls++
          if (calls === 1) {
            assert.deepEqual(tools.map(tool => tool.name), ['interpret_request'])
            return matrixProposal(intent, '3×3', '生成 3×3 随机矩阵', '再求它的秩。')
          }
          if (calls === 2) {
            assert.deepEqual(tools.map(tool => tool.name), ['execute_plan'])
            return plan([{ action: 'RANM', rows: 3, cols: 3 }, rankStep])
          }
          const reply = messages.at(-1).content
          if (calls === 3) {
            assert.match(reply, /结果未知/)
            const state = checkpoint.snapshot()
            assert.equal(state.completed, 1)
            assert.deepEqual(state.steps, ['RANM', 'RANK'])
            assert.match(state.observation.stack, /^\[\[/)
            t.diagnostic('丢包后复核矩阵 ' + state.observation.stack)
            return plan([rankStep])
          }
          const { completed } = JSON.parse(reply)
          assert.deepEqual(completed.map(item => item.step), [rankStep])
          return { kind: 'final', text: '本次计算结果为 ' + completed[0].result }
        },
      },
      lookupManual: async () => ({ mode: 'keyword', results: [] }),
      openCalculator: async () => ({
        listTools: signal => client.listTools(signal),
        close: async () => {},
        async callTool(name, args, signal) {
          const data = await client.callTool(name, args, signal)
          if (name === 'press_keys') {
            writes.push(args.keys)
            if (args.keys.join(' ') === entryKeys('RANM').join(' ')) {
              await requireReady(client, signal)
              throw new Error('模拟 RANM 回包丢失')
            }
          }
          return data
        },
      }),
    })
    assert.equal(calls, 4)
    assert.deepEqual(writes, ['{3 3}', 'RANM', 'RANK'].map(entryKeys))
    assert.deepEqual(edges().map(e => (e.down ? '>' : '<') + e.key), writes.flat().flatMap(k => ['>' + k, '<' + k]))
    assert.equal((await client.callTool('read_stack', { level: 2 })).text, '73')
    assert.equal(result.verified, true)
    t.diagnostic('仅执行一次 RANM，' + result.answer)
  })
})

test('生成矩阵后用户停止，下一轮只对原矩阵求秩，重复恢复不会发键', async t => {
  await withHost(['seven', 'three', 'enter'], async (client, edges) => {
    const checkpoint = createCheckpoint()
    const controller = new AbortController()
    let calls = 0
    let matrixReads = 0
    let matrix
    const request = {
      intent: '生成 3×3 随机矩阵，再求它的秩。', checkpoint,
      lookupManual: async () => ({ mode: 'keyword', results: [] }),
      provider: {
        name: 'script',
        async complete({ tools }) {
          calls++
          assert.deepEqual(tools.map(tool => tool.name), [calls === 1 ? 'interpret_request' : 'execute_plan'])
          if (calls === 1) return matrixProposal(request.intent, '3×3', '生成 3×3 随机矩阵', '再求它的秩。')
          assert.equal(calls, 2)
          const steps = [{ action: 'RANM', rows: 3, cols: 3 }, { action: 'RANK', source: 'previous' }]
          return { kind: 'tool_calls', calls: [{ name: 'execute_plan', id: 'plan', arguments: { steps } }] }
        },
      },
      openCalculator: async () => ({
        listTools: signal => client.listTools(signal), close: async () => {},
        async callTool(name, args, signal) {
          // 录入后的自动读回和技能复核均已完成，在下一步首次观察时中断。
          if (matrixReads === 2 && name === 'get_status' && !controller.signal.aborted) {
            controller.abort()
            controller.signal.throwIfAborted()
          }
          const result = await client.callTool(name, args, signal)
          if (name === 'read_stack' && result.nibblesBase64) {
            const object = decodeStackNibbles(result.nibblesBase64)
            if (object.objectType === 'matrix') {
              matrixReads++
              matrix = object.formula
            }
          }
          return result
        },
      }),
    }
    await assert.rejects(runAssistant({ ...request, signal: controller.signal }), { reason: 'cancelled' })
    assert.equal(checkpoint.hasContinuation(), true)
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    const rows = Array.from(matrix.matchAll(/\[([\d -]+)\]/g), m => m[1].split(' ').map(BigInt))
    assert.equal(rows.length, 3)
    const result = await runAssistant({ ...request, intent: '继续上次任务' })
    assert.equal(result.verified, true, result.answer)
    assert.deepEqual(result.keys, entryKeys('RANK'))
    assert.equal(result.stack.text, String(rank(rows)))
    assert.equal((await client.callTool('read_stack', { level: 2 })).text, '73')
    const retry = await runAssistant({ ...request, intent: '/resume' })
    assert.deepEqual(retry.keys, [])
    assert.equal(calls, 2)
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    assert.deepEqual(edges().filter(e => e.down).map(e => e.key), ['{3 3}', 'RANM', 'RANK'].flatMap(entryKeys))
    t.diagnostic('恢复后只提交 RANK，最终秩 ' + result.stack.text)
  })
})

test('跨轮操作引用从计算开始，逐轮核对不打印、单份、再打印与换动作续算', async t => {
  const { setupKeys, turns } = row('paths.jsonl', 'multi-08')
  const { prompts } = row('cases.jsonl', 'multi-08')
  const first = turns[0].segments.flat()
  const print = turns[1].segments.flat()
  await withHost(setupKeys, async (client, edges) => {
    const checkpoint = createCheckpoint()
    const openCalculator = async () => client
    const unused = async () => assert.fail('操作引用不能靠模型、手册或客户端记录补全')
    const local = { checkpoint, openCalculator, lookupManual: unused, provider: { name: 'unused', complete: unused } }
    let calls = 0
    const provider = { name: 'script', async complete() {
      calls++
      if (calls === 1) return interpretation(prompts[0])
      if (calls === 2) return { kind: 'tool_calls', calls: [
        { id: 'product', name: 'press_keys', arguments: { keys: first } },
      ] }
      assert.equal(calls, 3)
      return { kind: 'final', text: '结果为 60' }
    } }
    const base = (await client.callTool('read_stack', { level: 1 })).nibblesBase64
    let initial
    for (const [i, intent] of [...prompts, '再打印一次'].entries()) {
      const start = edges().length
      const result = await runAssistant(i === 0
        ? { checkpoint, openCalculator, intent, provider, lookupManual: async () => ({ mode: 'keyword', results: [] }) }
        : { ...local, intent })
      assert.ok(result.verified, result.answer)
      const keys = i ? print : first
      assert.deepEqual(result.keys, keys)
      assert.deepEqual(edges().slice(start).map(e => (e.down ? '>' : '<') + e.key), keys.flatMap(k => ['>' + k, '<' + k]))
      const top = await client.callTool('read_stack', { level: 1 })
      if (i === 0) initial = top.nibblesBase64
      assert.equal(top.text, '60')
      assert.equal(top.depth, 2)
      assert.equal(top.nibblesBase64, initial)
      assert.equal((await client.callTool('read_stack', { level: 2 })).nibblesBase64, base)
      const paper = await client.callTool('read_printer', {})
      assert.equal(paper.text, Array(i).fill('60').join('\n'))
      assert.equal(paper.bytes, i * 4)
      assert.equal((await client.callTool('get_status', {})).inputLocked, false)
      t.diagnostic(intent + ' 收到 ' + keys.length + ' 键，纸带 ' + paper.bytes + ' 字节。')
    }
    assert.equal(calls, 3)
    assert.equal(checkpoint.objects().length, 1)
    const next = await runAssistant({ ...local, intent: '把刚才打印的数乘以 3，就地替换。' })
    assert.ok(next.verified, next.answer)
    assert.deepEqual(next.keys, ['three', 'enter', 'multiply'])
    assert.equal((await client.callTool('read_stack', { level: 1 })).text, '180')
    assert.equal((await client.callTool('read_stack', { level: 2 })).nibblesBase64, base)
    assert.equal((await client.callTool('read_printer', {})).text, '60\n60')
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
  })
})

async function printTop(t, powerOff) {
  const { setupKeys, turns } = row('paths.jsonl', 'multi-08')
  // 这两项用例只准备设备栈，没有上一轮对话。代词必须由上面的完整多轮用例验证。
  const intent = '现在只打印栈顶一份，别印整个栈。'
  await withHost([...setupKeys, ...turns[0].segments.flat()], async (client, edges) => {
    if (powerOff) await turnOff(client, 2)
    const start = edges().length
    let calls = 0
    const before = await client.callTool('read_printer', {})
    assert.equal(before.bytes, 0)
    const checkpoint = createCheckpoint()
    const result = await runAssistant({
      intent, checkpoint,
      provider: {
        name: 'script',
        async complete({ messages }) {
          calls++
          if (calls === 1) return interpretation(intent)
          if (calls === 2) return { kind: 'tool_calls', calls: [{
            name: 'execute_plan', id: 'print', arguments: { steps: [{ action: 'PR1', source: 'stack' }] },
          }] }
          const reply = messages.at(-1).content
          assert.match(reply, /^\{/)
          const { completed } = JSON.parse(reply)
          return { kind: 'final', text: '打印结果为 ' + completed[0].result }
        },
      },
      lookupManual: async () => ({ mode: 'keyword', results: [] }),
      openCalculator: async () => client,
    })
    const paper = await client.callTool('read_printer', {})
    assert.equal(calls, 3)
    assert.equal(result.verified, true, result.answer)
    assert.equal(paper.text.trim(), '60')
    assert.deepEqual(checkpoint.operations().at(-1), { action: 'PR1', inputId: 1 })
    const keys = [...(powerOff ? ['on'] : []), ...entryKeys('PR1')]
    assert.deepEqual(result.keys, keys)
    assert.deepEqual(edges().slice(start).map(e => (e.down ? '>' : '<') + e.key), keys.flatMap(k => ['>' + k, '<' + k]))
    assert.equal((await client.callTool('get_status', {})).inputLocked, false)
    assert.equal((await client.callTool('read_stack', { level: 1 })).text, '60')
    assert.equal((await client.callTool('read_stack', { level: 2 })).text, '73')
    t.diagnostic('纸带新增一份 ' + paper.text.trim() + '，原栈保持 60、73。')
  })
}

test('只打印栈顶一次，保留下层对象并在纸带核对本次新增内容', t => printTop(t, false))
test('普通打印计划从关机状态唤醒一次，只打印栈顶且原栈不变', t => printTop(t, true))

for (const [id, expression] of [['stats-02', 'X^2'], ['stats-09', 'SIN(X)']]) {
  test('从空函数表开始核对两轴及实际 LCD 曲线 ' + expression, async t => {
    const bounds = id === 'stats-02'
      ? { xMin: '-2', xMax: '2', yMin: '-1', yMax: '5' }
      : { xMin: '-3.2', xMax: '3.2', yMin: '-1.5', yMax: '1.5' }
    await demonstrate(t, id, [{ action: 'plot', expression, ...bounds }], async ({ client, result }) => {
      const { pixelsBase64, text } = await client.callTool('read_display', {})
      assert.match(text, /TRACE/)
      assert.equal(result.verified, true, result.answer)
      assert.deepEqual(result.keys, row('paths.jsonl', id).turns[0].segments.flat())
      // 按各题的特征点独立检查 LCD，另由运行时逐列检查曲线。
      const points = id === 'stats-02' ? [[32, 53], [65, 66], [98, 53]] : [[33, 66], [65, 40], [97, 13]]
      const pixels = Buffer.from(pixelsBase64, 'base64')
      for (const [x, y] of points) {
        assert.ok([-2, -1, 0, 1, 2].some(offset => pixels[(y + offset) * 131 + x]))
      }
      t.diagnostic('已核对 LCD 特征点 ' + JSON.stringify(points))
    }, row('cases.jsonl', id).prompts[0].replace('请画', '请绘制'))
  })
}

test('模型按命名上下限填槽，核对原式、栈和定积分结果', async t => {
  const steps = [{ action: 'integral', expression: 'X^2', lower: '0', upper: '2' }]
  await demonstrate(t, 'calc-08', steps, async ({ client, result }) => {
    const top = await client.callTool('read_stack', { level: 1 })
    assert.equal(result.verified, true, result.answer)
    assert.equal(decodeStackNibbles(top.nibblesBase64).formula, '8/3')
    assert.equal((await client.callTool('read_stack', { level: 2 })).text, '73')
    assert.deepEqual(result.keys, row('paths.jsonl', 'calc-08').turns[0].segments.flat())
  }, '计算定积分，函数 X^2，下限 0，上限 2')
})

for (const example of [
  {
    id: 'calc-08', intent: '计算定积分，被积式 X^2，下限 0', reply: '上限是 2',
    entities: [{ role: 'expression', source: 'X^2' }, { role: 'lower', source: '0' }],
    roles: ['upper'], question: '积分上限是多少？',
    supplement: { answers: [{ goal: 1, role: 'upper', source: '2' }] },
    step: { action: 'integral', expression: 'X^2', lower: '0', upper: '2' },
  },
  {
    id: 'stats-09', intent: '在计算器上绘制 sin(x) 曲线', reply: '取合适的范围就行',
    entities: [{ role: '函数', source: 'sin(x)' }],
    roles: ['坐标范围'], question: '横轴和纵轴各取什么范围？',
    supplement: {
      bindings: [{ entity: 1, goal: 1, role: 'expression' }],
      questionBindings: [{ goal: 1, role: '坐标范围', fields: ['xMin', 'xMax', 'yMin', 'yMax'] }],
      delegations: [{ goal: 1, roles: ['xMin', 'xMax', 'yMin', 'yMax'], source: '取合适的范围就行' }],
    },
    step: { action: 'plot', expression: 'SIN(X)', xMin: '-3.2', xMax: '3.2', yMin: '-1.5', yMax: '1.5' },
  },
]) {
  const { id, intent, reply, roles, question, entities, step, supplement } = example
  test('跨轮提槽后用原题和独立补充完成 ' + step.action, async t => {
    await withHost(row('paths.jsonl', id).setupKeys, async (client, edges) => {
      const checkpoint = createCheckpoint()
      const initial = interpretation(intent)
      Object.assign(initial.calls[0].arguments, {
        route: 'clarify', goals: [{ source: intent, goal: step.action, terms: [step.action], dependsOn: [] }],
        entities, questions: [{ goal: 1, roles, question }],
      })
      let calls = 0
      const provider = { name: 'script', async complete({ messages, tools }) {
        calls++
        if (calls <= 3) assert.deepEqual(tools.map(t => t.name), [['interpret_request'], ['resolve_request'], ['execute_plan']][calls - 1])
        if (calls === 1) return initial
        if (calls === 2) return { kind: 'tool_calls', calls: [{
          id: 'resolve', name: 'resolve_request', arguments: { action: 'continue', ...supplement },
        }] }
        if (calls === 3) {
          const { request, choices } = JSON.parse(messages[0].content)
          assert.deepEqual(request.turns, [intent, reply])
          if (step.action === 'plot') assert.equal(choices[0][0].defaults.xMin, '-3.2')
          return { kind: 'tool_calls', calls: [{ id: 'plan', name: 'execute_plan', arguments: { steps: [step] } }] }
        }
        const report = JSON.parse(messages.at(-1).content)
        assert.equal(report.phase, 'done')
        return { kind: 'final', text: report.completed[0].result ?? '已核对曲线。' }
      } }
      const params = { checkpoint, provider, lookupManual: async () => ({ mode: 'keyword', results: [] }),
        openCalculator: async () => { assert.equal(calls, 3); return client } }
      const first = await runAssistant({ ...params, intent })
      assert.equal(first.answer, question)
      assert.deepEqual(edges(), [])
      const result = await runAssistant({ ...params, intent: reply })
      assert.equal(calls, 4)
      assert.equal(result.verified, true, result.answer)
      assert.equal(checkpoint.pendingRequest(), undefined)
      assert.deepEqual(result.keys, row('paths.jsonl', id).turns[0].segments.flat())
      assert.deepEqual(edges().filter(e => e.down).map(e => e.key), result.keys)
      if (step.action === 'integral') {
        const top = await client.callTool('read_stack', { level: 1 })
        assert.equal(decodeStackNibbles(top.nibblesBase64).formula, '8/3')
        assert.equal((await client.callTool('read_stack', { level: 2 })).text, '73')
      } else {
        const lcd = await client.callTool('read_display', {})
        assert.match(lcd.text, /TRACE/)
        const pixels = Buffer.from(lcd.pixelsBase64, 'base64')
        for (const [x, y] of [[33, 66], [65, 40], [97, 13]]) {
          assert.ok([-2, -1, 0, 1, 2].some(d => pixels[(y + d) * 131 + x]))
        }
      }
    })
  })
}
