import { bothLanguages, selectedText, type Language, type LocalizedText } from './language.js';

export interface Consistency {
  readBack: boolean;
  verified: boolean;
  mismatch: boolean;
  reason: string;
  reasonText: LocalizedText;
}

export function verificationReason(key: 'missing' | 'verified' | 'mismatch' | 'references', language?: Language) {
  const reasonText = bothLanguages(text => text.verification[key]);
  return { reason: selectedText(reasonText, language), reasonText };
}

/**
 * Check raw values by level and the copy count. Neither the model's assessment nor its
 * explanation replaces these checks.
 */
export function checkSequenceClaim(claim: { values: string[]; prints: number },
    levels: readonly { value: string | null }[], prints: number, language?: Language): Consistency {
  const readBack = levels.every(level => level.value !== null);
  const verified = readBack && levels.length === claim.values.length && prints === claim.prints &&
    levels.every((level, i) => level.value === claim.values[i]);
  return { readBack, verified, mismatch: readBack && !verified,
    ...verificationReason(!readBack ? 'missing' : verified ? 'verified' : 'mismatch', language) };
}
