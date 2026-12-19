import assert from "node:assert/strict";
import { test } from "node:test";

import { parseDisplayHeader, prepareCalculator } from "../src/calculator-state.js";
import type { MCPToolHandle } from "../src/mcp-client.js";

test("解析头栏中的模式、角度、进制与精确状态", () => {
  assert.equal(parseDisplayHeader("CALCULATOR MODES\nOperating Mode").mode, undefined);
  assert.equal(parseDisplayHeader("RAD MATRIX MENU").mode, undefined);
  assert.equal(parseDisplayHeader("RAD XYZ DEC C= 'X'").exact, true);
  assert.deepEqual(parseDisplayHeader("RAD XYZ DEC R= 'X'\n{HOME}"), {
    mode: "RPN", angle: "RAD", base: "DEC", exact: true,
  });
  assert.deepEqual(parseDisplayHeader("RAD XYZ HEX R~ 'X' ALG\n{HOME}"), {
    mode: "ALG", angle: "RAD", base: "HEX", exact: false,
  });
  assert.deepEqual(parseDisplayHeader("DEG XYZ BIN = 'X'"), {
    mode: "RPN", angle: "DEG", base: "BIN", exact: undefined,
  });
});

test("prepareCalculator 只释放按键并读回空栈、模式和角度", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const mcp: MCPToolHandle = {
    listTools: async () => [],
    callTool: async (name, args) => {
      calls.push({ name, args });
      if (name === "read_display_text") {
        return { available: true, text: "RAD XYZ DEC R= 'X'\n{HOME}\n1:\nF1: EDIT | F2: VIEW | F3: STACK | F4: RCL | F5: PURGE | F6: CLEAR" };
      }
      if (name === "get_status") return { stackDepth: 0, shutdown: false };
      return {};
    },
    close: async () => {},
  };
  const state = await prepareCalculator(mcp);
  assert.deepEqual(calls.map(call => call.name), ['cancel', 'read_display_text', 'get_status']);
  assert.equal(state.cleared, false);
  assert.equal(state.shutdown, false);
  assert.equal(state.stackDepth, 0);
  assert.equal(state.mode, "RPN");
  assert.equal(state.base, "DEC");
  assert.equal(state.angle, "RAD");
  assert.equal(state.exact, true);
  assert.match(state.displayText ?? "", /F6: CLEAR/);
});

test("默认 prepareCalculator 只释放按键并读状态，不按清栈键", async () => {
  const calls: string[] = [];
  const mcp: MCPToolHandle = {
    listTools: async () => [],
    callTool: async (name) => {
      calls.push(name);
      if (name === "read_display_text") return { available: true, text: "RAD\n1: 13" };
      if (name === "get_status") return { stackDepth: 1 };
      return {};
    },
    close: async () => {},
  };
  const state = await prepareCalculator(mcp);
  assert.deepEqual(calls, ["cancel", "read_display_text", "get_status"]);
  assert.equal(state.cleared, false);
  assert.equal(state.stackDepth, 1);
});
