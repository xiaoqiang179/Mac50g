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

  const empty = assessConsistency("13", {});
  assert.equal(empty.readBack, false);
  assert.equal(empty.verified, false);
});

test("答复与读回不一致时回喂一次，修正后才标 verified", async () => {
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
    { kind: "final", text: "结果是 12" },
    { kind: "final", text: "结果是 13" },
  ];
  const provider: LLMProvider = {
    name: "fake",
    listModels: async () => [],
    complete: async () => responses.shift() ?? { kind: "final", text: "没有了" },
  };
  const result = await runAgent({
    provider,
    mcp,
    intent: "计算",
    options: { settleMs: 0, autoPrepare: false, maxIterations: 4 },
  });
  assert.equal(result.answer, "结果是 13");
  assert.equal(result.readBack, true);
  assert.equal(result.verified, true);
  assert.equal(responses.length, 0);
});
