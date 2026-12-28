import { randomUUID } from 'node:crypto';
import { throwIfAborted } from './abort.js';
import type { SandboxConnection } from './sandbox/client.js';

// A task spans model calls, approvals and multiple short input leases. Only
// the inherited native channel can register it, never the HTTP client or model.
export class ControlTask {
  readonly id = randomUUID();
  constructor(private readonly channel: SandboxConnection) {}

  async begin(signal: AbortSignal) {
    throwIfAborted(signal);
    // Always collect the receipt. An abort racing a successful registration
    // must still retire this ID before the next run starts.
    await this.send('beginControl');
    throwIfAborted(signal);
  }

  async end() {
    await this.send('endControl');
  }

  private async send(action: 'beginControl' | 'endControl') {
    const reply = await this.channel.call({ action, controlTaskID: this.id }, AbortSignal.timeout(5_000));
    if (!reply || typeof reply !== 'object' || !('ok' in reply) || reply.ok !== true) {
      throw Error('The calculator did not acknowledge the task transition.');
    }
  }
}
