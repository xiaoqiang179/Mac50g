import assert from "node:assert/strict";
import { test } from "node:test";

import { enrichStackResult } from "../src/stack-formula.js";

/** Actual `'X^2'` sample documented in docs/reference/HP50G_RPL_COMMAND_TABLE.md. */
const X_POW_2_BASE64 = "CAsKAgAIBA4CAAEACAUCDAMHAgcJAAoDCwIBAwA=";

test("Add formula and latex fields to algebraic objects", () => {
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

test("Preserve objects already decoded by the host", () => {
  const original = { available: true, objectType: "integer", text: "5" };
  assert.deepEqual(enrichStackResult(original), original);
});

test("Add objectType and formula to integer vectors and matrices", () => {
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

test("Leave non-algebraic objects unchanged", () => {
  const original = {
    available: true,
    nibbleCount: 12,
    // Observed nibbles for integer 5.
    nibblesBase64: Buffer.from([4, 1, 6, 2, 0, 7, 0, 0, 0, 0, 5, 0]).toString("base64"),
  };
  const enriched = enrichStackResult(original) as Record<string, unknown>;
  assert.equal(enriched.objectType, undefined);
  assert.equal(enriched.formula, undefined);
});

test("Return non-object inputs unchanged", () => {
  assert.equal(enrichStackResult(null), null);
  assert.equal(enrichStackResult("x"), "x");
});
