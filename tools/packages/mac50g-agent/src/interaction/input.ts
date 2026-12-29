import { z } from 'zod';
import { physicalSegment } from '../sandbox/input.js';
import { parseLiteral } from '../sequence/input.js';
import type { MCPToolInfo } from '../providers/provider.js';

// The native keyboard, including the six live soft-key positions, is authoritative.
const legend = z.object({
  key: z.string().min(1), normal: z.string(), leftShift: z.string(), rightShift: z.string(),
  alpha: z.string(), liveLCDSlot: z.int().min(1).max(6).optional(),
});
export const keyboard = z.object({
  keys: z.array(z.string()).min(1), legends: z.array(legend).optional(), previewContacts: z.int().positive().optional(),
});
export type Keyboard = z.infer<typeof keyboard>;
const physical = physicalSegment(z.string().min(1).describe('Physical key ID from read_calculator.'));
const { gestures, expecting } = physical.in.shape;
// Preserve precision by retaining decimal text. Integers in the exact JSON
// range are also safe to serialize without using floating-point arithmetic.
const cell = z.union([z.int(), z.string().trim().min(1)]).transform((value, ctx) => {
  const text = String(value);
  const scalar = parseLiteral(text);
  if (!scalar || 'rows' in scalar || 'tokens' in scalar) {
    ctx.addIssue({ code: 'custom', message: 'Use one numeric value per cell.' });
    return z.NEVER;
  }
  return text;
});
const rows = z.array(z.array(cell).min(1)).min(1).transform((values, ctx) => {
  if (!values.every(row => row.length === values[0].length)) {
    ctx.addIssue({ code: 'custom', message: 'Rows must have the same length.' });
    return z.NEVER;
  }
  return '[' + values.map(row => '[' + row.join(' ') + ']').join(' ') + ']';
});
const step = z.union([
  z.strictObject({
    push: z.union([z.string().trim().min(1), rows]).describe(
      'One complete RPN literal or all rectangular rows at once. Preserve decimal cells as strings. The host types the object and presses ENTER.'),
  }),
  z.strictObject({
    cmd: z.string().trim().min(1).describe('A single command name or legend. The host uses the actual keyboard or spells it in ALPHA.'),
  }),
  z.strictObject({ keys: gestures, expecting }),
  // A single physical gesture is the same operation as a one-item key batch.
  gestures.element.transform(gesture => ({ keys: [gesture] })),
]);
export const operation = z.strictObject({
  steps: z.array(step).min(1).describe('Ordered actions. Batch through predictable screens and stop only where new evidence affects a decision.'),
  purpose: z.string().trim().min(1).describe('Explain the intended effect on the current calculator.'),
});

export function tool(name: string, description: string, schema: z.ZodType): MCPToolInfo {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  return { name, description, inputSchema };
}

export const operateTool = tool('operate_calculator',
  'Submit one batch covering the predictable part of the task. Mix whole-object push, cmd and physical keys. ' +
  'All paths use real keystrokes. Use keys for specific gestures, editors or menus, without implicit ENTER. ' +
  'Set expecting.label or expecting.focus for context-dependent steps. The host checks intermediate states ' +
  'and stops on a mismatch. Read receipts and remaining before continuing. Never replay confirmed input.', operation);

export type Input = z.infer<typeof operation>;
export type Segment = z.output<typeof physical>;

// Normalize keyboard typography, not the meaning or validity of mathematical operations.
function printed(value: string) {
  return value.trim().replaceAll('−', '-').replaceAll('×', '*').replaceAll('÷', '/')
    .replaceAll('->', '→').replace(/^(\(|\[|\{)\s+(\)|\]|\})$/, '$1$2');
}

// Index the actual keyboard once per proposal. Unprinted names are spelled in ALPHA mode.
// A caption such as √X carries its operand placeholder. A bare X is a separate physical key.
class Keycaps {
  private readonly captions = new Map<string, string[]>();
  private readonly letters = new Map<string, string>();
  private readonly prefixes = new Map<string, string[]>();

  constructor(device: Keyboard) {
    for (const key of device.legends ?? []) {
      if (key.alpha) this.letters.set(key.alpha, key.key);
      for (const layer of ['normal', 'leftShift', 'rightShift'] as const) {
        const label = printed(key[layer]);
        if (!label) continue;
        const path = layer === 'normal' ? [key.key] : [layer, key.key];
        this.captions.set(label, path);
        const prefix = /^(\p{Sm})X$/u.exec(label);
        if (prefix) this.prefixes.set(prefix[1], path);
        if (/^[A-Z]ˣ$/u.test(label)) this.captions.set('^', path);
      }
    }
  }

  private caption(label: string) {
    const path = this.captions.get(label) ?? this.prefixes.get(label);
    if (!path) throw Error('No matching legend. Read the keyboard and use physical gestures.');
    return path;
  }

  private spell(name: string): string[] {
    return [...name].flatMap(character => {
      if (/^\d$/.test(character)) return this.caption(character);
      const key = this.letters.get(character.toUpperCase());
      if (!key) throw Error('The keyboard has no ALPHA legend for this character. Use physical gestures.');
      return character !== character.toUpperCase() ? ['alpha', 'leftShift', key] : ['alpha', key];
    });
  }

  command(command: string) {
    const text = printed(command);
    if (!this.captions.has(text) && !this.prefixes.has(text) && /^[A-Za-z][A-Za-z0-9]*$/.test(text)) {
      return [...this.spell(text.toUpperCase()), ...this.caption('ENTER')];
    }
    return this.caption(text);
  }

  // Preserve all typed digits and decimal points. Only the ROM converts these into numeric objects.
  private number(text: string) {
    const [mantissa, exponent] = text.split(/[Ee]/);
    const component = (s: string) => {
      const magnitude = s.replace(/^[+-]/, '').replace(/^\./, '0.');
      const keys = [...magnitude].flatMap(digit => this.caption(digit));
      if (s.startsWith('-')) keys.push(...this.caption('+/-'));
      return keys;
    };
    const keys = component(mantissa);
    if (exponent !== undefined) keys.push(...this.caption('EEX'), ...component(exponent));
    return keys;
  }

  private scalar(text: string, nested: boolean) {
    if (!text.startsWith('(')) return this.number(text);
    const [real, imaginary] = text.slice(1, -1).split(',');
    return [...this.caption('()'), ...this.number(real.trim()), ...this.caption(','), ...this.number(imaginary.trim()),
      ...(nested ? ['right'] : [])];
  }

  literal(value: string): string[] {
    const text = printed(value);
    // The shared parser accepts identifiers in function position. Bind symbolic prefix keys to
    // temporary, collision-free identifiers for parsing only. Never send those names to the ROM.
    const symbols = new Map<string, string[]>();
    const source = text.replace(/\p{Sm}(?= *\()/gu, symbol => {
      const path = this.prefixes.get(symbol);
      if (!path) return symbol;
      let marker = '_op' + symbols.size;
      while (text.includes(marker)) marker += '_';
      symbols.set(marker, path);
      return marker;
    });
    const literal = parseLiteral(source);
    if (!literal) throw Error('Expected one entry. Use physical gestures for other syntax.');
    const keys: string[] = [];
    if ('tokens' in literal) {
      keys.push(...this.caption("'"));
      const { tokens } = literal;
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        const prefix = symbols.get(token);
        // A prefix symbol binds only to the next term. Enter the original parentheses explicitly.
        if (prefix) keys.push(...prefix);
        else if (/^[.\d]/.test(token)) keys.push(...this.number(token));
        else if (/^\p{L}/u.test(token)) keys.push(...this.spell(token));
        else if (token === ')') keys.push('right');
        else keys.push(...this.caption(token === '(' ? '()' : token));
      }
    } else if ('rows' in literal) {
      keys.push(...this.caption(literal.kind === 'list' ? '{}' : '[]'));
      for (const [index, row] of literal.rows.entries()) {
        if (index) keys.push('right');
        if (literal.kind === 'matrix') keys.push(...this.caption('[]'));
        for (const [column, cell] of row.entries()) {
          if (column) keys.push(...this.caption('SPC'));
          keys.push(...this.scalar(cell, true));
        }
      }
    } else {
      keys.push(...this.scalar(text, false));
    }
    return [...keys, ...this.caption('ENTER')];
  }
}

export function commandKeys(command: string, device: Keyboard) {
  return new Keycaps(device).command(command);
}

export function segments(input: Input, device: Keyboard): Segment[] {
  const caps = new Keycaps(device);
  return input.steps.map((value, index) => {
    try {
      if ('keys' in value) {
        const guard = 'expecting' in value ? value.expecting : undefined;
        const segment = physical.parse({ gestures: value.keys, expecting: guard });
        for (const event of segment.gestures) {
          const names = 'chord' in event ? event.chord : [event.key];
          if (new Set(names).size !== names.length || names.some(k => !device.keys.includes(k))) {
            throw new Error('Check physical key names and duplicate contacts.');
          }
        }
        return segment;
      }
      const names = 'push' in value ? caps.literal(value.push) : caps.command(value.cmd);
      return { gestures: names.map(key => {
        if (!device.keys.includes(key)) throw new Error('The device does not expose this key.');
        return { key };
      }) };
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Invalid gesture.';
      throw Error('Step ' + (index + 1) + ' before input. ' + detail);
    }
  });
}
