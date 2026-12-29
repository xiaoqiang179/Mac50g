import { HP50G_KEYS } from '@mac50g/shared';
import { z } from 'zod';
import type { MCPToolInfo } from '../providers/provider.js';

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
// Share the gesture wire format. The private ROM has a fixed keyboard
// schema. Foreground contacts are resolved against the current host.
export function physicalSegment<T extends z.ZodType<string>>(key: T) {
  const duration = z.int().min(50).max(1500);
  const gesture = z.union([
    key, z.strictObject({ key, ms: duration }),
    z.strictObject({ chord: z.array(key).min(2).max(3), ms: duration.optional() }),
  ]);
  return z.strictObject({
    gestures: z.array(gesture).min(1).max(64),
    expecting: expecting.optional().describe('Check a live label, focus or mode before this segment.'),
  }).transform(({ gestures, expecting }) => ({
    gestures: gestures.map(g => typeof g === 'string' ? { key: g } : g),
    ...(expecting && { expecting }),
  }));
}
export const keyBatch = z.strictObject({
  segments: z.array(physicalSegment(z.enum(HP50G_KEYS))).min(1).max(8),
});
export const program = z.strictObject({
  operation: z.enum(['enter', 'insert', 'edit', 'finish', 'evaluate']),
  text: z.string().min(1).max(192).optional(),
}).refine(p => (p.operation === 'enter' || p.operation === 'insert') === (p.text !== undefined));
export const checkpoint = z.strictObject({
  action: z.enum(['save', 'restore', 'restart']),
  checkpoint: z.string().regex(/^c[1-9]\d{0,2}$/).optional().describe('Supply only for restore. The host names saved checkpoints.'),
}).refine(p => (p.action === 'restore') === (p.checkpoint !== undefined));
function tool(name: string, description: string, schema: z.ZodType): MCPToolInfo {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: 'input' });
  return { name, description, inputSchema };
}
export const empty = z.strictObject({});
export const startSandbox = tool('start_sandbox',
  'Open a private HP 50g ROM and read its actual screen and key legends. Use for exploration, programs, menus, plots, ' +
  'unlisted operations or an explicit sandbox request. No foreground state, writes or real printing. ' +
  'Starting commits this turn to the sandbox.', empty);
export const readSandbox = tool('read_sandbox', 'Read the private display again without pressing keys.', empty);
export const history = z.strictObject({ from: z.int().min(1).max(64).optional() });
export const readHistory = tool('read_history',
  'Inspect up to six earlier private actions, errors and measurements in this turn. ' +
  'Use from for a one-based index or the returned next page. Historical actions have no current effect.', history);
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

// Report the schema path without echoing unknown keys, values or native handles.
export function argumentHint(name: string, args: unknown) {
  const schema = name === 'sandbox_keys' ? keyBatch : name === 'sandbox_program' ? program
    : name === 'sandbox_checkpoint' ? checkpoint : empty;
  const issue = schema.safeParse(args).error?.issues[0];
  const field = issue?.path.join('.') || 'arguments';
  const tool = [startSandbox, readSandbox, checkpointTool, ...inputTools].find(t => t.name === name);
  return 'Check ' + field + ' against the tool schema. ' + (tool?.description ?? '');
}
