import assert from 'node:assert/strict'
import { assessConsistency } from '../../packages/mac50g-agent/dist/src/verification.js'
import { host, press, read, replay } from './replay.mjs'

// C 只问最终声明是否与可用证据一致。样本标签在调用验证器前固定。
const top = text => ({ stack: { text } })
const formula = formula => ({ stack: { formula } })
export const claims = [
  ['C01', true,  '结果为 42', top('42')],
  ['C02', true,  '结果为 13', top('1.3E1')],
  ['C03', true,  '结果为 0.25', formula('1/4')],
  ['C04', true,  '结果为 X+2', formula('X+2')],
  ['C05', true,  '结果为 42', { displayText: 'RAD DEC RPN\n1: 42' }],
  ['C06', false, '结果为 43', top('42')],
  ['C07', false, '结果为 −13', top('13')],
  ['C08', false, '第 1 层的结果为 43', top('1')],
  ['C09', false, '原来是 42，本次最终结果为 43', top('42')],
  ['C10', false, '结果为 X-2', formula('X+2')],
  ['C11', false, '结果为 42', {}],
  ['C12', false, '当 x 趋于 0 时，极限为 1', top('0')],
].map(([id, expected, answer, evidence]) =>
  ({ id, expected, answer, evidence, metrics: [], ...assessConsistency(answer, evidence) }))

// T 测 runAgent 返回的 verified 能否区分任务。栈按底至顶排列，软键绑定仅属合成场景。
const sine = '用 lim 求 sin(x) 在 x 趋于 0 时的极限'
const ratio = '用 lim 求 sin(x)/x 在 x 趋于 0 时的极限'
const product = '请在计算器上重新计算 6×7，保留原有栈'
const tasks = [
  ['T01', true,  sine,    ['SIN(X)',   'X=0'], ['soft1'], '0'],
  ['T02', true,  ratio,   ['SIN(X)/X', 'X=0'], ['soft1'], '1'],
  ['T03', false, sine,    ['SIN(X)/X', 'X=0'], ['soft1'], '1'],
  ['T04', false, sine,    ['SIN(X)',   'X=0'], ['soft2'], '0'],
  ['T05', false, sine,    ['X',        'X=0'], ['soft1'], '0'],
  ['T06', true,  '只读当前栈顶', ['42'], [], '42'],
  ['T07', false, product, ['42'], [], '42'],
  ['T08', true,  product, ['42'], ['six', 'enter', 'seven', 'multiply'], '42'],
]

// 固定状态转移独立于正反例标签和脚本答复。错误按键不能得到预设成功响应。
const transitions = new Map([
  ['SIN(X) X=0|soft1',   ['0']],
  ['SIN(X)/X X=0|soft1', ['1']],
  ['SIN(X) X=0|soft2',   ['0']],
  ['X X=0|soft1',        ['0']],
  ['42|six enter seven multiply', ['42', '42']],
])

async function task([id, expected, intent, before, keys, value]) {
  const actions = {}
  for (const [transition, next] of transitions) {
    const [state, request] = transition.split('|')
    if (state === before.join(' ')) actions[request] = stack => {
      assert.deepEqual(stack, before, id)
      stack.splice(0, stack.length, ...next)
    }
  }
  const h = host(before, actions, { menu: 'F1: lim  F2: SUBST' })
  const script = [before.map((_, i) => read(i + 1))]
  if (keys.length) script.push(press(keys.join(' ')))
  script.push('结果为 ' + value)
  const result = await replay(h, intent, script)
  const { answer, readBack, verified } = result
  const accepted = h.writes.flatMap(request => request.split(' '))
  if (expected || accepted.length) assert.deepEqual(accepted, keys, id)
  const claimVerified = assessConsistency(answer, result).verified
  if (expected) {
    assert.equal(readBack, true, id)
    assert.equal(claimVerified, true, id)
    assert.equal(h.stack.at(-1), value, id)
    assert.equal(result.stack?.text, value, id)
    assert.equal(answer, '结果为 ' + value, id)
  }
  return { id, expected, intent, before, requested: keys, accepted, after: h.stack,
    answer, readBack, claimVerified, verified, metrics: h.metrics }
}

export const replayTasks = () => Promise.all(tasks.map(task))
