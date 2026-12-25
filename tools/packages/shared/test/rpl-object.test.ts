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
 * 测试数据全部取自真实计算器实验（HP 50g ROM 2.15，
 * 见 docs/reference/HP50G_RPL_COMMAND_TABLE.md）：在计算器上构造代数对象后
 * 经 read_stack 取回 nibbles。
 */
function hex(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, "");
  const out = new Uint8Array(clean.length);
  for (let i = 0; i < clean.length; i += 1) {
    out[i] = Number.parseInt(clean[i], 16);
  }
  return out;
}

// 实测：'X^2' → DOSYMB │ DOIDNT "X" │ 常量2 │ ^ │ SEMI
const X_POW_2 = "8BA2084E2010852C372790A3B2130";

test("解码 'X^2' 得到线性公式与 LaTeX", () => {
  const result = decodeRPLObject(hex(X_POW_2));
  assert.equal(result.objectType, "algebraic");
  assert.equal(result.formula, "X^2");
  assert.equal(result.latex, "X^{2}");
  assert.equal(result.error, undefined);
});

test("解码 'X^2' 的 base64 形式与十六进制形式一致", () => {
  const base64 = "CAsKAgAIBA4CAAEACAUCDAMHAgcJAAoDCwIBAwA=";
  assert.deepEqual(
    Array.from(nibblesFromBase64(base64)),
    Array.from(hex(X_POW_2)),
  );
  assert.equal(decodeStackNibbles(base64).formula, "X^2");
});

test("解码二元运算符 'X+2' 与 'X-2'", () => {
  assert.equal(
    decodeStackNibbles("CAsKAgAIBA4CAAEACAUCDAMHAggFCwkDCwIBAwA=").formula,
    "X+2",
  );
  assert.equal(
    decodeStackNibbles("CAsKAgAIBA4CAAEACAUCDAMHAgwPDAkDCwIBAwA=").formula,
    "X-2",
  );
});

test("解码 ROM 小整数常量（0 与 9）", () => {
  // 实测 'X^0' 与 'X^9'
  assert.equal(decodeRPLObject(hex("8BA2084E201085BA372790A3B2130")).formula, "X^0");
  assert.equal(decodeRPLObject(hex("8BA2084E20108561472790A3B2130")).formula, "X^9");
});

test("解码一元函数 'SINH(X)'", () => {
  const result = decodeRPLObject(hex("8BA2084E201085876A3B2130"));
  assert.equal(result.formula, "SINH(X)");
  assert.equal(result.latex, "\\sinh\\left(X\\right)");
});

test("解码嵌套参数的 '∂'(导数)", () => {
  const result = decodeRPLObject(
    hex("8BA208BA2084E201085B21308BA2084E201085B2130852D3B2130"),
  );
  assert.equal(result.formula, "∂(X,X)");
  assert.equal(result.latex, "\\frac{\\partial X}{\\partial X}");
});

test("解码四参数 '∫'(积分)，参数为嵌套代数对象", () => {
  const result = decodeRPLObject(
    hex("8BA206B3722C3728BA2084E201085B21308BA2084E201085B2130E74D3B2130"),
  );
  assert.equal(result.formula, "∫(1,2,X,X)");
  assert.equal(result.latex, "\\int_{1}^{2} X \\, dX");
});

test("解码四参数 'Σ'(求和)", () => {
  const result = decodeRPLObject(
    hex(
      "8BA208BA2084E201085B213084E2010856B3728BA202C372B2130305D3B2130",
    ),
  );
  assert.equal(result.formula, "Σ(X,X,1,2)");
  assert.equal(result.latex, "\\sum_{X=1}^{2} X");
});

test("解码真实 ROM 的定积分被积函数（二元 + 后接 / 不吞左侧节点）", () => {
  const result = decodeStackNibbles(
    "CAsKAgAIBA4CAAEACAUKDQMHAgcJAAoDBgsDBwIIBA4CAAEACAUMDwwJAwoNAwcCBwkACgMIDg0JAwYLAwcCCAQOAgABAAgFAgwDBwIHCQAKAwgFCwkDCQQPCQMLAgEDAA==",
  );
  assert.equal(result.error, undefined);
  assert.equal(result.formula, "X^4*(1-X)^4/(1+X^2)");
});

test("解码真实 ROM 的定积分结果（π 为 ROM 符号常量）", () => {
  const result = decodeStackNibbles(
    "CAsKAgAODwMHAgcMCgkDCA4NCQMEAQYCAAgAAAAAAgIADA8MCQMODwMHAgkEDwkDBgcJCQMLAgEDAA==",
  );
  assert.equal(result.error, undefined);
  assert.equal(result.formula, "-((7*π-22)/7)");
  assert.equal(result.latex, "-\\frac{7 \\cdot \\pi - 22}{7}");
});

test("解码 -1/6（负整数常量）", () => {
  const result = decodeStackNibbles("CAsKAgAPCQMHAgIPAwcCCQQPCQMLAgEDAA==");
  assert.equal(result.error, undefined);
  assert.equal(result.formula, "-1/6");
  assert.equal(result.latex, "\\frac{-1}{6}");
});

test("解码真实整数向量与 4×5 矩阵", () => {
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

test("解码真实 10×10 整数矩阵", () => {
  const matrix = decodeStackNibbles(
    "BggGAgAGCAYCAAYLAwcCAgwDBwILCgMHAgYLAwcCDwkDBwILCgMHAg4MAwcCAgwDBwIGCwMHAgsKAwcCCwIBAwAGCAYCAAsKAwcCBgsDBwIGCwMHAgIMAwcCCwoDBwIPCQMHAgYLAwcCCwoDBwICDAMHAgYLAwcCCwIBAwAGCAYCAAIMAwcCCwoDBwIGCwMHAg8JAwcCBgsDBwICDAMHAgsKAwcCBgsDBwILCgMHAg4MAwcCCwIBAwAGCAYCAAYLAwcCDwkDBwICDAMHAgsKAwcCBgsDBwILCgMHAgIMAwcCDwkDBwIGCwMHAgIMAwcCCwIBAwAGCAYCAAsKAwcCAgwDBwIPCQMHAgYLAwcCCwoDBwIODAMHAgYLAwcCAgwDBwIPCQMHAgsKAwcCCwIBAwAGCAYCAA4MAwcCBgsDBwILCgMHAgIMAwcCDwkDBwIGCwMHAgsKAwcCAgwDBwIGCwMHAgMJAwcCCwIBAwAGCAYCAAYLAwcCCwoDBwICDAMHAgYLAwcCAgwDBwIPCQMHAgYLAwcCCwoDBwIODAMHAgYLAwcCCwIBAwAGCAYCAAYLAwcCDgwDBwIGCwMHAg4MAwcCDwkDBwIPCQMHAgoNAwcCAgwDBwIODAMHAgYLAwcCCwIBAwAGCAYCAAYLAwcCBgsDBwIPCQMHAg8JAwcCCwoDBwICDAMHAgMJAwcCAgwDBwIPCQMHAgYLAwcCCwIBAwAGCAYCAAIMAwcCDgwDBwIHCAMHAgIMAwcCBwgDBwIGDgMHAgsKAwcCCg0DBwIHCAMHAgcIAwcCCwIBAwALAgEDAA==",
  );
  assert.equal(matrix.objectType, "matrix");
  assert.equal(matrix.error, undefined);
  assert.ok(matrix.formula?.startsWith("[[1 2 0 1 -1 0 3 2 1 0] [0 1 1 2 0 -1 1 0 2 1]"));
  assert.ok(matrix.formula?.endsWith("[2 3 -3 2 -3 5 0 4 -3 -3]]"));
});

test("非代数对象返回 unsupported（整数 5 的实测 nibbles）", () => {
  const result = decodeRPLObject(hex("416207000050"));
  assert.equal(result.objectType, "unsupported");
  assert.equal(result.formula, undefined);
});

test("空输入返回 unsupported 而不是抛错", () => {
  assert.equal(decodeRPLObject(new Uint8Array()).objectType, "unsupported");
});

test("截断的代数对象返回明确错误，不产出公式", () => {
  // 'X^2' 去掉尾部 SEMI
  const truncated = hex(X_POW_2).slice(0, 24);
  const result = decodeRPLObject(truncated);
  assert.equal(result.objectType, "algebraic");
  assert.equal(result.formula, undefined);
  assert.ok(result.error);
});

test("未收录的命令地址返回明确错误，不猜测命令名", () => {
  // 手工构造：DOSYMB │ 'X' │ 未收录地址 0x3FFFF │ SEMI
  const nibbles = Uint8Array.from([
    8, 11, 10, 2, 0, // DOSYMB
    8, 4, 14, 2, 0, 1, 0, 8, 5, // DOIDNT "X"
    0xf, 0xf, 0xf, 3, 0, // 未收录地址
    11, 2, 1, 3, 0, // SEMI
  ]);
  const result = decodeRPLObject(nibbles);
  assert.equal(result.formula, undefined);
  assert.match(result.error ?? "", /未收录/);
});

test("命令表与常量表无重复键且元数合法", () => {
  for (const [address, info] of Object.entries(RPL_BUILTIN_COMMANDS)) {
    assert.ok(Number(address) > 0, `地址 ${address} 非法`);
    assert.ok(info.arity >= 1, `${info.name} 元数非法`);
  }
  for (const info of Object.values(RPL_LIBRARY_COMMANDS)) {
    assert.ok(info.arity >= 1, `${info.name} 元数非法`);
  }
  assert.equal(RPL_ROM_CONSTANTS[0x273c2], "2");
  assert.equal(RPL_ROM_SYMBOL_CONSTANTS[0x39ac7], "π");
  assert.equal(RPL_ROM_CONSTANTS[0x2739f], "-1");
  assert.equal(RPL_ROM_CONSTANTS[0x27387], "-3");
});

test("隔离 ROM 2.15 的实际后缀序在公式和 LaTeX 中保留原分组", () => {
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
