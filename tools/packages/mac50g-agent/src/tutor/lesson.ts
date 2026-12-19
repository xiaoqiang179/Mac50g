import type { ReadBack } from '../verify.js'

export type Say = (zh: string, en: string) => string
export interface TutorProgress {
  stage: 'guided' | 'practice'
  hints: number
  outcome?: 'independent' | 'hinted' | 'demonstrated' | 'unknown'
}

interface Stack {
  depth: number
  levels: string[]
  entry: string
}

export interface Lesson extends TutorProgress {
  base?: Stack
  sawFactors?: boolean
}

export function factors({ stage }: Lesson) {
  return stage === 'guided' ? [12, 34] : [23, 15]
}

// 只在带层号的 RPN 主栈上教学。编辑行末的 ◄ 是 LCD 字形，不是栈对象。
export function inspect(frame: ReadBack, say: Say): Stack | string {
  const { environment, stack, displayText: text = '' } = frame
  const { lcd, host } = environment ?? {}
  if (frame.pending || host?.heldKeys?.length) {
    return say('按键或计算尚未结束。等屏幕稳定后再检查。', 'Wait for the keys and calculation to settle.')
  }
  if (frame.readbackError || !text) {
    return say('现在无法看清屏幕和栈。请确认计算器已开机，再让我检查。', 'I can’t read the display and stack. Check that the calculator is on.')
  }
  if (lcd?.mode === 'ALG') {
    return say('状态栏显示 ALG。本课用 RPN，请在 MODE 中自行选择 RPN，回到主栈后继续。',
      'The header shows ALG. Select RPN in MODE and return to the stack for this lesson.')
  }
  const lines = text.split('\n').map(line => line.trim())
  const first = lines.findIndex(line => line.startsWith('1:'))
  if (lcd?.mode !== 'RPN' || first < 0 || lcd.focus) {
    const cancel = /\b(F[1-6]):\s*(CANCL|CANCEL)\b/i.exec(text)?.[0]
    const focus = lcd?.focus?.text
    return (focus ? say(`当前焦点在“${focus}”。`, `The selection is “${focus}”. `) : '') +
      (cancel ? say(`若要放弃本页修改，请用屏幕下方的 ${cancel} 返回主栈。`,
        `To discard edits, use ${cancel} below the display to return to the stack.`) :
        say('还看不清 RPN 主栈。请先确认所在界面，回到主栈再继续。', 'I can’t identify the RPN stack. Check the screen and return to the stack.'))
  }
  const depth = host?.stackDepth
  const levels = [1, 2, 3].map(n => lines.find(line => line.startsWith(n + ':'))?.slice(2).trim() ?? '')
  const rest = lines.slice(first + 1).filter(line => line && !/^F[1-6]:/.test(line))
  const entry = rest.join(' ').match(/^([\d ]+)◄$/)?.[1]?.trim()
  if (depth === undefined || (depth > 0 && (!stack || !levels[0])) ||
      (depth === 0 && levels[0]) || (rest.length && !entry)) {
    return say('栈与编辑行的信息还不完整，请先确认屏幕内容，保留现有输入。', 'The stack or edit line is unclear. Check the screen and keep your input.')
  }
  if (depth && (!/^(integer|real)$/.test(stack?.objectType ?? '') ||
      Number(stack?.text) !== Number(levels[0]))) {
    // 原有栈顶可以是任意对象，但不能把字符串或遮挡造成的数字当作本题答案。
    levels[0] = ''
  }
  return { depth, levels, entry: entry ?? '' }
}

function hint(lesson: Lesson, next: string, say: Say) {
  const [a, b] = factors(lesson)
  if (++lesson.hints === 1) {
    return say('提示一。先让两个因数彼此分开，运算符放到最后。', 'First hint. Separate the two factors. The operator comes last.')
  }
  if (lesson.hints === 2) {
    return say(`键位提示。${next}不用白色或橙色 Shift。`, `Key hint. ${next} No white or orange Shift is needed.`)
  }
  return say(`从空编辑行开始的完整顺序是 ${a} → ENTER → ${b} → ×。只做剩下的步骤。${next}`,
    `From a blank edit line the sequence is ${a} → ENTER → ${b} → ×. Only do the remaining steps. ${next}`)
}

// 记录本题开始前的栈深和可见栈顶。新结果和出现过两个因数是两项独立证据。
export function guide(lesson: Lesson, current: Stack, wantsHint: boolean, say: Say): string {
  const [a, b] = factors(lesson)
  const problem = `${a} × ${b}`
  const { depth, levels, entry } = current
  const base = lesson.base ??= current
  const added = depth - base.depth
  const top = Number(levels[0])
  const preserved = !base.depth || !base.levels[0] || levels[added] === base.levels[0]
  if (!entry && added === 1 && top === a * b && preserved) {
    lesson.outcome = !lesson.sawFactors ? 'unknown' : lesson.hints || lesson.stage === 'guided' ? 'hinted' : 'independent'
    const recap = lesson.outcome === 'unknown'
      ? say('未看到两个因数的录入，无法判断操作过程。', 'I didn’t see both factors, so I can’t assess the method. ')
      : lesson.outcome === 'independent'
        ? say('你独立完成了练习。', 'You completed the exercise independently. ')
        : say('你在引导下完成了这一步。', 'You completed this with guidance. ')
    return say(`新栈顶是 ${top}。`, `The new top is ${top}. `) + recap +
      say('ENTER 把两个数分开，× 用一个积替换两个因数。', 'ENTER separates the numbers and × replaces the two factors with one product.')
  }

  const other = top === b ? a : b
  const one = added === 1 && (top === a || top === b)
  const pair = (added === 2 && (top === a || top === b) && Number(levels[1]) === other && !entry) ||
    (one && entry === String(other)) || (added === 0 && [`${a} ${b}`, `${b} ${a}`].includes(entry))
  lesson.sawFactors = preserved && pair
  if (!preserved || (added !== 0 && !one && !pair)) {
    return say(`本题 ${problem} 的栈与预期不符。先核对新增的层，只修正本题的输入，保留原栈。`,
      `The stack differs from what I expected for ${problem}. Check the new levels and keep the original stack intact.`)
  }

  let observed = ''
  let next: string
  if (pair) {
    observed = say('两个因数已经分开。', 'Both factors are separate. ')
    next = say('按 ×，观察两个数怎样合成一个积。', 'Press × and watch the two numbers become one product.')
  } else if (entry) {
    observed = say(`编辑行里是 ${entry}。`, `The edit line shows ${entry}. `)
    const expected = one ? other : entry.startsWith(String(b)) ? b : a
    if (!String(expected).startsWith(entry)) {
      const joined = !one && entry === `${expected}${expected === a ? b : a}`
      observed += joined ? say('两数连成了一个数。', 'The factors ran together. ') : ''
      next = joined
        ? say(`只在光标仍在末尾时按两次 ⌫，留下 ${expected}，不要清栈。`,
          `With the cursor still at the end, press ⌫ twice to keep ${expected}. Don’t clear the stack.`)
        : say(`请在编辑行内修正为 ${expected}，保留原有栈。`, `Correct the edit line to ${expected} and keep the stack intact.`)
      if (!wantsHint) lesson.hints++
    } else {
      next = entry === String(expected)
        ? say('按 ENTER，让这个数单独进入栈顶。', 'Press ENTER to put this number on its own stack level.')
        : say(`补全 ${expected}，先别按运算符。`, `Finish entering ${expected} before using an operator.`)
    }
  } else if (one) {
    observed = say(`栈顶已有 ${top}。`, `The top now holds ${top}. `)
    next = say(`输入 ${other}，让它留在编辑行，和第一个因数分开。`, `Type ${other} and leave it on the edit line, separate from the first factor.`)
  } else {
    observed = say(`本题是 ${problem}。`, `The exercise is ${problem}. `)
    if (top === a * b) observed += say('这个栈顶在练习前就有了。', 'That top value predates this exercise. ')
    next = say(`先输入 ${a} 并按 ENTER。它会单独进入栈顶，这样下一个数就不会接在它后面。`,
      `Enter ${a} and press ENTER. Putting it on the stack keeps the next number separate.`)
  }
  if (wantsHint) return observed + hint(lesson, next, say)
  if (lesson.stage === 'practice' && !lesson.hints) {
    return observed + say('请继续独立尝试。需要时可以说“提示”。', 'Keep trying on your own. Ask for a hint if needed.')
  }
  return observed + next
}
