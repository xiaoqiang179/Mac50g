export interface Consistency {
  readBack: boolean;
  verified: boolean;
  mismatch: boolean;
  reason: string;
}

/**
 * Check raw values by level and the copy count. Neither the model's assessment nor its
 * explanation replaces these checks.
 */
export function checkSequenceClaim(claim: { values: string[]; prints: number },
    levels: readonly { value: string | null }[], prints: number): Consistency {
  const readBack = levels.every(level => level.value !== null);
  const verified = readBack && levels.length === claim.values.length && prints === claim.prints &&
    levels.every((level, i) => level.value === claim.values[i]);
  return { readBack, verified, mismatch: readBack && !verified,
    reason: !readBack ? '目标对象缺少可核对的原值。' :
      verified ? '已核对目标对象、层序和本次打印份数。' : '声明的对象、层序或打印份数与实际读回不一致。' };
}
