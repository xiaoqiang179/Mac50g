import assert from "node:assert/strict";
import { test } from "node:test";

import { createProvider } from "../src/providers/factory.js";

test("createProvider supports deepseek, openai, and claude", () => {
  assert.equal(createProvider("deepseek", { apiKey: "x" }).name, "deepseek");
  assert.equal(createProvider("openai", { apiKey: "x" }).name, "openai");
  assert.equal(createProvider("claude", { apiKey: "x" }).name, "claude");
});

test("A failed model list preserves the HTTP status without copying provider text into a host diagnostic", async () => {
  const provider = createProvider("openai", {
    apiKey: "mock", fetch: async () => new Response("private body", { status: 403 }),
  });
  await assert.rejects(provider.listModels(), { status: 403, message: "Could not load the model list (HTTP 403)." });
});
