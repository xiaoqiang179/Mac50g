import { canonicalExpression } from './limit-expression.js';

// 这里只核对最终声明与读回值。计算是否实际执行由任务记录另行判定。
export interface VerificationEvidence {
  displayText?: string;
  stack?: { text?: string; formula?: string };
}

export interface Consistency {
  readBack: boolean;
  verified: boolean;
  mismatch: boolean;
  reason: string;
}

// 屏幕上的层号、软键编号、标题不是结果。多行排版的分式等需按 RPL 对象核对。
export function primaryValue(evidence: VerificationEvidence): string | undefined {
  const stack = evidence.stack?.formula?.trim() || evidence.stack?.text?.trim();
  if (stack) return stack;
  const lines = evidence.displayText?.trim().split("\n").map(line => line.trim()).filter(Boolean) ?? [];
  const top = lines.filter(line => /^1\s*:/.test(line));
  if (top.length === 1 && lines.slice(lines.indexOf(top[0]) + 1).every(line => /^F1:/.test(line))) {
    return top[0].replace(/^1\s*:\s*/, "") || undefined;
  }
  if (lines.length === 1 && scalar(lines[0])) return lines[0];
  return undefined;
}

// 不以“最后一次匹配标签”替代最终声明。同一轮有多份声明时，每份都要能独立核对。
function finalClaims(answer: string): string[] {
  const text = answer.trim().replace(/\*\*|[`$]/g, "");
  const marker = /(?:结果|答案|极限|公式|秩|栈顶值?|得数|结论)\s*(?:等于|是|为|[:：=≈])|(?:读回(?:栈顶(?:值)?(?:为|是)?)?|算出|等于)\s*[:：]?|\b(?:result|answer|limit|rank)\s*(?:is\b|[:=≈])/gi;
  const labels = [...text.matchAll(marker)];
  if (!labels.length) {
    // 无标签的旧版答复只取独立末行的值或等式右端。
    const parts = text.split("\n").at(-1)!.split(/[=≈]/);
    if (parts.length > 2 || (parts.length === 2 && !canonicalExpression(parts[0].replaceAll('√', 'SQRT ')))) return [];
    const last = parts.at(-1)!.trim().replace(/[.。]$/, "");
    return last ? [last] : [];
  }
  const claims: string[] = [];
  for (const [index, label] of labels.entries()) {
    if (/(?:原来|原|之前|上次|旧|previous|old)\s*(?:的)?$/i.test(text.slice(labels[index - 1]?.index ?? 0, label.index))) continue;
    const segment = text.slice(label.index + label[0].length, labels[index + 1]?.index).trim();
    const [first, ...tail] = segment.split(/[，。；;\n]|,\s+/);
    // 额外的数值或公式没有对应标签，无法确定它是解释还是另一个结论。
    if (!first || tail.some(part => /\p{Number}|\b[A-Z]\b|[+×÷*/^−-]/u.test(part))) return [];
    const value = first.trim().replace(/[.]$/, "");
    const repeated = /^([+−-]?[\d.]+)\s*[（(][\d .+×÷*\/−-]+[=＝]\s*\1[）)]$/.exec(value);
    claims.push(repeated?.[1] ?? value);
  }
  return claims;
}

// 以分子分母比较十进制、科学计数法和整数分数，避免浮点舍入把相邻大整数或极小值判成相等。
function scalar(input: string): [bigint, bigint] | undefined {
  if (input.length > 1024) return;
  const value = input.replaceAll("−", "-").replaceAll("ᴇ", "E");
  const fraction = /^([+-]?\d+)\s*\/\s*(\d+)$/.exec(value);
  if (fraction) {
    const denominator = BigInt(fraction[2]);
    return denominator ? [BigInt(fraction[1]), denominator] : undefined;
  }
  const match = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!match || (!match[2] && !match[3])) return;
  const [, sign, whole, digits = "", exponent = "0"] = match;
  const power = Number(exponent) - digits.length;
  if (Math.abs(power) > 4096) return;
  const integer = BigInt(sign + whole.replaceAll(",", "") + digits);
  return power < 0 ? [integer, 10n ** BigInt(-power)] : [integer * 10n ** BigInt(power), 1n];
}

export function assessConsistency(answer: string, evidence: VerificationEvidence): Consistency {
  const value = primaryValue(evidence);
  const readBack = !!(value || evidence.displayText?.trim());
  const claims = finalClaims(answer);
  if (!value || !claims.length) {
    return { readBack, verified: false, mismatch: false, reason: "无法确定完整的最终声明或读回值" };
  }
  const expected = scalar(value);
  const normalize = (s: string) => s.replaceAll("−", "-").replace(/\s+/g, " ").replace(/ ?([+*/^()=-]) ?/g, "$1");
  let verified = true;
  let mismatch = false;
  for (const claim of claims) {
    const actual = scalar(claim);
    if (expected && actual) {
      if (expected[0] * actual[1] !== expected[1] * actual[0]) {
        verified = false;
        mismatch = true;
      }
    } else if (normalize(value) !== normalize(claim)) verified = false;
  }
  const reason = verified ? "最终声明与读回一致"
    : mismatch ? `最终声明与读回不一致，读回值为 ${value}`
    : "无法确认最终声明与读回一致";
  return { readBack, verified, mismatch, reason };
}

/** 声明只允许逐层原值与份数。自由文本可能同时含有正确数值和未经证实的另一项声明。 */
export function checkSequenceClaim(claim: { values: string[]; prints: number },
    levels: readonly { value: string | null }[], prints: number): Consistency {
  const readBack = levels.every(level => level.value !== null);
  const verified = readBack && levels.length === claim.values.length && prints === claim.prints &&
    levels.every((level, i) => level.value === claim.values[i]);
  return { readBack, verified, mismatch: readBack && !verified,
    reason: !readBack ? '目标对象缺少可核对的原值。' :
      verified ? '已核对目标对象、层序和本次打印份数。' : '声明的对象、层序或打印份数与实际读回不一致。' };
}
