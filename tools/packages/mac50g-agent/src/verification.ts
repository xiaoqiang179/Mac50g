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

// 声明优先于推导中间的等式。找不到声明时，只接受独立值或末行等式的右端。
function finalClaim(answer: string): string {
  const text = answer.trim().replace(/\*\*|[`$]/g, "");
  const marker = /(?:结果|答案|极限|公式|秩|栈顶值?|得数|结论)\s*(?:等于|是|为|[:：=≈])|(?:读回(?:栈顶(?:值)?(?:为|是)?)?|算出|等于)\s*[:：]?|\b(?:result|answer|limit|rank)\s*(?:is\b|[:=≈])/gi;
  const claims = [...text.matchAll(marker)].filter(match =>
    !/(?:原来|原|之前|上次|旧|previous|old)\s*(?:的)?$/i.test(text.slice(0, match.index)));
  claims.reverse();
  const last = claims.find(match => /(?:最终|本次|final)\s*$/i.test(text.slice(0, match.index))) ?? claims[0];
  const value = last ? text.slice(last.index + last[0].length) : text.split("\n").at(-1)!.split(/[=≈]/).at(-1)!;
  // 数值后有括号重述算式时，只在两个结果逐字相同的情况下去掉重述。
  const repeated = /^([+−-]?[\d.]+)\s*[（(][\d .+×÷*\/−-]+[=＝]\s*\1[）)](?:[，。；,\s]|$)/.exec(value.trim());
  if (repeated) return repeated[1];
  return value.trim().split(/[，。；;\n]|,\s+/)[0].trim().replace(/[.]$/, "");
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
  const claim = finalClaim(answer);
  if (!value || !claim) {
    return { readBack, verified: false, mismatch: false, reason: "缺少可核对的最终声明或读回值" };
  }
  const expected = scalar(value);
  const actual = scalar(claim);
  const normalize = (s: string) => s.replaceAll("−", "-").replace(/\s+/g, " ").replace(/ ?([+*/^()=-]) ?/g, "$1");
  const verified = expected && actual
    ? expected[0] * actual[1] === expected[1] * actual[0]
    : normalize(value) === normalize(claim);
  const mismatch = !verified && !!expected && !!actual;
  const reason = verified ? "最终声明与读回一致"
    : mismatch ? `最终声明与读回不一致，读回值为 ${value}`
    : "无法确认最终声明与读回一致";
  return { readBack, verified, mismatch, reason };
}
