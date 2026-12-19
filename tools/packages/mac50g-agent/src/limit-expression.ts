// 只解析可从原文独立还原的数学子集。保留运算顺序，不展开、约分或计算答案。
interface Node {
  op: string
  children: Node[]
}

const precedence: Record<string, number> = { '=': 1, '+': 2, '-': 2, '*': 3, '/': 3, '^': 5 }
const functions = new Set(['SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN', 'EXP', 'LN', 'LOG', 'SQRT', 'ABS'])

function parse(source: string): Node | undefined {
  if (source.length > 512) return
  const text = source.trim().toUpperCase().replaceAll('−', '-').replaceAll('×', '*').replaceAll('÷', '/')
    .replaceAll('²', '^2').replaceAll('³', '^3')
  const tokens = text.match(/(?:\d+(?:\.\d*)?|\.\d+)|[A-Z]+|\S/g) ?? []
  let index = 0

  function expression(min: number): Node | undefined {
    const token = tokens[index++]
    if (!token) return
    let left: Node
    if (token === '(') {
      const inner = expression(1)
      if (!inner || tokens[index++] !== ')') return
      left = inner
    } else if (functions.has(token) || token === '-') {
      const arg = expression(token === '-' ? 4 : 6)
      if (!arg) return
      left = { op: token === '-' ? 'neg' : token, children: [arg] }
    } else if (/^(?:[A-Z]|\d+(?:\.\d*)?|\.\d+)$/.test(token)) {
      left = { op: token, children: [] }
    } else return
    while (precedence[tokens[index]] >= min) {
      const op = tokens[index++]
      const right = expression(precedence[op] + (op === '^' ? 0 : 1))
      if (!right) return
      left = { op, children: [left, right] }
    }
    return left
  }

  const result = expression(1)
  return index === tokens.length ? result : undefined
}

function render(node: Node, min = 1): string {
  const { op, children: [left, right] } = node
  if (!left) return op
  if (!right && op !== 'neg') return op + '(' + render(left) + ')'
  const power = op === 'neg' ? 4 : precedence[op]
  const text = op === 'neg' ? '-' + render(left, power) :
    render(left, power + (op === '^' ? 1 : 0)) + op + render(right, power + (op === '^' ? 0 : 1))
  return power < min ? '(' + text + ')' : text
}

export function canonicalExpression(source: string) {
  const root = parse(source)
  return root ? render(root) : undefined
}

export interface LimitRequest {
  expression: string
  variable: string
  point: string
}

export function parseLimit(intent: string): LimitRequest | undefined {
  if (!/极限|\blim(?:it)?\b/i.test(intent) || /[左右]极限|单侧|从[左右]|one.sided/i.test(intent)) return
  const text = intent.replaceAll('−', '-').replaceAll('→', '->')
  const condition = /(?:([A-Z])\s*(?:趋于|趋向|趋近于?|->|approaches)\s*|在\s*)(-?(?:\d+(?:\.\d+)?|\.\d+))(?=\s|时|处|的|[,，。；;)]|$)/gi
  const conditions = [...text.matchAll(condition)]
  if (conditions.length !== 1) return
  const match = conditions[0]
  if (!match[1] && !/^\s*处/.test(text.slice(match.index! + match[0].length))) return
  const before = text.slice(0, match.index).trim().replace(/(?:在|当|\bas)\s*$/i, '')
    .replace(/^.*(?:求|计算|算|\blimit of\s+)/i, '').trim()
  const after = text.slice(match.index! + match[0].length)
    .replace(/^\s*(?:时|处)?\s*[,，]?\s*/, '').split(/的?极限|[，。；;]/)[0].trim()
  const expression = canonicalExpression(before) ?? canonicalExpression(after)
  if (!expression || expression.includes('=')) return
  const names = new Set(expression.match(/\b[A-Z]\b/g))
  const variable = match[1]?.toUpperCase() ?? (names.size === 1 ? [...names][0] : undefined)
  if (!variable || [...names].some(name => name !== variable)) return
  return { expression, variable, point: match[2] }
}
