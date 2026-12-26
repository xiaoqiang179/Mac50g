import { SequenceProblem } from './diagnostic.js';
import type { HP50gKeyName } from '@mac50g/shared';
import { entryKeys } from '../rpn-entry.js';

export type CommandEffect = 'compute' | 'dup' | 'dup2' | 'swap' | 'over' | 'rot' | 'drop' | 'drop2'
  | 'print' | 'printStack' | 'printScreen';

export interface EncodedCommand {
  name: string;
  keys: string[];
  // Describe only affected top levels. Preserved or reordered objects keep
  // their identity and cannot count as new results.
  inputs: number;
  outputs: number;
  effect: CommandEffect;
}

// Valid only on the HP 50g ROM 2.15 RPN main stack with an empty command line and no modifiers.
// ENTER, backspace, right arrow, and sign change have different meanings while editing.
const shortcuts = new Map<string, HP50gKeyName[]>([
  ['+', ['add']], ['-', ['subtract']], ['*', ['multiply']], ['/', ['divide']], ['^', ['power']],
  ['√', ['squareRoot']], ['SQ', ['leftShift', 'squareRoot']], ['INV', ['reciprocal']], ['NEG', ['negate']],
  ['SIN', ['sine']], ['COS', ['cosine']], ['TAN', ['tangent']],
  ['ASIN', ['leftShift', 'sine']], ['ACOS', ['leftShift', 'cosine']], ['ATAN', ['leftShift', 'tangent']],
  ['EXP', ['leftShift', 'power']], ['LN', ['rightShift', 'power']],
  ['ALOG', ['leftShift', 'exponent']], ['LOG', ['rightShift', 'exponent']],
  ['ABS', ['leftShift', 'divide']],
  ['DUP', ['enter']], ['SWAP', ['right']], ['DROP', ['backspace']],
]);

// Merge synonyms only. FACT aliases ! in the Advanced Reference. ADD works elementwise and cannot become +.
const aliases = new Map([['−', '-'], ['×', '*'], ['÷', '/'], ['!', 'FACT']]);
const commands = new Map<string, EncodedCommand>();

function register(names: string[], inputs: number, outputs: number, effect: CommandEffect = 'compute') {
  for (const name of names) {
    const keys = shortcuts.get(name) ?? entryKeys(name);
    commands.set(name, { name, keys, inputs, outputs, effect });
  }
}

// Admit only paths with fixed stack effects. Spelling a name with ALPHA does
// not establish that the ROM will execute it.
// Limit numeric commands to supported math objects. Exclude programs,
// graphics such as NEG on PICT, and unverified names.
// Exclude paths that prompt for mode changes. ARG on the real value 1 asks to switch to complex mode.
register(['+', '-', '*', '/', '^', 'MOD', 'MIN', 'MAX', 'COMB', 'PERM', 'RND', 'TRNC'], 2, 1);
register(['√', 'SQ', 'INV', 'NEG', 'ABS', 'RE', 'IM', 'CONJ', 'SIN', 'COS', 'TAN',
  'ASIN', 'ACOS', 'ATAN', 'EXP', 'LN', 'ALOG', 'LOG', 'SIGN', 'IP', 'FP', 'CEIL', 'FLOOR', 'FACT'], 1, 1);
// ADD accepts equal-length lists or a list and a scalar. Check DOT and CROSS dimensions. DET, TRACE, and
// matrix SQ/INV need square matrices.
// TRN and TRAN require matrix values. A name mutates its variable in place and returns no matrix (Advanced
// Reference C673, C666).
register(['ADD', 'DOT', 'CROSS'], 2, 1);
register(['DET', 'TRACE', 'RANK', 'TRAN', 'TRN'], 1, 1);
// Verify exact and nonnumeric CAS modes. Differentiation also requires the
// selected or default variable to be unbound.
register(['GCD', 'LCM', 'DERIV'], 2, 1);
register(['DERVX'], 1, 1);
// For two integers in nonnumeric radian mode, IDIV2 puts the quotient at level 2 and remainder at level 1.
register(['IDIV2'], 2, 2);
// Both advance the random state. Check permission and count per
// command. RANM takes a dimension list or matrix.
register(['RAND'], 0, 1);
register(['RANM'], 1, 1);

register(['DUP'], 1, 2, 'dup');
register(['DUP2'], 2, 4, 'dup2');
register(['SWAP'], 2, 2, 'swap');
register(['OVER'], 2, 3, 'over');
register(['ROT'], 3, 3, 'rot');
register(['DROP'], 1, 0, 'drop');
register(['DROP2'], 2, 0, 'drop2');
// PR1 keeps level 1. PRST and PRLCD preserve the stack but need separate
// permissions to print the stack or screen.
register(['PR1'], 1, 1, 'print');
register(['PRST'], 0, 0, 'printStack');
register(['PRLCD'], 0, 0, 'printScreen');

export function encodeCommand(cmd: string): EncodedCommand {
  const command = commands.get(aliases.get(cmd) ?? cmd);
  if (!command) throw new SequenceProblem('unsupportedCommand');
  // Return a private copy so preflight changes to keys cannot affect later requests or reverse lookup.
  return { ...command, keys: [...command.keys] };
}

export function knownCommands(): EncodedCommand[] {
  return Array.from(commands.keys(), encodeCommand);
}

export function commandPaths(): EncodedCommand[] {
  // Shortcuts and full ALPHA sequences require the same permission. Never infer
  // soft key meanings from an unverified menu.
  return knownCommands().flatMap(command => {
    const { name } = command;
    if (shortcuts.has(name) && /^[A-Z]/.test(name)) return [command, { ...command, keys: entryKeys(name) }];
    return [command];
  });
}
