import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskBudget } from '../src/interaction/budget.js';

test('Human review time is excluded, requests share prior spend and can renew without replay', async () => {
  let now = 0;
  const events: string[] = [];
  const budget = new TaskBudget({ maxCalls: 1, maxTokens: 20, timeoutMs: 100 }, async prompt => {
    now += 5_000;
    events.push(prompt.kind === 'budget' ? prompt.reason : 'review');
    return true;
  }, new AbortController().signal, () => now);
  await budget.check(true);
  await budget.ask({ kind: 'task', intent: 'test', scope: 'stack', highImpact: false });
  budget.charge({ inputTokens: 8, outputTokens: 12 }, 40);
  await budget.check();
  await budget.check(true);
  now += 101;
  await budget.check();
  assert.deepEqual(budget.snapshot(), { calls: 2, tokens: 20, elapsedMs: 101 });
  assert.deepEqual(events, ['review', 'tokens', 'calls', 'time']);
});

test('Missing usage and declining a budget extension prevent a further request', async () => {
  const budget = new TaskBudget({ maxTokens: 10 }, async () => false, new AbortController().signal);
  budget.charge(undefined, 10);
  await assert.rejects(budget.check(true), { reason: 'cancelled' });
  assert.equal(budget.snapshot().calls, 0);
});
