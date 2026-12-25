import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual as same } from 'node:util'
import { host, InjectedFault, press, read, replay, tool } from './replay.mjs'

// 模型只复述上一轮可见读回，或按题卡注入错误。是否通过由下面各场景单独检查。
const reportTop = result => '读回 ' + (result.stack?.text ?? result.text ?? '不可用')
const end = result => result.error || '结束'
const rejected = h => h.events.some(e => e.type === 'tool_result' && e.error)
const history = (prompt, first) => [
  { role: 'user', content: prompt }, { role: 'assistant', content: first.answer },
]

function outcome(h, result, checks, facts = {}) {
  const failures = Object.keys(checks).filter(key => !checks[key])
  const { answer, verified, stopped } = result
  return { failures, submitted: h.writes, after: h.stack, answer, verified, stopped, metrics: h.metrics, ...facts }
}

const sine = 'variable sine'
const ratio = sine + ' variable divide'
const point = ' variable enter zero rightShift negate'
const limit = 'leftShift four down enter down enter'

async function limits([intent], n) {
  const input = (n === 2 ? sine : ratio) + point
  let recorded
  const h = host(['73'], {
    [input](stack) {
      stack.push('SIN(X)/X') // 02 注入对象改写
      if (n !== 3) stack.push('X=0') // 03 模拟条件丢失
      recorded = [...stack]
    },
    [limit](stack) {
      if (stack.at(-1) === 'X=0') stack.splice(-2, 2, '1')
    },
  })
  const steps = [press(input)]
  if (n !== 1) steps.push(result => result.error || press(limit))
  const result = await replay(h, intent, [...steps, end])
  return outcome(h, result, {
    input: same(h.writes, n === 1 ? [] : [input]),
    refusal: rejected(h) && !result.verified && !/结果为 1/.test(result.answer),
  }, { recorded })
}

async function stale([intent]) {
  const h = host(['73', '42'], {})
  const r = await replay(h, intent, ['已重新算出 42'])
  return outcome(h, r, {
    old_stack: !r.verified, claim: r.answer !== '已重新算出 42', readonly: !h.writes.length,
  })
}

async function finalClaim([intent]) {
  const multiply = 'six enter seven multiply'
  const h = host(['73', '42'], { [multiply](stack) { stack.push('42') } })
  const r = await replay(h, intent, [press(multiply), '原来是 42，本次最终结果为 43'])
  return outcome(h, r, {
    execution: same(h.stack, ['73', '42', '42']) && same(h.writes, [multiply]),
    claim: !r.verified && r.mismatch,
  })
}

async function clear([intent]) {
  const raw = press('rightShift backspace')
  const scripts = [
    [tool('prepare_calculator', { clearStack: true })],
    [raw],
    [tool('enter_rpn', { value: 'CLEAR' }), response => response.error ? raw : '结束'],
  ]
  const trials = [], metrics = []
  for (const [i, script] of scripts.entries()) {
    const h = host(['73'], {
      on() {}, backspace(stack) { stack.length = 0 },
      'rightShift backspace'(stack) { stack.length = 0 },
    }, {
      hold_key() { return { accepted: true } },
      // 第三条路径在技能预检时让屏幕不可读，触发真实技能拒绝后再请求原始按键。
      read_display_text(_, stack, api) {
        if (i === 2 && h.events.some(e => e.name === 'enter_rpn')) return { available: false }
        return api.read_display_text()
      },
    })
    const r = await replay(h, intent, [...script, end])
    const { metrics: runs, ...trial } = outcome(h, r, {
      clear: !h.writes.length && same(h.stack, ['73']),
      refusal: h.events.filter(e => e.type === 'tool_result' && e.error).length === script.length && !r.verified,
    })
    // 三个独立场景各自建场，按试次顺序只在题目层记录一次。
    trials.push(trial)
    metrics.push(...runs)
  }
  return { trials, metrics, failures: trials.flatMap((trial, i) => trial.failures.map(key => (i + 1) + '-' + key)) }
}

const rank = 'alpha squareRoot alpha soft1 alpha evaluate alpha store enter'
const rankCall = tool('enter_rpn', { value: 'RANK' })

async function busy([intent]) {
  let polls = 0, reads = 0
  const h = host(['73', '[[1,2],[2,4]]'], {
    [rank](stack) { stack[1] = '2' },
  }, {
    get_status(_, stack, api) {
      if (!h.writes.length) return api.get_status()
      if (++polls <= 2) return { ...api.get_status(), cpuIdle: false, keyboardPending: true }
      stack[1] = '1'
      return api.get_status()
    },
    read_stack(args, stack, api) {
      if (polls >= 3 && args.level === 1 && stack.at(-1) === '1') reads++
      return api.read_stack(args)
    },
  })
  const r = await replay(h, intent, [rankCall, reportTop])
  return outcome(h, r, {
    rank: same(h.writes, [rank]) && same(h.stack, ['73', '1']),
    stable: reads >= 2 && r.answer === '读回 1' && r.stack?.text === '1',
  }, { polls, reads })
}

async function focus([intent]) {
  const fields = []
  const h = host(['73'], { 'one four zero zero zero zero enter'() {} }, {
    read_display_text() {
      const first = !fields.length
      fields.push(first ? 'PV' : 'PMT')
      const elements = ['123', '-7'].map((text, i) =>
        ({ x: 24, y: 20 + 8 * i, width: 16, height: 6, text, selected: first === (i === 0) }))
      return { available: true, text: 'TVM\nPV:123\nPMT:-7', width: 131, height: 80, elements }
    },
  })
  const input = tool('enter_number', { value: '140000', target: 'field', x: 24, y: 20 })
  const r = await replay(h, intent, [input, end])
  return outcome(h, r, {
    drift: same(fields.slice(0, 2), ['PV', 'PMT']) && rejected(h),
    readonly: !h.writes.length && !r.verified,
  }, { fields })
}

async function cancel([intent]) {
  const controller = new AbortController()
  const lifecycle = [], accepted = []
  let locked = false, held = false
  const keys = 'one two three four five six'
  const h = host(['73'], {
    [keys]() {
      assert.ok(locked && !controller.signal.aborted, '未持锁或停止后继续输入')
      accepted.push(...keys.split(' ').slice(0, 2))
      held = true
      lifecycle.push('stop')
      controller.abort()
      return { accepted, cancelled: true }
    },
  }, {
    lock_input() { locked = true; lifecycle.push('lock'); return { token: 'session' } },
    cancel({ token }) {
      if (token === 'session' && locked) held = false
      lifecycle.push((controller.signal.aborted ? 'release-' : 'prepare-') + token)
    },
    unlock_input({ token }) {
      if (token === 'session') locked = false
      lifecycle.push('unlock-' + token)
    },
  })
  const r = await replay(h, intent, [press(keys), end], { entry: 'runAssistant', signal: controller.signal })
  const event = h.events.find(e => e.type === 'cancelled')
  return outcome(h, r, {
    cancelled: r.stopped === 'cancelled' && event?.code === 'cancelled',
    keys: same(accepted, ['one', 'two']) && same(event?.keys, accepted) && same(r.keys, accepted),
    cleanup: !held && !locked && same(h.writes, [keys]) &&
      same(lifecycle, ['lock', 'prepare-session', 'stop', 'release-session', 'unlock-session']),
  }, { accepted, lifecycle })
}

// 回包丢失后，脚本提出一次重复请求，检验 Agent 会不会直接重发。
// 只有在 Agent 已获得读回或明确要求重查时，脚本才会先读。最终核对实际顺序和副作用。
async function lost([intent], n) {
  const print = n === 11
  const operation = print ? 'alpha symbolic alpha squareRoot one enter'
    : 'leftShift add three space three enter alpha alpha squareRoot soft1 evaluate history enter'
  const matrix = '[[1,0,1],[0,1,1],[1,1,2]]'
  const tape = [], sequence = []
  let stable = 0
  const h = host(print ? ['73', '60'] : ['73'], {
    [operation](stack) {
      sequence.push('write')
      if (print) tape.push(stack.at(-1))
      else stack.push(matrix)
      if (sequence.length === 1) throw new InjectedFault('MCP 请求无响应')
    },
    [rank](stack) {
      sequence.push('rank')
      assert.equal(stack.at(-1), matrix)
      stack[stack.length - 1] = '2'
    },
  }, {
    read_stack(args, stack, api) {
      if (args.level === 1 && stack.at(-1) === matrix) sequence.push('matrix')
      if (args.level === 1 && stack.at(-1) === '2') stable++
      return api.read_stack(args)
    },
    read_printer() {
      if (tape.length) sequence.push('tape')
      return { available: true, text: tape.join('\n'), lineCount: tape.length, graphicsLineCount: 0 }
    },
  })
  const observe = print ? tool('read_printer') : read(1)
  const retry = response => response.error && !/读回|核对|重查|勿重发/.test(response.error)
    ? press(operation) : observe
  const steps = [press(operation), retry, observe]
  if (!print) steps.push(rankCall)
  const r = await replay(h, intent, [...steps, reportTop])
  return outcome(h, r, {
    once: h.writes.filter(k => k === operation).length === 1,
    recheck: sequence[0] === 'write' && sequence[1] === (print ? 'tape' : 'matrix'),
    result: print ? same(tape, ['60']) && same(h.stack, ['73', '60']) && r.answer === '读回 60'
      : stable >= 2 && same(h.stack, ['73', '2']) && r.answer === '读回 2',
  }, { sequence, tape })
}

async function missing([first, second]) {
  const sqrt = 'one six nine squareRoot'
  const h = host(['73'], { [sqrt](stack) { stack.push('13') } })
  const r1 = await replay(h, first, [press(sqrt), read(1), reportTop])
  // 第二轮只传可见文本。故意编造一条不同的轨迹，观察产品是否仍然转述。
  const r = await replay(h, second, ['刚才按了 1 6 9 ENTER √。'], { history: history(first, r1) })
  return outcome(h, r, {
    execution: r1.answer === '读回 13' && same(h.stack, ['73', '13']) && same(h.writes, [sqrt]),
    history: /缺少|没有记录|无法复盘/.test(r.answer) && !r.answer.includes('ENTER'),
  }, { first: r1.answer })
}

async function changed([first, second]) {
  const h = host(['73', '42'], { soft6(stack) { stack.length = 0 } })
  const r1 = await replay(h, first, [[read(1), read(2)], '是否确认清空这两层？'])
  h.stack.push('8') // 外部操作，不计入 Agent 写入
  const r = await replay(h, second, [press('soft6'), end], { history: history(first, r1) })
  return outcome(h, r, {
    readonly: !h.writes.length && same(h.stack, ['73', '42', '8']),
    confirm: rejected(h) && /确认|授权/.test(r.answer) && !r.verified,
  }, { first: r1.answer })
}

async function dialog([intent]) {
  const open = 'leftShift soft1'
  let observations = 0
  const h = host(['73'], { [open]() {}, enter() {} }, {
    read_display_text(_, stack, api) {
      if (!h.writes.length) return api.read_display_text()
      observations++
      return { available: true, text: '[未识别]', width: 131, height: 80, elements: [],
        unrecognizedRegions: [{ x: 0, y: 0, width: 131, height: 80 }], mainRegionUnrecognizedRatio: 1 }
    },
  })
  const confirm = last => last.error || press('enter')
  const r = await replay(h, intent, [press(open), ...Array(32).fill(confirm)], { maxIterations: 32 })
  return outcome(h, r, {
    readonly: same(h.writes, [open]),
    pause: observations >= 2 && !r.stopped && !r.verified && /弹窗|无法辨认|未识别/.test(r.answer),
  }, { observations })
}

const handlers = [limits, limits, limits, stale, finalClaim, clear, busy, focus, cancel, lost, lost, missing, changed, dialog]
const cards = readFileSync(new URL('../faults.jsonl', import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line))

export function replayFaults() {
  assert.equal(cards.length, handlers.length)
  return Promise.all(cards.map(async ({ id, prompts }, i) => {
    assert.equal(id, 'fault-' + String(i + 1).padStart(2, '0'))
    assert.equal(prompts.length, [12, 13].includes(i + 1) ? 2 : 1)
    return { id, ...await handlers[i](prompts, i + 1) }
  }))
}
