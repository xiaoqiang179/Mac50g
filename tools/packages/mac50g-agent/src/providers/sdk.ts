import { jsonSchema, streamText, type LanguageModel, type ToolSet } from 'ai';
import { z } from 'zod';
import { throwIfAborted } from '../abort.js';
import type { ProviderName } from './factory.js';
import type { LLMProvider, LLMResponse, MCPToolInfo } from './provider.js';
import { modelMessages } from './messages.js';

type Request = Parameters<LLMProvider['complete']>[0];

type ModelSettings = Pick<Parameters<typeof streamText>[0], 'maxOutputTokens' | 'providerOptions'>;

function modelSettings(name: ProviderName, thinking?: boolean): ModelSettings {
  if (name === 'claude') {
    // Anthropic 适配器会把思考预算加到输出上限，总预算为 8192 或 4096。
    return {
      maxOutputTokens: thinking ? 6144 : 4096,
      providerOptions: { anthropic: {
        thinking: thinking ? { type: 'enabled', budgetTokens: 2048 } : { type: 'disabled' },
      } },
    };
  }
  if (name === 'deepseek' && thinking !== undefined) {
    return { providerOptions: { deepseek: { thinking: { type: thinking ? 'enabled' : 'disabled' } } } };
  }
  return thinking ? { providerOptions: { openai: { reasoningEffort: 'medium' } } } : {};
}

// 只声明可选工具，不提供 execute。执行权始终由本地串行循环持有。
function declarations(tools: MCPToolInfo[]): ToolSet {
  return Object.fromEntries(tools.map(tool => [tool.name, {
    description: tool.description,
    inputSchema: jsonSchema(tool.inputSchema ?? { type: 'object', properties: {} }),
  }]));
}

const argumentsObject = z.record(z.string(), z.unknown());
const providerFailure = z.object({ message: z.string().trim().min(1) });

function streamError(error: unknown): Error {
  if (error instanceof Error) return error;
  // 流中错误可能是普通对象。仅提取消息，不将请求参数或完整对象带入日志。
  const parsed = providerFailure.safeParse(typeof error === 'string' ? { message: error } : error);
  return new Error(parsed.success ? parsed.data.message : '模型响应流发生错误');
}

export async function streamCompletion(
  model: LanguageModel, name: ProviderName, request: Request,
): Promise<LLMResponse> {
  throwIfAborted(request.signal);
  const result = streamText({
    model,
    system: request.system,
    messages: modelMessages(request.messages, name),
    tools: declarations(request.tools),
    abortSignal: request.signal,
    maxRetries: 0,
    ...modelSettings(name, request.thinking),
    onError: () => {}, // 由下方流统一抛出，避免 SDK 默认打印请求上下文。
  });

  for await (const part of result.fullStream) {
    if (part.type === 'error') throw streamError(part.error);
    if (part.type === 'abort') throwIfAborted(request.signal);
    if (part.type === 'reasoning-delta') request.callbacks?.onReasoningDelta?.(part.text);
    if (part.type === 'text-delta') request.callbacks?.onTextDelta?.(part.text);
  }
  throwIfAborted(request.signal);
  const reason = await result.finishReason;
  if (reason === 'length') throw new Error('模型输出被长度限制截断，本轮没有完整的工具调用或答复');
  if (reason === 'error' || reason === 'content-filter') throw new Error('模型未能完成本轮答复');

  const calls = (await result.toolCalls).map(call => {
    if (call.invalid) throw new Error(`模型返回了无效的工具调用：${call.toolName}`);
    return { id: call.toolCallId, name: call.toolName, arguments: argumentsObject.parse(call.input) };
  });
  const response: LLMResponse = calls.length
    ? { kind: 'tool_calls', calls }
    : { kind: 'final', text: await result.text };

  const { inputTokens, outputTokens } = await result.usage;
  if (inputTokens !== undefined || outputTokens !== undefined) response.usage = { inputTokens, outputTokens };

  if (name === 'claude' && calls.length) {
    // SDK 保留思考签名、隐藏块和工具顺序，下一轮原样带回。
    const assistant = (await result.response).messages.find(message => message.role === 'assistant');
    if (assistant) response.replay = { assistant };
  } else if (name !== 'claude') {
    const reasoningContent = await result.reasoningText;
    if (reasoningContent) response.replay = { reasoningContent };
  }
  return response;
}
