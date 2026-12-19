import { canonicalExpression, type LimitRequest } from './limit-expression.js'

// 从可识别的 RPN 按键还原输入树，仅用于发送前比对提议和原题。真正的输入仍需读 RPL。
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const operators = new Map([['add', '+'], ['subtract', '-'], ['multiply', '*'], ['divide', '/'], ['power', '^']])
const unary = new Map([['sine', 'SIN'], ['cosine', 'COS'], ['tangent', 'TAN'], ['squareRoot', 'SQRT']])

export function rpnInput(keys: readonly string[]): string[] | undefined {
  if (keys.length > 256) return
  const stack: string[] = []
  let number = ''
  function flush() {
    if (number) stack.push(number)
    number = ''
  }
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]
    const digit = digits.indexOf(key)
    if (digit >= 0 || key === 'decimal') {
      number += digit < 0 ? '.' : digit
      continue
    }
    flush()
    if (key === 'enter') continue
    if (key === 'variable') {
      stack.push('X')
      continue
    }
    const arg = stack.pop()
    if (!arg) return
    if (key === 'leftShift' && keys[index + 1] === 'squareRoot') {
      stack.push('(' + arg + ')^2')
      index++
    } else if (key === 'negate') {
      stack.push('-(' + arg + ')')
    } else if (unary.has(key)) {
      stack.push(unary.get(key) + '(' + arg + ')')
    } else {
      const equals = key === 'rightShift' && keys[index + 1] === 'negate'
      const op = equals ? '=' : operators.get(key)
      const left = stack.pop()
      if (!left || !op) return
      stack.push('(' + left + ')' + op + '(' + arg + ')')
      if (equals) index++
    }
  }
  flush()
  const result = stack.map(canonicalExpression)
  return result.every((text): text is string => text !== undefined) ? result : undefined
}

export function checkLimitProposal(request: LimitRequest, keys: readonly string[]) {
  const objects = rpnInput(keys)
  if (!objects?.length) return
  const last = objects.at(-1)!
  const condition = last.includes('=')
  if (condition && last !== request.variable + '=' + request.point) {
    throw new Error('拟录入的变量或趋近点与原题不符，未发键。')
  }
  const formula = condition ? objects.at(-2) : last
  // 允许分批构造原式，例如先构造分子。完整条件随批次提交时要求原式完全相符。
  if (formula && formula !== request.expression &&
      (condition || (formula.includes(request.variable) && !request.expression.includes(formula)))) {
    throw new Error('拟录入的表达式与原题不符，未发键。请保留原式及其分母。')
  }
}
