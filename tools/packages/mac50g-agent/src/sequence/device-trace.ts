import type { MCPToolHandle } from '../mcp-client.js';
import { errorTextFor } from './diagnostic.js';
import type { SequenceAuthorization } from './execute.js';
import { paperDelta } from './paper.js';
import type { PreparedSequence } from './preflight.js';
import type { SequenceObservation } from './readback.js';
import { describeReceipt, type PressReceipt } from './receipt.js';
import type { SequenceReply } from './result.js';
import { observedScene, type SequenceTrace } from './trace.js';

// Omit raw arguments and replies. Lock receipts contain credentials. Snapshots
// include raw objects and the full tape history.
function summary(value: unknown) {
  const fields: Record<string, number | boolean> = {};
  if (!value || typeof value !== 'object') return fields;
  for (const key of ['ok', 'locked', 'inputStopped', 'available', 'depth', 'cpuIdle', 'romLoaded',
    'shutdown', 'inputLocked', 'keyboardPending', 'stackDepth', 'stackDepthValid', 'cancelled']) {
    const field = Object.getOwnPropertyDescriptor(value, key)?.value;
    if (typeof field === 'boolean' || typeof field === 'number') fields[key] = field;
  }
  return fields;
}

export function observeMCP(client: MCPToolHandle, trace?: SequenceTrace, device?: DeviceTrace): MCPToolHandle {
  if (!trace) return client;
  return {
    preview: client.preview?.bind(client),
    listTools: signal => client.listTools(signal),
    close: () => client.close(),
    callTool(name, args, signal) {
      const step = device?.step;
      const started = performance.now();
      const finish = (status: string, fields?: object) => trace.write('mcp_call', name, status, {
        step, durationMs: Math.round(performance.now() - started), ...fields,
      });
      const failed = () => finish('error', { error: { code: signal?.aborted ? 'aborted' : 'mcp_call_failed' } });
      try {
        // Observe the original promise to preserve microtask ordering when
        // cancellation races the last key receipt.
        const pending = client.callTool(name, args, signal);
        void pending.then(value => {
          const response = summary(value);
          finish(response.ok === false ? 'rejected' : 'ok', { response });
        }, failed).catch(() => {});
        return pending;
      } catch (error) {
        failed();
        throw error;
      }
    },
  };
}

// Bind tracing to this execution only. Keep it out of grants and
// checkpoints. A new proposal needs a new call ID.
export function observeExecution(sequence: SequenceAuthorization, events?: SequenceTrace): SequenceAuthorization {
  if (!events) return sequence;
  return {
    execute(input, runtime) {
      const trace = new DeviceTrace(events);
      return sequence.execute(input, { ...runtime, trace, mcp: observeMCP(runtime.mcp, events, trace) });
    },
  };
}

export class DeviceTrace {
  step?: number;
  previous?: SequenceObservation;
  constructor(readonly events: SequenceTrace) {}

  begin({ step, op, keys }: PreparedSequence['steps'][number]) {
    this.step = step;
    const start = performance.now();
    const before = this.previous;
    let accepted: string[] | null = null;
    let queuedAt: number | undefined;
    this.events.write('device_step', 'send', 'started', { step, op, keys });
    return {
      receipt: (receipt: PressReceipt) => {
        queuedAt = performance.now();
        const { status, ...fields } = describeReceipt(receipt);
        accepted = fields.accepted;
        this.events.write('device_step', 'receipt', status, {
          step, ...fields,
          durationMs: Math.round(queuedAt - start),
        });
      },
      verify: (reply: SequenceReply | undefined, after: SequenceObservation | undefined) => {
        this.step = undefined;
        this.previous = after;
        const result = reply?.result;
        // A budget stop before the next step must leave the current successful step intact.
        const failed = result && result.status !== 'completed' && result.executed < step ? result : undefined;
        const end = performance.now();
        const from = before?.device?.inputRevision;
        const to = after?.device?.inputRevision;
        this.events.write('device_step', 'verify', failed?.status ?? 'ok', {
          step, op, keys, accepted, inputSent: failed ? failed.error.inputSent : true, error: failed?.error,
          errorText: failed && errorTextFor(reply?.diagnostic),
          before: observedScene(before), after: observedScene(after),
          printer: paperDelta(before?.paper ?? null, after?.paper ?? null),
          inputCountDelta: from !== undefined && to !== undefined ? to - from : null,
          durationMs: Math.round(end - start), readbackMs: queuedAt === undefined ? null : Math.round(end - queuedAt),
        });
      },
    };
  }
}
