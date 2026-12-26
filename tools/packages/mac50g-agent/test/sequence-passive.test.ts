import assert from 'node:assert/strict';
import test from 'node:test';
import { readSequenceSnapshot } from '../src/sequence/readback.js';
import { idle } from './sequence-sample.js';
import { fixture } from './sequence-host.js';

test('Passive double reads take no lock, grant no writes, and stop if another client locks the device', async () => {
  const f = await fixture();
  for (const takeover of [false, true]) {
    const calls: string[] = [];
    const observation = await readSequenceSnapshot({
      async callTool(name) {
        calls.push(name);
        if (name === 'get_status') return { ...idle(1), inputLocked: takeover && calls.length > 1 };
        if (name === 'read_stack_snapshot') return f.frames[0];
        throw Error(name);
      },
    }, { passive: true, intervalMs: 1 });
    assert.deepEqual(calls, Array(takeover ? 1 : 2).fill(['get_status', 'read_stack_snapshot', 'get_status']).flat());
    assert.equal(observation.device, undefined);
    assert.equal(observation.stack?.levels[0].value, takeover ? undefined : '7');
    assert.equal(observation.issue, takeover ? 'device_busy' : undefined);
  }
});
