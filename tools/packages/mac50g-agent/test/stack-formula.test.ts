import assert from "node:assert/strict";
import { test } from "node:test";

import { enrichStackResult } from "../src/stack-formula.js";

/** 真实实验采集的 'X^2' 对象（见 docs/HP50G_RPL_COMMAND_TABLE.md）。 */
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
