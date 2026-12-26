import assert from "node:assert/strict";
import { test } from "node:test";

import {
  RPL_BUILTIN_COMMANDS,
  RPL_LIBRARY_COMMANDS,
  RPL_ROM_CONSTANTS,
  RPL_ROM_SYMBOL_CONSTANTS,
  decodeRPLObject,
  decodeStackNibbles,
  nibblesFromBase64,
} from "../src/index.js";

/**
 * The samples come from HP 50g ROM 2.15 experiments documented in
 * docs/reference/HP50G_RPL_COMMAND_TABLE.md. We constructed algebraic objects on the calculator
 * and retrieved their nibbles with read_stack.
 */
function hex(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, "");
  const out = new Uint8Array(clean.length);
  for (let i = 0; i < clean.length; i += 1) {
    out[i] = Number.parseInt(clean[i], 16);
  }
  return out;
}

// Observed 'X^2' → DOSYMB │ DOIDNT "X" │ constant 2 │ ^ │ SEMI
const X_POW_2 = "8BA2084E2010852C372790A3B2130";

test("Decode X^2 as a linear formula and LaTeX", () => {
  const result = decodeRPLObject(hex(X_POW_2));
  assert.equal(result.objectType, "algebraic");
  assert.equal(result.formula, "X^2");
  assert.equal(result.latex, "X^{2}");
  assert.equal(result.error, undefined);
});

test("Base64 and hexadecimal X^2 decode identically", () => {
  const base64 = "CAsKAgAIBA4CAAEACAUCDAMHAgcJAAoDCwIBAwA=";
  assert.deepEqual(
    Array.from(nibblesFromBase64(base64)),
    Array.from(hex(X_POW_2)),
  );
  assert.equal(decodeStackNibbles(base64).formula, "X^2");
});

test("Decode binary operations X+2 and X-2", () => {
  assert.equal(
    decodeStackNibbles("CAsKAgAIBA4CAAEACAUCDAMHAggFCwkDCwIBAwA=").formula,
    "X+2",
  );
  assert.equal(
    decodeStackNibbles("CAsKAgAIBA4CAAEACAUCDAMHAgwPDAkDCwIBAwA=").formula,
    "X-2",
  );
});

test("Decode the ROM integer constants 0 and 9", () => {
  // Observed 'X^0' and 'X^9'.
  assert.equal(decodeRPLObject(hex("8BA2084E201085BA372790A3B2130")).formula, "X^0");
  assert.equal(decodeRPLObject(hex("8BA2084E20108561472790A3B2130")).formula, "X^9");
});

test("Decode the unary function SINH(X)", () => {
  const result = decodeRPLObject(hex("8BA2084E201085876A3B2130"));
  assert.equal(result.formula, "SINH(X)");
  assert.equal(result.latex, "\\sinh\\left(X\\right)");
});

test("Decode a derivative ∂ with a nested argument", () => {
  const result = decodeRPLObject(
    hex("8BA208BA2084E201085B21308BA2084E201085B2130852D3B2130"),
  );
  assert.equal(result.formula, "∂(X,X)");
  assert.equal(result.latex, "\\frac{\\partial X}{\\partial X}");
});

test("Decode a four-argument integral ∫ with nested algebraic objects", () => {
  const result = decodeRPLObject(
    hex("8BA206B3722C3728BA2084E201085B21308BA2084E201085B2130E74D3B2130"),
  );
  assert.equal(result.formula, "∫(1,2,X,X)");
  assert.equal(result.latex, "\\int_{1}^{2} X \\, dX");
});

test("Decode a four-argument sum Σ", () => {
  const result = decodeRPLObject(
    hex(
      "8BA208BA2084E201085B213084E2010856B3728BA202C372B2130305D3B2130",
    ),
  );
  assert.equal(result.formula, "Σ(X,X,1,2)");
  assert.equal(result.latex, "\\sum_{X=1}^{2} X");
});

test("Decode a ROM integrand with + followed by / without consuming the left operand", () => {
  const result = decodeStackNibbles(
    "CAsKAgAIBA4CAAEACAUKDQMHAgcJAAoDBgsDBwIIBA4CAAEACAUMDwwJAwoNAwcCBwkACgMIDg0JAwYLAwcCCAQOAgABAAgFAgwDBwIHCQAKAwgFCwkDCQQPCQMLAgEDAA==",
  );
  assert.equal(result.error, undefined);
  assert.equal(result.formula, "X^4*(1-X)^4/(1+X^2)");
});

test("Decode a ROM definite integral result with symbolic constant π", () => {
  const result = decodeStackNibbles(
    "CAsKAgAODwMHAgcMCgkDCA4NCQMEAQYCAAgAAAAAAgIADA8MCQMODwMHAgkEDwkDBgcJCQMLAgEDAA==",
  );
  assert.equal(result.error, undefined);
  assert.equal(result.formula, "-((7*π-22)/7)");
  assert.equal(result.latex, "-\\frac{7 \\cdot \\pi - 22}{7}");
});

test("Decode -1/6 using a negative integer constant", () => {
  const result = decodeStackNibbles("CAsKAgAPCQMHAgIPAwcCCQQPCQMLAgEDAA==");
  assert.equal(result.error, undefined);
  assert.equal(result.formula, "-1/6");
  assert.equal(result.latex, "\\frac{-1}{6}");
});

test("Decode an actual integer vector and 4×5 matrix", () => {
  const vector = decodeStackNibbles("BggGAgACDAMHAg4MAwcCDwkDBwILAgEDAA==");
  assert.equal(vector.objectType, "vector");
  assert.equal(vector.formula, "[2 3 -1]");
  assert.equal(vector.latex, "\\begin{bmatrix}2 & 3 & -1\\end{bmatrix}");
  const matrix = decodeStackNibbles(
    "BggGAgAGCAYCAAYLAwcCAgwDBwILCgMHAg4MAwcCDwkDBwILAgEDAAYIBgIAAgwDBwIKDQMHAgYLAwcCBg4DBwILCgMHAgsCAQMABggGAgALCgMHAgsKAwcCBgsDBwIPCQMHAgIMAwcCCwIBAwAGCAYCAAsKAwcCBgsDBwICDAMHAg4MAwcCCg0DBwILAgEDAAsCAQMA",
  );
  assert.equal(matrix.objectType, "matrix");
  assert.equal(matrix.formula, "[[1 2 0 3 -1] [2 4 1 5 0] [0 0 1 -1 2] [0 1 2 3 4]]");
});

test("Decode an actual 10×10 integer matrix", () => {
  const matrix = decodeStackNibbles(
    "BggGAgAGCAYCAAYLAwcCAgwDBwILCgMHAgYLAwcCDwkDBwILCgMHAg4MAwcCAgwDBwIGCwMHAgsKAwcCCwIBAwAGCAYCAAsKAwcCBgsDBwIGCwMHAgIMAwcCCwoDBwIPCQMHAgYLAwcCCwoDBwICDAMHAgYLAwcCCwIBAwAGCAYCAAIMAwcCCwoDBwIGCwMHAg8JAwcCBgsDBwICDAMHAgsKAwcCBgsDBwILCgMHAg4MAwcCCwIBAwAGCAYCAAYLAwcCDwkDBwICDAMHAgsKAwcCBgsDBwILCgMHAgIMAwcCDwkDBwIGCwMHAgIMAwcCCwIBAwAGCAYCAAsKAwcCAgwDBwIPCQMHAgYLAwcCCwoDBwIODAMHAgYLAwcCAgwDBwIPCQMHAgsKAwcCCwIBAwAGCAYCAA4MAwcCBgsDBwILCgMHAgIMAwcCDwkDBwIGCwMHAgsKAwcCAgwDBwIGCwMHAgMJAwcCCwIBAwAGCAYCAAYLAwcCCwoDBwICDAMHAgYLAwcCAgwDBwIPCQMHAgYLAwcCCwoDBwIODAMHAgYLAwcCCwIBAwAGCAYCAAYLAwcCDgwDBwIGCwMHAg4MAwcCDwkDBwIPCQMHAgoNAwcCAgwDBwIODAMHAgYLAwcCCwIBAwAGCAYCAAYLAwcCBgsDBwIPCQMHAg8JAwcCCwoDBwICDAMHAgMJAwcCAgwDBwIPCQMHAgYLAwcCCwIBAwAGCAYCAAIMAwcCDgwDBwIHCAMHAgIMAwcCBwgDBwIGDgMHAgsKAwcCCg0DBwIHCAMHAgcIAwcCCwIBAwALAgEDAA==",
  );
  assert.equal(matrix.objectType, "matrix");
  assert.equal(matrix.error, undefined);
  assert.ok(matrix.formula?.startsWith("[[1 2 0 1 -1 0 3 2 1 0] [0 1 1 2 0 -1 1 0 2 1]"));
  assert.ok(matrix.formula?.endsWith("[2 3 -3 2 -3 5 0 4 -3 -3]]"));
});

test("Return unsupported for the measured nibbles of non-algebraic integer 5", () => {
  const result = decodeRPLObject(hex("416207000050"));
  assert.equal(result.objectType, "unsupported");
  assert.equal(result.formula, undefined);
});

test("Return unsupported without throwing on empty input", () => {
  assert.equal(decodeRPLObject(new Uint8Array()).objectType, "unsupported");
});

test("Report a truncated algebraic object without producing a formula", () => {
  // Remove the trailing SEMI from 'X^2'.
  const truncated = hex(X_POW_2).slice(0, 24);
  const result = decodeRPLObject(truncated);
  assert.equal(result.objectType, "algebraic");
  assert.equal(result.formula, undefined);
  assert.equal(result.error, "Missing SEMI terminator in algebraic object");
});

test("Report an unknown command address without guessing a command name", () => {
  // Constructed DOSYMB │ 'X' │ unrecognized address 0x3FFF │ SEMI
  const nibbles = Uint8Array.from([
    8, 11, 10, 2, 0, // DOSYMB
    8, 4, 14, 2, 0, 1, 0, 8, 5, // DOIDNT "X"
    0xf, 0xf, 0xf, 3, 0, // Unrecognized address
    11, 2, 1, 3, 0, // SEMI
  ]);
  const result = decodeRPLObject(nibbles);
  assert.equal(result.formula, undefined);
  assert.equal(result.error, "Unknown command address 0x3FFF");
});

test("Decoder diagnostics preserve command IDs, operand counts and object types", () => {
  for (const [raw, objectType, error] of [
    ["8BA20 29E20 CBA 321 B2130", "algebraic", "Library 0xABC has no known command 0x123"],
    ["8BA20 2C372 790A3 B2130", "algebraic", "Wrong operand count for ^ (expected 2, found 1)"],
    ["8BA20 47A20 B2130 B2130", "algebraic", "Cannot reconstruct formulas containing lists"],
    ["8E920", "matrix", "Truncated array header"],
    ["68620 2C372", "matrix", "Missing SEMI terminator in matrix or vector"],
    [X_POW_2 + "0", "algebraic", "Trailing data after RPL object"],
  ]) {
    assert.deepEqual(decodeRPLObject(hex(raw)), { objectType, error }, raw);
  }
  const invalid = hex(X_POW_2);
  invalid[5] = 16;
  assert.deepEqual(decodeRPLObject(invalid), { objectType: "algebraic", error: "Invalid nibble" });
});

test("Command and constant tables have unique keys and valid arities", () => {
  for (const [address, info] of Object.entries(RPL_BUILTIN_COMMANDS)) {
    assert.ok(Number(address) > 0, `Invalid address ${address}`);
    assert.ok(info.arity >= 1, `Invalid arity for ${info.name}`);
  }
  for (const info of Object.values(RPL_LIBRARY_COMMANDS)) {
    assert.ok(info.arity >= 1, `Invalid arity for ${info.name}`);
  }
  assert.equal(RPL_ROM_CONSTANTS[0x273c2], "2");
  assert.equal(RPL_ROM_SYMBOL_CONSTANTS[0x39ac7], "π");
  assert.equal(RPL_ROM_CONSTANTS[0x2739f], "-1");
  assert.equal(RPL_ROM_CONSTANTS[0x27387], "-3");
});

test("Preserve grouping from actual isolated ROM 2.15 postfix input in formulas and LaTeX", () => {
  for (const [raw, formula, latex] of [
    ["8ba2084e2010852c372ec3728ed9394f93b2130", "X/(2*3)", "\\frac{X}{2 \\cdot 3}"],
    ["8ba2084e2010852c372ec37294f9394f93b2130", "X/(2/3)", "\\frac{X}{\\frac{2}{3}}"],
    ["8ba2084e2010852c372ec37285b938ed93b2130", "X*(2+3)", "X \\cdot \\left(2 + 3\\right)"],
    ["8ba2084e2010852c372ec372cfc93cfc93b2130", "X-(2-3)", "X - \\left(2 - 3\\right)"],
    ["8ba2084e2010852c372790a3ec372790a3b2130", "(X^2)^3", "\\left(X^{2}\\right)^{3}"],
    ["8ba2084e2010852c372ec372790a3790a3b2130", "X^(2^3)", "X^{2^{3}}"],
    ["8ba2084e2010852c372790a367993b2130", "-X^2", "-X^{2}"],
    ["8ba2084e201085679932c372790a3b2130", "(-X)^2", "\\left(-X\\right)^{2}"],
    ["8ba2084e2010852c37267993790a3b2130", "X^(-2)", "X^{-2}"],
    ["8ba2084e2010852c37267993cfc93b2130", "X-(-2)", "X - \\left(-2\\right)"],
    ["8ba2084e2010852c37285b93c75a3b2130", "SIN(X+2)", "\\sin\\left(X + 2\\right)"],
  ]) {
    assert.deepEqual(decodeRPLObject(hex(raw)), { objectType: "algebraic", formula, latex }, formula);
  }
});
