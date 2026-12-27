import assert from "node:assert/strict";
import { test } from "node:test";

import { parseDisplayHeader } from "../src/calculator-state.js";

test("Recognize the 50g gradian annunciator only in the status line", () => {
  assert.deepEqual(parseDisplayHeader("GRD XYZ DEC R= 'X'\n{HOME}"), {
    mode: "RPN", angle: "GRAD", base: "DEC", exact: true,
  });
  assert.equal(parseDisplayHeader("GRD XYZ HEX R= 'X' ALG").mode, "ALG");
  assert.equal(parseDisplayHeader("GRAD XYZ HEX R= 'X' ALG").angle, "GRAD");
  assert.equal(parseDisplayHeader("CALCULATOR MODES\nGRD XYZ DEC").angle, undefined);
  assert.equal(parseDisplayHeader("GRD").mode, undefined);
});

test("Parse mode, angle units, radix, and exactness from the display header", () => {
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
