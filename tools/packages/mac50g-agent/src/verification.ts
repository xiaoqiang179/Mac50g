// 判断模型最终答复是否真的和计算器读回一致。屏幕上有任意文字不算验证。

export interface VerificationEvidence {
  displayText?: string;
  stack?: { text?: string; formula?: string };
}

export interface Consistency {
  readBack: boolean;
  verified: boolean;
  reason: string;
}

const NUMBER = /[+-−]?(?:\d+\.\d*|\.\d+|\d+)(?:[eEᴇ][+-]?\d+)?/g;

export function assessConsistency(answer: string, evidence: VerificationEvidence): Consistency {
  const primary = primaryValue(evidence);
  if (!primary) {
    return { readBack: false, verified: false, reason: "没有读到屏幕或栈内容" };
  }
  const answerText = answer.trim();
  if (!answerText) {
    return { readBack: true, verified: false, reason: "答复为空" };
  }
  if (valueMatches(answerText, primary)) {
    return { readBack: true, verified: true, reason: "答复包含计算器读回的结果" };
  }
  return {
    readBack: true,
    verified: false,
    reason: `答复与读回不一致。读回：${primary}`,
  };
}

function primaryValue(evidence: VerificationEvidence): string | undefined {
  const formula = evidence.stack?.formula?.trim();
  if (formula) return formula;
  const text = evidence.stack?.text?.trim();
  if (text) return text;
  const display = evidence.displayText?.trim();
  if (!display) return undefined;
  const lines = display.split("\n").map((line) => line.trim()).filter(Boolean);
  const body = lines.length > 1 ? lines.slice(1).join("\n") : lines[0];
  return body?.trim() || undefined;
}

function valueMatches(answer: string, primary: string): boolean {
  const normalizedAnswer = normalize(answer);
  const normalizedPrimary = normalize(primary);
  if (normalizedPrimary && containsToken(normalizedAnswer, normalizedPrimary)) return true;
  const primaryNumbers = numbersIn(primary);
  if (primaryNumbers.length === 1) {
    const target = primaryNumbers[0]!;
    if (numbersIn(answer).some((value) => nearlyEqual(value, target))) return true;
  }
  const fraction = /^\s*([+-−]?\d+)\s*\/\s*(\d+)\s*$/.exec(primary);
  if (fraction) {
    const value = Number(fraction[1]!.replace("−", "-")) / Number(fraction[2]);
    if (Number.isFinite(value) && numbersIn(answer).some((item) => nearlyEqual(item, value))) {
      return true;
    }
  }
  return false;
}

function normalize(value: string): string {
  return value.replace(/\s+/g, "").replace(/−/g, "-").replace(/ᴇ/gi, "e").toLowerCase();
}

function numbersIn(text: string): number[] {
  return [...text.matchAll(NUMBER)].flatMap((match) => {
    const value = Number(match[0].replace("−", "-").replace(/ᴇ/gi, "e"));
    return Number.isFinite(value) ? [value] : [];
  });
}

function nearlyEqual(left: number, right: number): boolean {
  const scale = Math.max(Math.abs(left), Math.abs(right), 1);
  return Math.abs(left - right) <= 1e-9 * scale;
}

function containsToken(haystack: string, needle: string): boolean {
  let from = 0;
  while (from <= haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) return false;
    const before = index === 0 ? "" : haystack[index - 1]!;
    const after = haystack[index + needle.length] ?? "";
    if (isBoundary(before) && isBoundary(after)) return true;
    from = index + 1;
  }
  return false;
}

function isBoundary(character: string): boolean {
  // 正负号属于数值 token；否则读回 13 时，答复“-13”也会被当成包含 13。
  return character === "" || !/[a-z0-9.+-]/i.test(character);
}
