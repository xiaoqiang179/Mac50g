// Scripted text exercises the same ending as a live response. Only the ROM supplies device evidence.
export function answerText(values, prints = 0, language = 'zh-Hans') {
  const english = language === 'en'
  const printed = english ? 'Printed ' + prints + (prints === 1 ? ' copy.' : ' copies.') : '已打印 ' + prints + ' 次。'
  return [...values, ...(prints ? [printed] : [])].join('\n') ||
    (english ? 'The stack is empty.' : '当前栈为空。')
}
