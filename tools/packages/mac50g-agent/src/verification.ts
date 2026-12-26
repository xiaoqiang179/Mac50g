export interface Consistency {
  readBack: boolean;
  verified: boolean;
  mismatch: boolean;
  reason: string;
}

/** 这里只检查逐层原值与份数。模型对原题的判断和面向用户的说明不能替代这两项。 */
export function checkSequenceClaim(claim: { values: string[]; prints: number },
    levels: readonly { value: string | null }[], prints: number): Consistency {
  const readBack = levels.every(level => level.value !== null);
  const verified = readBack && levels.length === claim.values.length && prints === claim.prints &&
    levels.every((level, i) => level.value === claim.values[i]);
  return { readBack, verified, mismatch: readBack && !verified,
    reason: !readBack ? '目标对象缺少可核对的原值。' :
      verified ? '已核对目标对象、层序和本次打印份数。' : '声明的对象、层序或打印份数与实际读回不一致。' };
}
