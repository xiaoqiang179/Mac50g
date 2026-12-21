import assert from "node:assert/strict";
import { test } from "node:test";

import { runAgent } from "../src/agent.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import type { LLMProvider, LLMResponse } from "../src/providers/provider.js";
import { assessConsistency } from "../src/verification.js";

test("屏幕有字但答复不是读回值时不验证", () => {
  const mismatch = assessConsistency("结果是 12", {
    displayText: "RAD\n1: 13",
    stack: { text: "13" },
  });
  assert.equal(mismatch.readBack, true);
  assert.equal(mismatch.verified, false);
  assert.equal(mismatch.mismatch, true);

  const match = assessConsistency("结果是 13", { stack: { text: "13." } });
  assert.equal(match.verified, true);

  const scientific = assessConsistency("等于 13", { stack: { text: "1.3E1" } });
  assert.equal(scientific.verified, true);

  const formula = assessConsistency("公式为 X+1", { stack: { formula: "X+1", text: "Symbolic" } });
  assert.equal(formula.verified, true);

  const buried = assessConsistency("我按了 130 次", { stack: { text: "13" } });
  assert.equal(buried.verified, false);

  const oppositeSign = assessConsistency("结果是 -13", { stack: { text: "13" } });
  assert.equal(oppositeSign.verified, false);
  const sameSign = assessConsistency("结果是 -13", { stack: { text: "-13" } });
  assert.equal(sameSign.verified, true);
  const unicodeMinus = assessConsistency("结果是 −13", { stack: { text: "13" } });
  assert.equal(unicodeMinus.verified, false);
  const oppositeFraction = assessConsistency("结果为 -1/6", { stack: { formula: "1/6" } });
  assert.equal(oppositeFraction.verified, false);
  const sameFraction = assessConsistency("结果为 -1/6", { stack: { formula: "-1/6" } });
  assert.equal(sameFraction.verified, true);

  const action = assessConsistency("已切换到 ALG 模式", {
    displayText: "RAD XYZ DEC ALG\n{HOME}\n1: 13",
    stack: { text: "13" },
  });
  assert.equal(action.readBack, true);
  assert.equal(action.verified, false);
  assert.equal(action.mismatch, false);

  const empty = assessConsistency("13", {});
  assert.equal(empty.readBack, false);
  assert.equal(empty.verified, false);
});

test("数值解析不把前置标点或逗号千分位解析错", () => {
  assert.equal(assessConsistency("答案是 1,000", { stack: { text: "1" } }).verified, false);
  assert.equal(assessConsistency("答案是 1,000", { stack: { text: "1000" } }).verified, true);
  assert.equal(assessConsistency("结果:1.3E1", { stack: { text: "13" } }).verified, true);
});

test("只比较最终声明，排除层号、旧值、趋近点、分母和公式中的常数", () => {
  const top = { stack: { text: "7" } };
  for (const text of ["第 7 层的结果为 6", "原结果为 7，本次结果是 8", "当 t 趋于 7 时，极限为 8",
    "Previous answer: 7. Final answer: 17", "最终结果为 8，旧结果为 7", "结果为 1/7", "结果为 T+7", "我按了 7 次"]) {
    assert.equal(assessConsistency(text, top).verified, false, text);
  }
  assert.equal(assessConsistency("读回 **7**。", top).verified, true);
  assert.equal(assessConsistency("结果为 T-7", { stack: { formula: "Z-7" } }).verified, false);
  assert.equal(assessConsistency("结果为 9007199254740993", { stack: { text: "9007199254740992" } }).mismatch, true);
  assert.equal(assessConsistency("结果为 0", { stack: { text: "1E-15" } }).mismatch, true);
  assert.equal(assessConsistency("答案为 −.125", { stack: { formula: "-1 / 8" } }).verified, true);
});

test("只从明确且完整的一层 LCD 文字回读结果", () => {
  const lcd = { displayText: "RAD DEC RPN\n2: 78\n1: 9\nF1: EDIT | F2: VIEW" };
  assert.equal(assessConsistency("结果为 9", lcd).verified, true);
  assert.equal(assessConsistency("结果为 78", lcd).mismatch, true);
  for (const displayText of ["RAD\n1: 9\n12", "1: 9\n1: 0", "RAD\nF1: 9"]) {
    assert.equal(assessConsistency("结果为 9", { displayText }).verified, false);
  }
});

test("非数值答复不会因栈上的旧值回喂重试", async () => {
  let completions = 0;
  const mcp: MCPToolHandle = {
    listTools: async () => [],
    callTool: async (name) => {
      if (name === "get_capabilities") return { keys: ["one"] };
      if (name === "read_display_text") {
        return { available: true, text: "RAD XYZ DEC ALG\n{HOME}\n1: 13" };
      }
      if (name === "read_stack") return { available: true, text: "13" };
      return { ok: true };
    },
    close: async () => {},
  };
  const provider: LLMProvider = {
    name: "fake",
    listModels: async () => [],
    complete: async () => {
      completions += 1;
      return { kind: "final", text: "已切换到 ALG 模式" };
    },
  };
  const result = await runAgent({
    provider,
    mcp,
    intent: "切换到 ALG 模式",
    options: { settleMs: 0, autoPrepare: false, maxIterations: 4 },
  });
  assert.equal(result.verified, false);
  assert.equal(result.readBack, true);
  assert.equal(result.mismatch, false);
  assert.equal(completions, 1);
});

test("答复与读回不一致时回喂一次，修正后才标 verified", async () => {
  const requests: Array<Parameters<LLMProvider["complete"]>[0]> = [];
  const mcp: MCPToolHandle = {
    listTools: async () => [],
    callTool: async (name) => {
      if (name === "get_capabilities") return { keys: ["one"] };
      if (name === "read_display_text") return { available: true, text: "1: 13" };
      if (name === "read_stack") return { available: true, text: "13" };
      return { ok: true };
    },
    close: async () => {},
  };
  const responses: LLMResponse[] = [
    { kind: "final", text: "结果是 12", replay: { reasoningContent: "先猜一个" } },
    { kind: "final", text: "结果是 13" },
  ];
  const provider: LLMProvider = {
    name: "fake",
    listModels: async () => [],
    complete: async (request) => {
      requests.push(request);
      return responses.shift() ?? { kind: "final", text: "没有了" };
    },
  };
  const result = await runAgent({
    provider,
    mcp,
    intent: "只读当前栈顶",
    options: { settleMs: 0, autoPrepare: false, maxIterations: 4 },
  });
  assert.equal(result.answer, "结果是 13");
  assert.equal(result.readBack, true);
  assert.equal(result.verified, true);
  assert.equal(responses.length, 0);
  assert.ok(requests[1]?.messages.some((message) =>
    message.role === "assistant" && message.replay?.reasoningContent === "先猜一个"));
});

test('数值声明后重复同一算式可以识别，括号结论不同则不通过', () => {
  const stack = { text: '408' };
  assert.equal(assessConsistency('读回栈顶为 **408**（12×34=408），原值保留。', { stack }).verified, true);
  assert.equal(assessConsistency('结果为 408（12×34=409）', { stack }).verified, false);
});

test("本轮数值声明必须全部一致，未能识别的后续结论不得沿用前一个值", () => {
  const evidence = { stack: { text: "5" } };
  for (const answer of ["结果为5，最终答案应为6。", "结果为5。\n6", "读回 5，另一个值 X+1", "2+3=6=5",
    "Result is 5, the final value should be 8.", "结果为5，最终答案为6。", "最终结果为6，本次结果为5。"]) {
    assert.equal(assessConsistency(answer, evidence).verified, false, answer);
  }
  assert.equal(assessConsistency("结果为5，最终答案为6。", evidence).mismatch, true);
  assert.equal(assessConsistency("结果为5，最终答案为10/2。", evidence).verified, true);
  assert.equal(assessConsistency("旧结果为6，答案为5。", evidence).verified, true);
  assert.equal(assessConsistency("2+3 = 5\n结果为5。", evidence).verified, true);
  assert.equal(assessConsistency("2+3 = 5。", evidence).verified, true);
});
