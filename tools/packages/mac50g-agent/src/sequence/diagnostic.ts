import type { LocalizedText } from '../language.js';
import { sequenceEn } from '../locales/sequence-en.js';
import { sequenceZhHans } from '../locales/sequence-zh-Hans.js';

// A single wire code can cover several distinct failure causes. Keep the
// cause separate from the calculator evidence and never parse error prose.
export type SequenceDiagnostic = keyof typeof sequenceEn;

export class SequenceProblem extends Error {
  constructor(readonly diagnostic: SequenceDiagnostic) {
    super(sequenceEn[diagnostic]);
  }
}

export function errorTextFor(diagnostic?: SequenceDiagnostic): LocalizedText | undefined {
  return diagnostic && { en: sequenceEn[diagnostic], 'zh-Hans': sequenceZhHans[diagnostic] };
}
