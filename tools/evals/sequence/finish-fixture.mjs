// Scripted models must report the supplied values, order, and counts unchanged. Device evidence must never repair a deliberately false claim.
export function finishArgs(values, prints = 0, language = 'zh-Hans') {
  const levels = values.map((_, i) => 'f' + (i + 1))
  const evidence = [...levels, ...Array.from({ length: prints }, (_, i) => 'p' + (i + 1))]
  const english = language === 'en'
  const requirement = english ? 'Check the stack values and print count' : '核对栈值和打印份数'
  const finding = english ? 'Reported ' + values.length + (values.length === 1 ? ' stack level' : ' stack levels') +
    ' and ' + prints + (prints === 1 ? ' print.' : ' prints.')
    : '申报 ' + values.length + ' 层结果，打印 ' + prints + ' 次。'
  const printed = english ? 'Printed ' + prints + (prints === 1 ? ' copy.' : ' copies.') : '已打印 ' + prints + ' 次。'
  const answer = [...levels.map(ref => '{{' + ref + '}}'), ...(prints ? [printed] : [])].join('\n')
  if (!evidence.length) evidence.push('final')
  return { values, prints, checks: [{ requirement, status: 'met', evidence, finding }],
    answer: answer || (english ? 'The stack is empty.' : '当前栈为空。') }
}
