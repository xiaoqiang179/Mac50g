import assert from 'node:assert/strict';
import test from 'node:test';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { readBack } from '../src/verify.js';

function host(callTool: MCPToolHandle['callTool']): MCPToolHandle {
  return { callTool, listTools: async () => [], close: async () => {} };
}

test('Report only waiting during calculation or plotting and skip temporary stacks', async () => {
  for (const keyboardPending of [true, false]) {
    const calls: string[] = [];
    const mcp = host(async name => {
      calls.push(name);
      return { keyboardPending, cpuIdle: keyboardPending };
    });
    assert.deepEqual(await readBack(mcp, 0, undefined, { timeoutMs: 0 }), { pending: true });
    assert.deepEqual(calls, ['get_status']);
  }
});

test('Discard stale frames and moving focus after queue drain and preserve the observation source', async () => {
  let reads = 0;
  const mcp = host(async name => {
    if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, heldKeys: [] };
    if (name === 'read_display_text') return { available: true, text: 'RAD DEC R=',
      elements: [{ text: 'PV', selected: true, x: 4, y: Math.min(2, reads) }] };
    return { available: true, text: ++reads === 1 ? '123' : '42' };
  });
  const evidence = await readBack(mcp, 0);
  assert.equal(reads, 4);
  assert.equal(evidence.stack?.text, '42');
  assert.equal(evidence.environment?.modeSource, 'inferred');
  assert.equal(evidence.environment?.lcd?.focus?.y, 2);
});

test('Withhold the top level when state is uncertain or the display is heavily obscured', async () => {
  for (const broken of [true, false]) {
    const mcp = host(async name => {
      if (name === 'get_status') return broken ? {} : { cpuIdle: true, keyboardPending: false };
      return { available: true, mainRegionUnrecognizedRatio: 1, text: '42' };
    });
    const evidence = await readBack(mcp, 0);
    assert.match(evidence.readbackError!, /\p{Script=Han}/u);
    const english = await readBack(mcp, 0, undefined, { language: 'en' });
    assert.match(english.readbackError!, broken ? /Readback failed/ : /display/);
    assert.equal(english.stack, undefined);
    assert.equal(evidence.stack, undefined);
  }
});

test('JSON field order does not affect stability for an unchanged host object', async () => {
  let reads = 0;
  const mcp = host(async name => {
    if (name === 'get_status') return { cpuIdle: true, keyboardPending: false };
    if (name === 'read_display_text') return { available: true, text: '1: 7' };
    return ++reads % 2 ? { available: true, text: '7' } : { text: '7', available: true };
  });
  const evidence = await readBack(mcp, 0, undefined, { timeoutMs: 500 });
  assert.equal(evidence.stack?.text, '7');
  assert.equal(reads, 2);
});

import { readSequenceSnapshot } from '../src/sequence/readback.js';
import { hasUserKeyboard, readSequenceDisplay } from '../src/sequence/display.js';
import { idle, integer, observe, read, sample } from './sequence-sample.js';

test('Keep the LCD but reject both one-shot and locked user keyboards for sequence input', async () => {
  for (const flag of ['1US', '1USR', 'USR']) {
    const s = sample([integer(3)]);
    s.display.text = s.display.text.replace('{HOME}', '{HOME} ' + flag);
    const result = await observe(s);
    assert.equal(result.issue, 'not_main_stack');
    assert.equal(result.stack, null);
    assert.ok(result.frame?.display);
    assert.equal(hasUserKeyboard(result.frame.display.text), true);
    assert.equal(result.frame.lcd.data, s.display.pngBase64);
  }
  const normal = sample().display;
  normal.text = normal.text.replace('{HOME}', '{HOME USR SUB}').replace('1: 999', '1: "1US USR"');
  assert.equal(hasUserKeyboard(normal.text), false);
  assert.equal(readSequenceDisplay(normal)?.main, true);
});

test('Decode complete raw stacks, preserving empty, deep, and unknown cases with separate LCD and blank soft keys', async () => {
  const empty = await observe(sample());
  assert.deepEqual(empty.stack, { depth: 0, levels: [] });
  assert.deepEqual(empty.frame?.display?.softkeys, ['EDIT', '', 'RCL', '', '', 'CLEAR']);
  const data = sample([...Array(255).fill(integer(5)), 'Dw8PDw8=']);
  const result = await observe(data);
  assert.equal(result.issue, undefined);
  assert.equal(result.frame?.lcd.data, data.display.pngBase64);
  assert.equal(result.frame?.display?.text, "RAD XYZ DEC R= 'X'\n{HOME}\n2:\n1: 999");
  assert.equal(result.stack?.depth, 256);
  assert.deepEqual(result.stack?.levels[254], { level: 255, type: 'integer', value: '5' });
  assert.deepEqual(result.stack?.levels[255], { level: 256, type: 'unknown', value: null });
  assert.equal(result.identities.length, 256);
});

test('Require two fresh stable reads after a changed bottom level, unknown value, frame, or paper roll', async () => {
  const first = sample([integer(2), 'Dw8PDw8=']);
  const changes = [sample([integer(2), 'Dw8PDw4=']), sample([integer(2), integer(7)]),
    structuredClone(first), structuredClone(first)];
  changes[2].display.pixelsBase64 = Buffer.alloc(131 * 80, 1).toString('base64');
  changes[3].printer.paperID = 'new';
  for (const second of changes) {
    let reads = 0;
    const result = await read(async name => {
      if (name === 'get_status') return idle(2);
      assert.equal(name, 'read_stack_snapshot');
      return ++reads === 1 ? first : second;
    });
    assert.equal(reads, 3);
    assert.deepEqual(result, await observe(second));
  }
});

test('Missing or misnumbered levels, invalid nibbles, truncation, and overflow cannot yield partial success or an empty stack', async () => {
  const original = sample([integer(1), integer(2), integer(3)]);
  const mutate: ((s: typeof original) => void)[] = [
    s => s.levels.splice(1, 1), s => s.levels.reverse(), s => s.levels[1].level = 1,
    s => s.levels[2].nibbleCount++, s => s.levels[0].nibblesBase64 = 'AA=',
    s => s.levels[0].nibblesBase64 = Buffer.alloc(12, 16).toString('base64'),
    s => s.available = false,
    s => { s.depth = 257; s.levels = sample(Array(257).fill(integer(1))).levels; },
    s => { s.levels[1].nibbleCount = 262144; s.levels[1].nibblesBase64 = Buffer.alloc(262144).toString('base64'); },
  ];
  for (const change of mutate) {
    const data = structuredClone(original);
    change(data);
    const result = await observe(data);
    assert.equal(result.issue, 'incomplete_stack');
    assert.equal(result.stack, null);
    assert.deepEqual(result.identities, []);
    assert.ok(result.frame?.display);
  }
});

test('Keep dialog and draft diagnostics without using temporary stacks or fabricating slots or pixels', async () => {
  // The Q12 error dialog left the header, directory, and level 1 visible.
  for (const text of ['CALCULATOR MODES', "RAD XYZ DEC R= 'X'\n{HOME}\n1: 2\n42◄",
    "RAD XYZ DEC R= 'X'\n{HOME}\n)\n4: ! RANK Error:\n3: Bad Argument 73\n2: Type 3\n4 6\n0 1 1\n1: 0"]) {
    const s = sample([integer(3)]);
    s.display.text = text + '\n' + s.display.text.split('\n').at(-1);
    const observation = await observe(s);
    assert.equal(observation.issue, 'not_main_stack');
    assert.equal(observation.stack, null);
    assert.equal(observation.frame?.display?.text, text);
  }
  const partial = sample();
  partial.display.elements.splice(3, 1);
  assert.equal((await observe(partial)).frame?.display, null);
  partial.display.pixelsBase64 = Buffer.alloc(131 * 80, 2).toString('base64');
  assert.equal((await observe(partial)).frame, null);
  const nopaper = sample();
  nopaper.printer.available = false;
  const result = await observe(nopaper);
  assert.equal(result.issue, 'unavailable_paper');
  assert.deepEqual(result.stack, { depth: 0, levels: [] });
});

test('Require consecutive full reads and restart sampling on activity, lock loss, power-off, or depth changes', async () => {
  const s = sample([integer(7)]);
  for (const change of [{ keyboardPending: true }, { heldKeys: ['enter'] }, { cpuIdle: false }, { stackDepth: 3 }]) {
    let statuses = 0, reads = 0;
    const result = await read(async name => {
      if (name === 'get_status') return { ...idle(1), ...(++statuses === 4 ? change : {}) };
      reads++;
      return s;
    });
    assert.equal(reads, 4);
    assert.equal(result.stack?.depth, 1);
  }
  for (const change of [{ inputLocked: false }, { shutdown: true }, { stackDepthValid: false }, { romLoaded: false }]) {
    let statuses = 0;
    const result = await read(async name => name === 'get_status' ? { ...idle(1), ...(++statuses === 4 ? change : {}) } : s);
    assert.equal(result.stack, null);
    assert.equal(result.frame, null);
  }
});

test('Unstable reads, disconnects, timeout, and cancellation neither reuse a previous stack nor wait forever', async () => {
  let i = 0;
  const changing = await read(async name => name === 'get_status' ? idle(1) : sample([integer(1 + i++ % 2)]), 60);
  assert.equal(changing.stack, null);
  assert.equal(changing.issue, 'unstable_snapshot');
  const lost = await read(async () => { throw Error('断线'); });
  assert.equal(lost.issue, 'read_failed');
  const pending = () => new Promise<never>(() => {});
  const timer = setTimeout(() => {}, 600);
  try {
    assert.equal((await read(pending, 30)).stack, null);
    const controller = new AbortController();
    const task = readSequenceSnapshot({ callTool: pending }, { signal: controller.signal });
    controller.abort();
    await assert.rejects(task, { name: 'AbortError' });
  } finally { clearTimeout(timer); }
});

test('A visible first level under a dialog or a hidden edit cursor cannot establish the main stack', async () => {
  const dialog = sample([integer(2)]);
  dialog.display.elements[4].text = 'CANCL';
  dialog.display.elements[5].text = 'OK';
  dialog.display.text = dialog.display.text.replace('F5: [空] | F6: CLEAR', 'F5: CANCL | F6: OK');
  assert.equal((await observe(dialog)).stack, null);
  const draft = sample([integer(3)]);
  const line = { x: 0, y: 64, height: 8, text: '42', selected: false };
  const withDraft = { ...draft, display: { ...draft.display, elements: [line, ...draft.display.elements] } };
  const result = await read(async name => name === 'get_status' ? idle(1) : withDraft);
  assert.equal(result.stack, null);
});

test('Execution snapshots verify lock and device identity on each read and reject data from a reloaded ROM', async () => {
  const meta = { sessionID: 'A', model: 'HP50g', rom: '2.15', ownerVerified: true, modifiers: 0 };
  const data = sample([integer(2)]);
  for (const change of [{}, { sessionID: 'B' }, { rom: null }, { model: 'HP48GX' }, { ownerVerified: false },
    { modifiers: null }, { sessionID: undefined }]) {
    let i = 0;
    const observation = await readSequenceSnapshot(host(async name => name === 'get_status' ? idle(1) :
      { ...data, ...meta, ...(++i === 2 ? change : {}) }), { sessionID: 'A', intervalMs: 1 });
    if (!Object.keys(change).length) assert.deepEqual(observation.device, meta);
    else {
      assert.equal(observation.issue, 'device_changed');
      assert.deepEqual([observation.stack, observation.frame, observation.paper], [null, null, null]);
    }
  }
});

test('Modifier changes require stable snapshots even with unchanged text, and old hosts cannot prove write authority', async () => {
  const data = sample();
  let i = 0;
  const observation = await readSequenceSnapshot(host(async name => name === 'get_status' ? idle(0) :
    { ...data, sessionID: 'A', model: 'HP50g', rom: '2.15', ownerVerified: true, modifiers: ++i === 1 ? 0 : 4 }),
  { sessionID: 'A', intervalMs: 1 });
  assert.equal(i, 3);
  assert.equal(observation.device?.modifiers, 4);
  assert.equal((await observe(data)).device, undefined);
});
