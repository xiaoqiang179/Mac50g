import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { ConversationLog } from './conversation-log.js';
import { boundTranscript, type HistoryDecision } from './history.js';

// Fingerprint the built agent at startup so rebuilding dist cannot relabel a running service.
function agentBuild() {
  try {
    const hash = createHash('sha256');
    for (const dir of ['./', 'interaction/', 'sandbox/', 'sequence/', 'providers/']) {
      const folder = new URL(dir, import.meta.url);
      const files = readdirSync(folder, { withFileTypes: true })
        .filter(f => f.isFile() && f.name.endsWith('.js')).map(f => f.name).sort();
      for (const file of files) hash.update(dir + file).update(readFileSync(new URL(file, folder)));
    }
    return hash.digest('hex').slice(0, 12);
  } catch { return undefined; }
}

export const agentBuildID = agentBuild();

function clientSelection(selection: unknown) {
  if (!Array.isArray(selection)) return;
  return selection.slice(-64).flatMap(item => {
    const { role, status, index, chars } = item ?? {};
    if (!['user', 'assistant'].includes(role) || !['kept', 'empty', 'stopped', 'error'].includes(status) ||
        !Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(chars) || chars < 0) return [];
    return [{ role, status, index, chars }];
  });
}

export function sessionHistory(log: ConversationLog | undefined, input: unknown, selection: unknown) {
  if (!log?.trace) return boundTranscript(input);
  const decisions: HistoryDecision[] = [];
  const history = boundTranscript(input, {}, decisions);
  // The page indexes messages before filtering. The server indexes received history. Never merge these
  // lists by position alone.
  log.write('session_context', {
    client: clientSelection(selection), received: Array.isArray(input) ? input.length : 0,
    decisions: decisions.slice(-64), kept: history.map(({ role, content }) => ({ role, content })),
  });
  return history;
}
