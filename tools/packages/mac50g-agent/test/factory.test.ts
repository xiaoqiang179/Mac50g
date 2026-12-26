import assert from "node:assert/strict";
import { test } from "node:test";

import { createProvider } from "../src/providers/factory.js";

test("createProvider supports deepseek, openai, and claude", () => {
  assert.equal(createProvider("deepseek", { apiKey: "x" }).name, "deepseek");
  assert.equal(createProvider("openai", { apiKey: "x" }).name, "openai");
  assert.equal(createProvider("claude", { apiKey: "x" }).name, "claude");
});
