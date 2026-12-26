// Scripted models must report the supplied values, order, and counts unchanged. Device evidence must never repair a deliberately false claim.
export function finishArgs(values, prints = 0) {
  const levels = values.map((_, i) => 'f' + (i + 1))
  const evidence = [...levels, ...Array.from({ length: prints }, (_, i) => 'p' + (i + 1))]
  const finding = '申报 ' + values.length + ' 层结果，打印 ' + prints + ' 次。'
  const answer = [...levels.map(ref => '{{' + ref + '}}'), ...(prints ? ['已打印 ' + prints + ' 次。'] : [])].join('\n')
  if (!evidence.length) evidence.push('final')
  return { values, prints, checks: [{ requirement: '核对栈值和打印份数', status: 'met', evidence, finding }],
    answer: answer || '当前栈为空。' }
}
