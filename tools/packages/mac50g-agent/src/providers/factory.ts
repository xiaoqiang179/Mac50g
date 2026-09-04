import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { ClaudeProvider } from "./claude.js";
import { OpenAIProvider } from "./openai.js";
import type { LLMProvider } from "./provider.js";

// 按供应商名构造 LLM provider。deepseek 使用 OpenAI 兼容格式与官方端点，
// 复用 OpenAIProvider；apiKey/model/baseURL 均可由调用方覆盖。
export type ProviderName = "claude" | "openai" | "deepseek";

export interface ProviderOptions {
  apiKey: string;
  model?: string;
  baseURL?: string;
}

export function createProvider(
  name: ProviderName,
  options: ProviderOptions,
): LLMProvider {
  if (name === "claude") {
    return new ClaudeProvider(
      new Anthropic({ apiKey: options.apiKey, baseURL: options.baseURL }),
      options.model ?? "claude-3-5-sonnet-latest",
    );
  }
  if (name === "openai") {
    return new OpenAIProvider(
      new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL }),
      options.model ?? "gpt-4o",
    );
  }
  return new OpenAIProvider(
    new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.baseURL ?? "https://api.deepseek.com",
    }),
    options.model ?? "deepseek-chat",
    "deepseek",
  );
}
