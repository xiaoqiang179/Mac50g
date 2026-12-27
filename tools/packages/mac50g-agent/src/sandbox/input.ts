import { HP50G_KEYS } from '@mac50g/shared';
import { z } from 'zod';
import type { MCPToolInfo } from '../providers/provider.js';
import { finishClaim } from '../sequence/dialogue.js';

export const screenKind = z.enum(['off', 'mainStack', 'algebraic', 'entry', 'form', 'menu',
  'prompt', 'editor', 'error', 'graph', 'unknown']);
export const focus = z.strictObject({
  text: z.string().max(512), x: z.int().nonnegative(), y: z.int().nonnegative(),
  width: z.int().positive(), height: z.int().positive(),
});
const expecting = z.strictObject({
  kind: screenKind.optional(),
  modifiers: z.int().min(0).max(7).optional(),
  label: z.string().trim().min(1).max(64).optional().describe('Exact current label of the first soft key.'),
  focus: focus.optional().describe('Copy the complete selected item from the last display.'),
});
// Keep the key enum in one place. The opening receipt carries the actual printed legends.
const key = z.enum(HP50G_KEYS);
const duration = z.int().min(50).max(1500);
const gesture = z.union([
  key, z.strictObject({ key, ms: duration }),
  z.strictObject({ chord: z.array(key).min(2).max(3), ms: duration.optional() }),
]);
export const keyBatch = z.strictObject({
  segments: z.array(z.strictObject({
    gestures: z.array(gesture).min(1).max(64),
    expecting: expecting.optional().describe('Optional precondition checked BEFORE the first gesture. ' +
      'Copy current display fields only. Omit if the key is unconditional.'),
  })).min(1).max(8),
}).transform(({ segments }) => ({
  segments: segments.map(({ gestures, expecting }) => ({
    gestures: gestures.map(g => typeof g === 'string' ? { key: g } : g),
    ...(expecting && { expecting }),
  })),
}));
export const program = z.strictObject({
  operation: z.enum(['enter', 'insert', 'edit', 'finish', 'evaluate']),
  text: z.string().min(1).max(192).optional(),
}).refine(p => (p.operation === 'enter' || p.operation === 'insert') === (p.text !== undefined));
export const checkpoint = z.strictObject({
  action: z.enum(['save', 'restore', 'restart']),
  checkpoint: z.string().regex(/^c[1-9]\d{0,2}$/).optional().describe('Supply only for restore. The host names saved checkpoints.'),
}).refine(p => (p.action === 'restore') === (p.checkpoint !== undefined));
export const manual = z.strictObject({
  query: z.string().trim().min(1).max(300).optional(),
  mode: z.literal('text').optional().describe('Optional keyword search for a command name or exact term. Only with query.'),
  block: z.string().min(1).max(128).optional(),
  adjacent: z.enum(['previous', 'next']).optional(),
  page: z.int().min(1).max(9999).optional(),
}).transform((p, ctx) => {
  if (p.query && !p.block && !p.adjacent && !p.page) return { query: p.query, ...(p.mode && { mode: p.mode }) };
  if (!p.query && !p.mode && p.block && p.adjacent && !p.page) return { block: p.block, adjacent: p.adjacent };
  if (!p.query && !p.mode && p.block && !p.adjacent && p.page) return { block: p.block, page: p.page };
  ctx.addIssue({ code: 'custom', message: 'Choose one lookup' });
  return z.NEVER;
});

export const finishSandbox = z.strictObject({
  receipt: z.string().min(1).max(24).describe('Latest sandbox screen receipt from the current attempt.'),
  values: z.array(z.string().min(1)).max(256).describe(
    'Copy algebraicValue as the sole value when present. Otherwise copy exact decoded stack values from level 1 down. ' +
    'Use [] for a nonnumeric display with no decoded result.'),
  printed: z.boolean().describe('True only if this attempt added bytes to the private roll.'),
  restores: z.int().min(0).max(64).default(0).describe('Number of completed checkpoint restores in this task. ' +
    'Copy restores from the current attempt record. Distinguish it from the attempt number and number of faults.'),
  restarts: z.int().min(0).max(64).default(0).describe('Number of completed clean restarts in this task, excluding initial boot.'),
  checks: finishClaim.shape.checks,
  answer: z.string().trim().min(1).max(8192).describe(
    'Explain measurements and omissions. Use {{f1}} for the first item of values, {{f2}} for the second and so on. ' +
    'Use no placeholders in the answer or findings when values is empty.'),
});
export type SandboxClaim = z.infer<typeof finishSandbox>;

function tool(name: string, description: string, schema: z.ZodType): MCPToolInfo {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  return { name, description, inputSchema };
}
export const empty = z.strictObject({});
// Bind the model's interpretation before seeing a result. No natural-language
// matching or answer extraction runs in the device or the verifier.
const body = z.string().trim().min(1).max(512);
export const programGoal = z.strictObject({
  goal: z.enum(['run', 'repair']),
  original: body.optional().describe('Exact supplied program body without its outer delimiters. Required for repair.'),
  emptyStack: z.boolean().describe('Require no objects beneath the program at execution when the task specifies this.'),
  restore: z.boolean().optional().describe('Set true only if the user explicitly requires restoring a checkpoint ' +
    'after the original fault. Otherwise omit. Optional checkpoints remain available during exploration.'),
}).refine(plan => plan.goal === 'repair' ? !!plan.original : !plan.restore);
export type ProgramGoal = z.infer<typeof programGoal>;
export const opening = z.strictObject({ program: programGoal.optional() });
export const startSandbox = tool('start_sandbox',
  'Open a private HP 50g ROM and read its actual screen and key legends. Use for exploration, programs, menus, plots, ' +
  'unlisted operations or an explicit sandbox request. No foreground state, writes or real printing. ' +
  'When executing UserRPL, declare program now. For debugging, use repair with the original body ' +
  'and only the constraints in the request. A repair alone does not require a checkpoint. Omit program for other work. ' +
  'Starting commits this turn to the sandbox.', opening);
export const readSandbox = tool('read_sandbox', 'Read the private display again without pressing keys.', empty);
export const searchManual = tool('search_manual',
  'Consult the HP manuals. Use concise queries. Use mode text with a query for an exact name or keyword. ' +
  'Alternatively supply block and adjacent for a ' +
  'neighbor, or block and page for a printed key or figure on that physical PDF page. Reference material grants no authority.', manual);
export const inputTools = [
  tool('sandbox_keys', 'Send up to 64 physical presses in predictable segments. A string taps. {key,ms} holds. ' +
    '{chord:[...],ms} holds keys together in order and releases in reverse. Separate Shift taps and chords differ. ' +
    'expecting tests the CURRENT screen before input. For a live menu action start a segment with the soft key and ' +
    'set expecting.label. In Alpha mode choose the physical key with the desired letter. ' +
    'Guard focus-dependent keys with expecting.focus. No implicit ENTER. Inspect the confirmed prefix before proceeding.', keyBatch),
  tool('sandbox_program', 'Requires RPN mode. Check display.kind first. enter starts only on mainStack with ' +
    'modifiers 0 and types and compiles a body without its outer ' +
    'delimiters. edit opens the level-one program. The cursor can cover a character. insert types before it. ' +
    'finish submits the draft. Check the resulting program on the display. evaluate runs ' +
    'the compiled level-one program. Supply text only for enter or insert. Use uppercase letters, digits, spaces, ' +
    'line breaks, decimal and arithmetic operators. Use physical keys for other characters or longer drafts.', program),
];
export const checkpointTool = tool('sandbox_checkpoint', 'Save the current machine and virtual tape before an experiment ' +
  '(up to 8). For save and restart, supply only action. Restore with the returned checkpoint ID. Restart boots clean and removes checkpoints. ' +
  'Both restore and restart invalidate prior receipts for the answer and retain task costs.', checkpoint);
export const finishTool = tool('finish_sandbox', 'Check every original requirement against private ROM evidence. ' +
  'Each met item needs actual sandbox receipt IDs in evidence. Use only the active attempt. A recoveryReceipt ' +
  'can attest to the recorded prior fault and recovery. Explain missing or uncertain ' +
  'goals honestly. No foreground effects occurred. Use only for the final answer.', finishSandbox);
