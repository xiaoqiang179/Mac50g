import assert from "node:assert/strict";
import { test } from "node:test";

import { parseDisplayHeader, prepareCalculator, userAskedToClearStack } from "../src/calculator-state.js";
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

test("prepareCalculator 释放按键、回主界面清栈并读回状态", async () => {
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
  const waits: number[] = [];
  const state = await prepareCalculator(mcp, {
    settleMs: 120,
    clearStack: true,
    wait: async (ms) => { waits.push(ms); },
  });
  assert.deepEqual(calls.map((call) => call.name), [
    "cancel",
    "press_keys", "press_keys",
    "hold_key", "press_keys", "hold_key",
    "read_display_text", "get_status",
  ]);
  assert.deepEqual(calls[1]?.args, { keys: ["on"] });
  assert.deepEqual(calls[3]?.args, { key: "rightShift", down: true });
  assert.deepEqual(calls[4]?.args, { keys: ["backspace"] });
  assert.deepEqual(calls[5]?.args, { key: "rightShift", down: false });
  assert.equal(waits.length, 4);
  assert.equal(state.cleared, true);
  assert.equal(state.shutdown, false);
  assert.equal(state.stackDepth, 0);
  assert.equal(state.mode, "RPN");
  assert.equal(state.base, "DEC");
  assert.equal(state.angle, "RAD");
  assert.equal(state.exact, true);
  assert.match(state.displayText ?? "", /F6: CLEAR/);
});

test("prepareCalculator 在栈未清空时报告 cleared=false", async () => {
  const mcp: MCPToolHandle = {
    listTools: async () => [],
    callTool: async (name) => {
      if (name === "read_display_text") return { available: true, text: "RAD XYZ DEC R= 'X'\n1: 3" };
      if (name === "get_status") return { stackDepth: 1 };
      return {};
    },
    close: async () => {},
  };
  const state = await prepareCalculator(mcp, { settleMs: 0, clearStack: true });
  assert.equal(state.cleared, false);
  assert.equal(state.stackDepth, 1);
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
  const state = await prepareCalculator(mcp, { settleMs: 50 });
  assert.deepEqual(calls, ["cancel", "read_display_text", "get_status"]);
  assert.equal(state.cleared, false);
  assert.equal(state.stackDepth, 1);
});

test("只有明确要求才允许清栈", () => {
  assert.equal(userAskedToClearStack("请清空栈"), true);
  assert.equal(userAskedToClearStack("重新开始计算"), true);
  assert.equal(userAskedToClearStack("clear the stack"), true);
  assert.equal(userAskedToClearStack("计算 12×34"), false);
  assert.equal(userAskedToClearStack("如何清空栈"), false);
  assert.equal(userAskedToClearStack("清除错误"), false);
});
