import { localText, type Language } from './language.js';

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
    levels: readonly { value: string | null }[], prints: number, language?: Language): Consistency {
  const text = localText(language).verification;
  const readBack = levels.every(level => level.value !== null);
  const verified = readBack && levels.length === claim.values.length && prints === claim.prints &&
    levels.every((level, i) => level.value === claim.values[i]);
  return { readBack, verified, mismatch: readBack && !verified,
    reason: !readBack ? text.missing : verified ? text.verified : text.mismatch };
}
