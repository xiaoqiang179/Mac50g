import { homedir } from "node:os";
import { join } from "node:path";

// The default Unix domain socket path for the Mac50g control service must
// match DEFAULT_SOCKET in script/mac50g-control.
export const DEFAULT_SOCKET_PATH = join(
  homedir(),
  "Library",
  "Application Support",
  "com.sunyongqiang.Mac50g",
  "control.sock",
);

// Host tools allowlisted by CalculatorControlService.swift.
export const TOOL_NAMES = [
  "get_capabilities",
  "get_status",
  "press_keys",
  "hold_key",
  "read_display",
  "read_display_text",
  "read_stack",
  "read_stack_snapshot",
  "read_printer",
  "cancel",
  "lock_input",
  "unlock_input",
] as const;

// The 51 authoritative HP50gKey.rawValue names match get_capabilities().keys
// and follow HP50gKey.allCases order.
export const HP50G_KEYS = [
  "soft1",
  "soft2",
  "soft3",
  "soft4",
  "soft5",
  "soft6",
  "apps",
  "mode",
  "toolbox",
  "variables",
  "store",
  "next",
  "history",
  "evaluate",
  "quote",
  "symbolic",
  "backspace",
  "power",
  "squareRoot",
  "sine",
  "cosine",
  "tangent",
  "exponent",
  "negate",
  "variable",
  "reciprocal",
  "alpha",
  "leftShift",
  "rightShift",
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "decimal",
  "enter",
  "add",
  "subtract",
  "multiply",
  "divide",
  "space",
  "right",
  "down",
  "left",
  "up",
  "on",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];
export type HP50gKeyName = (typeof HP50G_KEYS)[number];

export function isHP50gKeyName(value: string): value is HP50gKeyName {
  return (HP50G_KEYS as readonly string[]).includes(value);
}
