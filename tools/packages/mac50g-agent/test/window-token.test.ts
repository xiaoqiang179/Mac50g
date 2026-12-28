import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startWebServer } from '../src/web.js';

const entry = fileURLToPath(new URL('../src/index.js', import.meta.url));
const launch = [entry, '--web', '--port', '0'];
const token = randomUUID();
const documentID = randomUUID();
const client = { 'X-Mac50g-Client': 'assistant' };
const headers = { ...client, 'X-Mac50g-Window': token };

test('reject invalid native launch identities without disclosing either value or listening', () => {
  for (const env of [
    { MAC50G_PARENT_PIPE: '1', MAC50G_DOCUMENT_ID: documentID },
    { MAC50G_PARENT_PIPE: '1', MAC50G_DOCUMENT_ID: '../' + documentID, MAC50G_WINDOW_TOKEN: token },
    { MAC50G_PARENT_PIPE: '1', MAC50G_WINDOW_TOKEN: token + '-invalid' },
    { MAC50G_DOCUMENT_ID: documentID, MAC50G_WINDOW_TOKEN: token },
  ]) {
    const result = spawnSync(process.execPath, launch, { env, encoding: 'utf8', input: '', timeout: 10_000 });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Invalid native assistant launch configuration/);
    assert.ok(!result.stderr.includes(token) && !result.stderr.includes(documentID));
  }
});

test('bind native APIs to one window without putting document or credential data in the public handshake', async t => {
  const home = await mkdtemp(join(tmpdir(), 'mac50g-window-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const child = spawn(process.execPath, launch, {
    env: { HOME: home, MAC50G_PARENT_PIPE: '1', MAC50G_WINDOW_TOKEN: token, MAC50G_DOCUMENT_ID: documentID,
      MAC50G_AGENT_LOG_DIR: join(home, 'logs'), MAC50G_ORIGINAL_DB: join(home, 'missing.sqlite') },
    timeout: 12_000, killSignal: 'SIGKILL',
  });
  const closed = once(child, 'close');
  try {
    const { value } = await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next();
    assert.match(value, /^MAC50G_AGENT_URL=http:\/\/127\.0\.0\.1:[1-9]\d*$/);
    const origin = value.split('=')[1];
    assert.equal((await fetch(origin + '/api/health')).status, 200);
    const invalid: Record<string, string>[] = [
      {}, client, { 'X-Mac50g-Window': token }, { ...client, 'X-Mac50g-Window': randomUUID() },
      { ...headers, origin: 'http://localhost:1234' }, { ...headers, origin: 'null' },
    ];
    for (const path of ['conversation', 'run', 'cancel', 'confirm', 'models', 'models/probe', 'handoff']) {
      const method = path === 'conversation' ? 'GET' : 'POST';
      for (const attempt of invalid) {
        const response = await fetch(origin + '/api/' + path, { method, headers: attempt });
        assert.equal(response.status, 403, path);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), { error: 'Forbidden' });
      }
    }
    const accepted = await fetch(origin + '/api/cancel', { method: 'POST', headers: { ...headers, origin } });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await accepted.json(), { ok: false });
    const body = JSON.stringify({ windowToken: token, documentID });
    assert.equal((await fetch(origin + '/api/cancel', { method: 'POST', body, headers: client })).status, 403);
  } finally {
    child.stdin.end();
    assert.equal((await closed)[0], 0);
  }
});

test('keep native authentication active without a saved document and leave standalone pages usable', async () => {
  for (const windowToken of [token, undefined]) {
    const server = await startWebServer({ port: 0, socketPath: 'unused', serverEntry: 'unused', webDist: 'unused',
      maxIterations: 1, windowToken });
    try {
      const url = server.url + '/api/cancel';
      assert.equal((await fetch(url, { method: 'POST' })).status, windowToken ? 403 : 200);
      assert.equal((await fetch(url, { method: 'POST', headers })).status, 200);
    } finally { await server.close(); }
  }
});
