import { numberKeys } from '../number-entry.js';
import { entryKeys } from '../rpn-entry.js';

const letters = new Map(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', c => [entryKeys(c)[1], c]));
const digits = new Map(Array.from('0123456789', c => [numberKeys(c)[0], c]));

// Use intermediate state only to check approved keys. It cannot authorize an unknown key sequence.
// Never split input across PRG, formula editing, or scrolling. Submit objects that cannot be checked
// character by character in one step.
export function pendingEntry(keys: readonly string[]): { text?: string; modifiers: number } | undefined {
  if (keys.length === 1 && keys[0] === 'leftShift') return { modifiers: 1 };
  if (keys.length === 1 && keys[0] === 'rightShift') return { modifiers: 2 };
  let text = '', modifiers = 0;
  for (const key of keys) {
    if (key === 'alpha' && !modifiers) {
      modifiers = 4;
      continue;
    }
    const next = modifiers ? letters.get(key) : key === 'decimal' ? '.' : digits.get(key);
    if (!next) return;
    text += next;
    modifiers = 0;
  }
  if (text.length > 19 || (!text && !modifiers)) return;
  return text ? { text, modifiers } : { modifiers };
}
