import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { historyTool, TaskHistory, workingContext } from '../src/interaction/history.js';
import type { ConversationMessage } from '../src/providers/provider.js';

async function temporary(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'mac50g-task-history-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function observation(value: string, revision: number, role = 'foreground') {
  return { type: 'observation', role, inputRevision: revision, status: 'completed',
    stack: { depth: 1, levels: [{ type: 'matrix', level: 1, value, rawBase64: 'RAW_SECRET' }] },
    display: { text: '1: matrix', softkeys: ['YES', '', '', '', '', 'NO'], png: 'PNG_SECRET' },
    paper: { available: true, bytes: 0, text: '', paperID: 'ROLL_SECRET' },
    replay: 'REPLAY_SECRET', lockToken: 'LOCK_SECRET', permit: { approval: 'PERMIT_SECRET' }, apiKey: 'KEY_SECRET' };
}

test('A document keeps one private dialogue with exact object versions and no protocol state', async t => {
  const folder = await temporary(t);
  const id = randomUUID();
  const local = new TaskHistory(id, folder);
  await local.load();
  const first = '[[1.23000000000 2][3 12345678901234567890123]]';
  const next = '[[7 2][12 12345678901234567890123]]';
  local.record(observation(first, 77));
  local.record({ type: 'input', role: 'foreground', keys: ['one', 'enter'], signature: 'SIGNATURE_SECRET' });
  local.record({ type: 'thinking', role: 'sandbox', status: 'THINKING_SECRET' });
  const current = local.lookup({ level: 1 }) as any;
  assert.equal(current.entries[0].object.value, first);
  current.entries[0].object.value = 'modified by reader';
  await local.commit('生成原矩阵', '原件已保存。', 'openai', 'https://user:PASS_SECRET@example.org/v1?key=URL_SECRET#anchor');
  local.record(observation(next, 82));
  local.record(observation('[[9]]', 83, 'sandbox'));
  await local.commit('修改之后呢？', '下面区分两个版本。', 'openai', 'https://example.org/v1');
  const path = join(folder, id + '.json');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual(await readdir(folder), [id + '.json']);
  const saved = await readFile(path, 'utf8');
  assert.doesNotMatch(saved, /SECRET|lockToken|permit|reasoning|replay|apiKey|rawBase64/);
  assert.ok(!saved.includes(id));
  const again = new TaskHistory(id, folder);
  await again.load();
  assert.deepEqual(again.view(), local.view());
  assert.equal(again.view().history.length, 4);
  const objects = again.lookup({ level: 1, role: 'foreground' }) as any;
  assert.deepEqual(objects.entries.map((row: any) => [row.turn, row.inputRevision, row.object.value]),
    [[2, 82, next], [1, 77, first]]);
  const old = again.lookup({ turn: 1, observation: 1 }) as any;
  assert.equal(old.entries[0].stack.levels[0].value, first);
  assert.deepEqual(old.entries[0].display.softkeys, ['YES', '', '', '', '', 'NO']);
  assert.equal((again.lookup({ level: 2 }) as any).total, 0);
  assert.equal((again.lookup({ level: 1, role: 'sandbox' }) as any).entries[0].object.value, '[[9]]');
  assert.equal(historyTool.name, 'read_task_history');
  assert.doesNotMatch(JSON.stringify(again.lookup({})), /example.org|conversationId|documentID/);
  assert.ok(!again.context('原来的矩阵？', true).includes(id));
  const other = new TaskHistory(randomUUID(), folder);
  await other.load();
  assert.deepEqual(other.view().history, []);
  assert.notEqual(other.view().conversationId, local.view().conversationId);
});

test('Declining history sharing also protects the next request after a reload', async t => {
  const folder = await temporary(t), id = randomUUID();
  const history = new TaskHistory(id, folder);
  history.record(observation('[[101]]', 1));
  await history.commit('private question', 'private answer', 'openai', 'https://user:SECRET@host.invalid/v1?key=KEY_SECRET');
  assert.equal(history.view().baseURL, 'https://host.invalid/v1');
  assert.equal(history.context('current question', false), 'current question');
  assert.equal((history.lookup({ level: 1 }) as any).entries.length, 0);
  history.record(observation('[[202]]', 2));
  await history.commit('current question', 'current answer', 'deepseek', '', false);
  const resumed = new TaskHistory(id, folder);
  await resumed.load();
  assert.equal(resumed.view().history.length, 4);
  assert.match(resumed.context('follow up', true), /current answer/);
  assert.doesNotMatch(resumed.context('follow up', true), /private|101/);
  assert.doesNotMatch(JSON.stringify(resumed.lookup({ turn: 1, observation: 1 })), /private|101/);
  assert.equal((resumed.lookup({ level: 1 }) as any).entries[0].object.value, '[[202]]');
});

test('Long corrections and old records remain addressable outside a small working window', async t => {
  const folder = await temporary(t);
  const history = new TaskHistory(undefined, folder);
  for (let i = 1; i <= 10; i++) await history.commit('turn ' + i, 'saved ' + i, 'provider', '');
  const correction = 'Start\n' + 'x'.repeat(12_000) + '\nCorrection: parameter M is now 17.';
  history.record({ type: 'failure', role: 'sandbox', error: 'instruction budget', keys: ['soft1'] });
  await history.commit('Change the matrix', correction, 'provider', '');
  const large = history.context('Explain M', true, 30_000);
  assert.ok(large.includes(JSON.stringify(correction)));
  assert.match(large, /saved 1/);
  const small = history.context('Explain M', true, 1_200);
  assert.match(small, /Correction: parameter M is now 17/);
  assert.match(small, /instruction budget/);
  assert.ok(small.endsWith('Explain M'));
  assert.ok(small.length < large.length);
  assert.equal((history.lookup({ turn: 11 }) as any).answer, correction);
  assert.equal((history.lookup({ query: 'saved 2' }) as any).entries[0].turn, 2);
  assert.equal((history.lookup({ limit: 2 }) as any).next, 3);
  assert.equal((history.lookup({ from: 3, limit: 2 }) as any).entries[0].turn, 9);
  assert.equal((history.lookup({ turn: 11, documentID: randomUUID() }) as any).error, 'invalid_history_query');
  assert.deepEqual(await readdir(folder), []);
});

test('Never follow forged filenames or symlinks, overwrite corrupt history, or replace another writer’s turn', async t => {
  const folder = await temporary(t);
  for (const bad of ['../../file', '', '/tmp/fake', 'document.txt']) {
    assert.throws(() => new TaskHistory(bad, folder));
  }
  const name = randomUUID(), path = join(folder, name + '.json');
  await writeFile(path, 'corrupt', { mode: 0o600 });
  await assert.rejects(new TaskHistory(name, folder).commit('new', 'answer', 'provider', ''));
  assert.equal(await readFile(path, 'utf8'), 'corrupt');
  const target = randomUUID(), targetPath = join(folder, target + '.json');
  await symlink(path, targetPath);
  await assert.rejects(new TaskHistory(target, folder).load());
  const id = randomUUID();
  const original = new TaskHistory(id, folder);
  const stale = new TaskHistory(id, folder);
  await Promise.all([original.load(), stale.load()]);
  await original.commit('first', 'answer', 'provider', '');
  await assert.rejects(stale.commit('other', 'answer', 'provider', ''));
  assert.match(await readFile(join(folder, id + '.json'), 'utf8'), /first/);
});

test('Working context keeps the current goal and latest readbacks and never splits replay pairs', () => {
  const messages: ConversationMessage[] = [{ role: 'user', content: 'Preserve the starting matrix.' }];
  for (let i = 0; i < 14; i++) {
    const id = 'call' + i;
    const result = i === 0 ? { role: 'foreground', display: { text: 'L1' } } :
      i === 1 ? { role: 'sandbox', stack: { depth: 1 } } :
      i === 2 ? { role: 'sandbox', stop: 'instructions' } : { excerpt: 'f'.repeat(1600) };
    messages.push({ role: 'assistant', content: '', replay: { reasoningContent: 'signed-' + i },
      toolCalls: [{ id, name: 'observe', arguments: {} }] },
      { role: 'tool_result', toolCallId: id, name: 'observe', content: JSON.stringify(result) });
  }
  const compact = workingContext(messages, 2500);
  assert.equal(compact[0], messages[0]);
  assert.ok(compact.length < messages.length);
  assert.deepEqual(compact.slice(1, 7), messages.slice(1, 7));
  assert.deepEqual(compact.slice(-2), messages.slice(-2));
  for (let i = 1; i < compact.length; i += 2) {
    const assistant = compact[i], result = compact[i + 1];
    assert.ok(assistant.role === 'assistant' && result.role === 'tool_result');
    assert.equal(assistant.toolCalls[0].id, result.toolCallId);
    assert.ok(assistant.replay?.reasoningContent);
  }
  assert.deepEqual(workingContext(messages, 120_000), messages);
});

test('Concurrent commits to the same document cannot silently overwrite a turn', async t => {
  const folder = await temporary(t), id = randomUUID();
  const a = new TaskHistory(id, folder), b = new TaskHistory(id, folder);
  await Promise.all([a.load(), b.load()]);
  const results = await Promise.allSettled([a.commit('A', '1', 'provider', ''), b.commit('B', '2', 'provider', '')]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  const reload = new TaskHistory(id, folder);
  await reload.load();
  assert.equal(reload.view().history.length, 2);
});

test('Partial tool groups do not enter a subsequent model request', () => {
  const user = { role: 'user', content: 'check the current stack' } as const;
  const assistant: ConversationMessage = { role: 'assistant', content: '', toolCalls: [
    { id: 'a', name: 'read', arguments: {} }, { id: 'b', name: 'read', arguments: {} },
  ] };
  const a: ConversationMessage = { role: 'tool_result', toolCallId: 'a', name: 'read', content: '42' };
  const b: ConversationMessage = { ...a, toolCallId: 'b' };
  assert.deepEqual(workingContext([user, a]), [user]);
  assert.deepEqual(workingContext([user, assistant, a]), [user]);
  assert.deepEqual(workingContext([user, assistant, a, a]), [user]);
  assert.deepEqual(workingContext([user, assistant, a, b]), [user, assistant, a, b]);
});
