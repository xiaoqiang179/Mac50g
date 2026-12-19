import assert from 'node:assert/strict';
import test from 'node:test';
import { planAnswer } from '../src/plan-answer.js';

test('操作说明来自执行过的步骤与已接收键，不从手册补写 quote', () => {
  const answer = planAnswer([{ action: 'lim', expression: 'SIN(X)', variable: 'X', point: '0' }],
    ['variable', 'sine', 'enter'], '0');
  assert.match(answer, /lim\(SIN\(X\), X=0\)/);
  assert.match(answer, /variable sine enter/);
  assert.doesNotMatch(answer, /quote/);
  assert.match(planAnswer([{ action: 'RANM', rows: 10, cols: 10 }, { action: 'RANK', source: 'previous' }],
    ['enter'], '9', 'en'), /RANM 10×10 → RANK/);
});
