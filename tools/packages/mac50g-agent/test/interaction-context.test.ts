import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskHistory, workingContext } from '../src/interaction/history.js';
import type { ContentPart, ConversationMessage } from '../src/providers/provider.js';

type Output = Extract<ConversationMessage, { role: 'tool_result' }>;
type Request = Extract<ConversationMessage, { role: 'assistant' }>;

const image = (data: string): ContentPart => ({ type: 'image', data, mediaType: 'image/png' });
const text = (value: unknown): ContentPart => ({ type: 'text', text: JSON.stringify(value) });
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function pair(id: string, content: Output['content'], name = 'observe'): [Request, Output] {
  return [
    { role: 'assistant', content: '', toolCalls: [{ id, name, arguments: {} }],
      replay: { reasoningContent: 'signed-' + id } },
    { role: 'tool_result', toolCallId: id, name, content },
  ];
}

function parsed(input: ConversationMessage) {
  assert.equal(input.role, 'tool_result');
  const raw = typeof input.content === 'string' ? input.content : input.content.find(part => part.type === 'text')?.text;
  assert.ok(raw);
  return JSON.parse(raw);
}

function frame(inputRevision: number, value: string) {
  return {
    role: 'foreground', inputRevision,
    stack: { depth: 1, levels: [{ level: 1, type: 'matrix', value }] },
    display: { text: 'Display ' + inputRevision, softkeys: ['A', '', 'B', '', 'C', ''] },
  };
}

test('A long tool session sends each fresh result once and keeps full provider exchanges intact', t => {
  const history = new TaskHistory();
  const messages: ConversationMessage[] = [{ role: 'user', content: 'Use the original numbers. Preserve all input.' }];
  const legends = Array.from({ length: 51 }, (_, i) => ({
    key: 'physical' + i, normal: 'caption' + i, leftShift: 'L' + i, rightShift: 'R' + i, alpha: String(i),
  }));
  const keyboard = { keys: legends.map(item => item.key), legends };
  let original = 0, sent = 0;
  for (let i = 0; i <= 32; i++) {
    if (i > 0) {
      const id = String(i);
      if (i % 7 === 0) {
        messages.push(...pair(id, [text({ references: [{ id: 'M' + id }], issues: [] }),
          text('Manual passage ' + id + ' ' + 'm'.repeat(4000)), image('manual-picture-' + i)], 'consult'));
      } else {
        const reading = frame(i, '[[' + id + ' ' + '1 '.repeat(250) + ']]');
        history.record({ ...reading, type: 'input', inputSent: true });
        const result = { ...reading, inputSent: true, keyboard, receipts: [{ ...reading, step: 1 }] };
        messages.push(...pair(id, [text(result), image('lcd-' + id)], 'inspect'));
      }
    }
    const input = JSON.stringify(messages);
    const compact = workingContext(messages, 128_000, { vision: true, history });
    original += Buffer.byteLength(input);
    sent += bytes(compact);
    assert.equal(JSON.stringify(messages), input);
    assert.equal(compact[0], messages[0]);
    assert.equal(compact.at(-1), messages.at(-1));
    for (let n = 1; n < compact.length; n += 2) {
      const request = compact[n], result = compact[n + 1];
      assert.ok(request.role === 'assistant' && result.role === 'tool_result');
      assert.equal(request.toolCalls[0].id, result.toolCallId);
      assert.equal(request.toolCalls[0].name, result.name);
      assert.ok(messages.includes(request));
    }
    const body = JSON.stringify(compact);
    assert.ok((body.match(/caption50/g) ?? []).length <= 1);
    assert.ok((body.match(/lcd-/g) ?? []).length <= 1);
    assert.equal(body.includes('Manual passage '), i > 0 && i % 7 === 0);
    assert.equal(body.includes('manual-picture-'), i > 0 && i % 7 === 0);
  }
  t.diagnostic('UTF-8 JSON message bytes across 33 decisions, full ' + original + ', projected ' + sent);
  assert.ok(sent < original / 3);
});

test('A tight remaining allowance retains both live devices, the latest accepted action and an unresolved write', () => {
  const messages: ConversationMessage[] = [
    { role: 'user', content: 'Check my results.' },
    ...pair('pending', JSON.stringify({ role: 'foreground', error: 'lost', inputSent: null, paper: { bytes: 3 } })),
    ...pair('private', JSON.stringify({ ...frame(1, 'private value'), role: 'sandbox' })),
    ...pair('action', JSON.stringify({ ...frame(2, 'old result'), inputSent: true, remaining: 2 })),
    ...pair('new', JSON.stringify(frame(3, 'new result'))),
    ...pair('minor', JSON.stringify({ error: 'bad proposal', inputSent: false })),
    ...pair('optional', 'optional material'.repeat(500)),
    ...pair('last', JSON.stringify({ status: 'shown' })),
  ];
  const roomy = workingContext(messages, 128_000);
  const compact = workingContext(messages, 128_000, { remainingTokens: 1500 });
  assert.ok(bytes(compact) < bytes(roomy));
  const results = compact.filter(m => m.role === 'tool_result');
  assert.deepEqual(results.map(r => r.toolCallId), ['pending', 'private', 'action', 'new', 'minor', 'last']);
  assert.equal(parsed(results[0]).inputSent, null);
  assert.equal(parsed(results[0]).paper.bytes, 3);
  assert.equal(parsed(results[2]).remaining, 2);
  assert.equal(parsed(results[2]).historical, true);
  assert.match(JSON.stringify(compact), /private value.*new result/);
  assert.doesNotMatch(JSON.stringify(compact), /old result|optional material/);
});

test('Large batches retain the final snapshot and expose exact history references only in the active sharing scope', async () => {
  const history = new TaskHistory();
  history.record({ type: 'input', ...frame(1, 'unshared') });
  await history.commit('private', 'previous', 'service-a', '');
  const user = history.context('Current goal', false);
  const snapshots = Array.from({ length: 10 }, (_, index) => ({
    step: index + 1, ...frame(index + 1, '[[' + index + ' ' + '1.2300000 '.repeat(200) + ']]'),
    paper: { available: true, bytes: index === 4 ? 3 : 0, text: index === 4 ? '1' : '' },
  }));
  for (const snapshot of snapshots) history.record({ ...snapshot, type: 'input', inputSent: true });
  const result = { ...snapshots.at(-1), receipts: snapshots, inputSent: true, remaining: 0 };
  const messages: ConversationMessage[] = [{ role: 'user', content: user }, ...pair('batch', JSON.stringify(result))];
  const compact = workingContext(messages, 4096, { history });
  const output = parsed(compact.at(-1)!);
  assert.equal(user, 'Current goal');
  assert.ok(bytes(compact) < bytes(messages) / 2);
  assert.deepEqual(output.stack, result.stack);
  assert.deepEqual(output.receipts.at(-1), snapshots.at(-1));
  assert.deepEqual(output.receipts[4].paper, snapshots[4].paper);
  const ref = output.receipts[4].historyRef;
  assert.deepEqual(ref, { turn: 1, observation: 5 });
  const lookup = () => history.lookup(ref) as { entries: { stack: unknown }[] };
  assert.deepEqual(lookup().entries[0].stack, snapshots[4].stack);
  await history.commit('Current goal', 'current', 'service-b', '', false);
  assert.deepEqual(lookup().entries[0].stack, snapshots[4].stack);
  assert.doesNotMatch(JSON.stringify(history.lookup({})), /unshared|private|previous/);
  assert.deepEqual(workingContext(messages, 4096), messages, 'Do not discard an object that cannot be retrieved');
});

test('Unconfirmed objects never become historical operands and image consent also applies to archived exchanges', () => {
  const history = new TaskHistory();
  const previous = { ...frame(3, 'never-expose'), stack: null, deviceStack: {
    visibility: 'unconfirmed', ...frame(3, 'provisional only').stack,
  }, inputSent: true };
  history.record({ type: 'input', ...previous });
  const input: ConversationMessage[] = [
    { role: 'user', content: [text('goal'), image('USER_IMAGE')] },
    ...pair('prior', [text(previous), image('PRIOR_IMAGE')]),
    ...pair('latest', [text(frame(4, 'actual')), image('LATEST_IMAGE')]),
  ];
  const projected = workingContext(input, 4096, { history, vision: false });
  assert.equal(history.reference(previous), undefined);
  assert.doesNotMatch(JSON.stringify(projected), /IMAGE|provisional only|never-expose/);
  assert.match(JSON.stringify(projected), /goal.*actual/);
  assert.match(JSON.stringify(input), /USER_IMAGE.*PRIOR_IMAGE.*LATEST_IMAGE/);
});

test('Reject duplicate IDs, mismatched names and partial results before selecting the latest observation', () => {
  const [request, result] = pair('id', JSON.stringify(frame(1, 'kept')));
  const [bad, incomplete] = pair('repeat', JSON.stringify(frame(2, 'missing')));
  bad.toolCalls.push(...bad.toolCalls);
  const messages = [request, result, bad, incomplete, { ...request }, { ...result, name: 'other' }];
  assert.deepEqual(workingContext(messages, 1), [request, result]);
});
