import { sequenceEn } from '../locales/sequence-en.js';
import { errorTextFor, type SequenceDiagnostic } from './diagnostic.js';

export interface PressReceipt {
  accepted: string[];
  failure?: { code: string; diagnostic: SequenceDiagnostic; inputSent: boolean | null };
}

// Share the same receipt fields for an approved ON and a task keystroke.
// An absent or malformed receipt must not be rendered as zero input.
export function describeReceipt({ failure, accepted }: PressReceipt) {
  if (!failure) return { status: 'ok', accepted, inputSent: true };
  const { code, diagnostic, inputSent } = failure;
  return { status: 'error', accepted: inputSent === null ? null : accepted, inputSent,
    error: { code, message: sequenceEn[diagnostic], inputSent }, errorText: errorTextFor(diagnostic) };
}

export function checkReceipt(value: unknown, keys: readonly string[]): PressReceipt {
  const raw = value as { accepted?: unknown; rejected?: unknown; cancelled?: unknown } | null;
  const accepted = raw?.accepted;
  // Record only a confirmed contiguous prefix. Reordered, extra, or
  // unacknowledged keys cannot establish zero input.
  if (!Array.isArray(accepted) || accepted.length > keys.length ||
      !keys.slice(0, accepted.length).every((key, i) => accepted[i] === key) ||
      typeof raw?.cancelled !== 'boolean' || !Array.isArray(raw.rejected) || raw.rejected.length) {
    return { accepted: [], failure: {
      code: 'invalid_receipt', diagnostic: 'invalidReceipt', inputSent: null,
    } };
  }
  if (raw.cancelled || accepted.length !== keys.length) {
    return { accepted, failure: {
      code: raw.cancelled ? 'press_cancelled' : 'partial_press',
      diagnostic: raw.cancelled ? 'pressCancelled' : 'partialPress',
      inputSent: accepted.length > 0,
    } };
  }
  return { accepted };
}
