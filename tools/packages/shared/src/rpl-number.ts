/** Real constants observed in HP 50g ROM 2.15 lists. Addresses are one DOREAL object (21 nibbles) apart. */
export function realConstant(address: number): string | undefined {
  const index = (address - 0x2f937) / 21;
  if (!Number.isInteger(index) || index < 0 || index > 18) return undefined;
  return (index <= 9 ? index : 9 - index) + '.';
}

/**
 * Follow RPL_GetZInt in Emu48 Plus STACK.C. Keep exact integers as digit strings to prevent
 * rounding beyond 53 bits.
 */
export function integerText(payload: Uint8Array): string | undefined {
  if (payload.length === 1) return payload[0] === 0 ? '0' : undefined;
  const sign = payload.at(-1);
  if ((sign !== 0 && sign !== 9) || payload.at(-2) === 0) return undefined;
  if (payload.some(digit => digit > 9)) return undefined;
  return (sign === 9 ? '-' : '') + Array.from(payload.subarray(0, -1)).reverse().join('');
}

/**
 * Follow RPL_GetBcd in Emu48 Plus STACK.C. The exponent uses three-digit ten's complement and
 * the 12-digit BCD mantissa is reversed. Exponent 500 and unnormalized mantissas cannot
 * establish a finite real value.
 */
function realText(payload: Uint8Array, decimalPoint: boolean): string | undefined {
  if (payload.length !== 16 || payload.some(digit => digit > 9)) return undefined;
  const sign = payload[15];
  if (sign !== 0 && sign !== 9) return undefined;
  let exponent = payload[0] + payload[1] * 10 + payload[2] * 100;
  if (exponent === 500) return undefined;
  if (exponent > 500) exponent -= 1000;
  const digits = Array.from(payload.subarray(3, 15)).reverse().join('').replace(/0+$/, '');
  if (!digits) return !sign && !exponent ? (decimalPoint ? '0.' : '0') : undefined;
  if (digits[0] === '0') return undefined;
  const prefix = sign === 9 ? '-' : '';
  const point = exponent + 1;
  if (point > 12 || point - digits.length < -12) {
    const mantissa = digits.length === 1 ? digits : digits[0] + '.' + digits.slice(1);
    return prefix + mantissa + 'E' + exponent;
  }
  if (point <= 0) return prefix + '0.' + '0'.repeat(-point) + digits;
  if (point < digits.length) return prefix + digits.slice(0, point) + '.' + digits.slice(point);
  // Preserve exact integer and real types in mixed matrices and lists. Complex components are always real.
  return prefix + digits.padEnd(point, '0') + (decimalPoint ? '.' : '');
}

/** DOCMP stores two consecutive reals without prologs. If either is corrupt, return neither. */
export function decimalText(payload: Uint8Array): string | undefined {
  if (payload.length === 16) return realText(payload, true);
  if (payload.length !== 32) return undefined;
  const re = realText(payload.subarray(0, 16), false);
  const im = realText(payload.subarray(16), false);
  return re !== undefined && im !== undefined ? '(' + re + ',' + im + ')' : undefined;
}
