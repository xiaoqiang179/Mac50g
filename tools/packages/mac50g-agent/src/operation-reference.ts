// 打印范围识别只使用动作名称，不从历史文字重建对象或权限。
const verb = '打印|印|求秩|求行列式|转置|求平方|取回|平方|相加|相减|相乘|相除';
export const operationNoun = new RegExp(
  '(?:刚才|刚刚|上一?[轮次]|之前)(' + verb + ')(用的|过的|的)(?:那|这)?(?:个|张|份|组)?' +
  '(矩阵|数组|向量|表达式|公式|字符串|列表|数值|数字|整数|对象|结果|答案|得数|数(?!学))', 'g');

export function repeatsPrint(intent: string) {
  const text = intent.trim().replace(/[。！!.]+$/, '').replace(/^(?:请|麻烦)?(?:帮我|给我)?(?:现在)?(?:只)?/, '').trim();
  const cn = text.replace(/\s+/g, '');
  if (/^(?:重印|重新打印)(?:[一1][遍次份])?$/.test(cn) ||
      /^(?:please\s+)?(?:reprint|print(?: it)? again|print one more copy)$/i.test(text)) return true;
  if (!cn.startsWith('再')) return false;
  const body = cn.slice(1).replace(/[一1][遍次份]$/, '');
  return body === '打印' || body === '印';
}
