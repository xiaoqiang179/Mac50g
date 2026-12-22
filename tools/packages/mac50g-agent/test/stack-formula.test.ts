import assert from "node:assert/strict";
import { test } from "node:test";

import { enrichStackResult } from "../src/stack-formula.js";

/** 真实实验采集的 'X^2' 对象（见 docs/reference/HP50G_RPL_COMMAND_TABLE.md）。 */
const X_POW_2_BASE64 = "CAsKAgAIBA4CAAEACAUCDAMHAgcJAAoDCwIBAwA=";

test("代数对象补上 formula 与 latex", () => {
  const enriched = enrichStackResult({
    available: true,
    depth: 1,
    level: 1,
    nibbleCount: 29,
    nibblesBase64: X_POW_2_BASE64,
  }) as Record<string, unknown>;
  assert.equal(enriched.objectType, "algebraic");
  assert.equal(enriched.formula, "X^2");
  assert.equal(enriched.latex, "X^{2}");
});

test("宿主已解出的对象不被覆盖", () => {
  const original = { available: true, objectType: "integer", text: "5" };
  assert.deepEqual(enrichStackResult(original), original);
});

test("整数向量与矩阵补上 objectType 与 formula", () => {
  const vector = enrichStackResult({
    available: true, depth: 1, level: 1, nibbleCount: 25,
    nibblesBase64: "BggGAgACDAMHAg4MAwcCDwkDBwILAgEDAA==",
  }) as Record<string, unknown>;
  assert.equal(vector.objectType, "vector");
  assert.equal(vector.formula, "[2 3 -1]");
  const matrix = enrichStackResult({
    available: true, depth: 1, level: 1, nibbleCount: 150,
    nibblesBase64: "BggGAgAGCAYCAAYLAwcCAgwDBwILCgMHAg4MAwcCDwkDBwILAgEDAAYIBgIAAgwDBwIKDQMHAgYLAwcCBg4DBwILCgMHAgsCAQMABggGAgALCgMHAgsKAwcCBgsDBwIPCQMHAgIMAwcCCwIBAwAGCAYCAAsKAwcCBgsDBwICDAMHAg4MAwcCCg0DBwILAgEDAAsCAQMA",
  }) as Record<string, unknown>;
  assert.equal(matrix.objectType, "matrix");
  assert.equal(matrix.formula, "[[1 2 0 3 -1] [2 4 1 5 0] [0 0 1 -1 2] [0 1 2 3 4]]");
});

test("非代数对象保持原样", () => {
  const original = {
    available: true,
    nibbleCount: 12,
    // 实测整数 5 的 nibbles
    nibblesBase64: Buffer.from([4, 1, 6, 2, 0, 7, 0, 0, 0, 0, 5, 0]).toString("base64"),
  };
  const enriched = enrichStackResult(original) as Record<string, unknown>;
  assert.equal(enriched.objectType, undefined);
  assert.equal(enriched.formula, undefined);
});

test("非对象输入原样返回", () => {
  assert.equal(enrichStackResult(null), null);
  assert.equal(enrichStackResult("x"), "x");
});
