import { existsSync } from 'node:fs'
import type { ManualSearchResult } from './assistant.js'
import type { MCPToolHandle } from './mcp-client.js'
import type { AgentEvent } from './events.js'
import type {
  ContentPart,
  ConversationMessage,
  LLMProvider,
  MCPToolInfo,
} from './providers/provider.js'
import { loadSkill, listSkills, resolveSkillsDir } from './skills.js'
import { enrichStackResult } from './stack-formula.js'
import { buildSystemPrompt } from './system-prompt.js'
import { extractKeys, readBack } from './verify.js'

export interface AgentOptions {
  maxIterations?: number;
  settleMs?: number;
  /** 是否开启思考/推理模式。 */
  thinking?: boolean;
  /** 是否把截图喂给模型（视觉/多模态模型）。开启后 read_display 结果以图片注入。 */
  vision?: boolean;
  /** HP 50g 章节技能目录；缺省由 resolveSkillsDir() 推导（MAC50G_SKILLS_DIR / 仓库根）。 */
  skillsDir?: string;
}

export interface AgentResult {
  answer: string;
  keys: string[];
  displayText?: string;
  stack?: { objectType?: string; text?: string };
  verified: boolean;
  toolCallCount: number;
}

export interface AgentParams {
  provider: LLMProvider;
  mcp: MCPToolHandle;
  intent: string;
  options?: AgentOptions;
  onEvent?: (event: AgentEvent) => void;
  lookupManual?: (query: string) => Promise<ManualSearchResult>;
}

// 文本模型无法理解截图，`read_display`（返回 pixels/png）只对多模态模型有意义。
// vision=false 时从 LLM 工具面剔除 read_display，只留 read_display_text（确定性字形
// 读屏），从源头避免模型调用截图工具后拿到无法使用的 base64 图；vision=true 时保留
// read_display，且其返回的 pngBase64 会转成图片内容块直接交给模型“看屏”。
function filterLLMTools(tools: MCPToolInfo[], vision: boolean): MCPToolInfo[] {
  return vision
    ? tools
    : tools.filter((tool) => tool.name !== 'read_display');
}

// 把 read_display 的返回转成可直接喂给视觉模型的内容块：优先取 pngBase64 作为图片，
// 缺失时回退为文本（把 JSON 原样给模型）。
export function readDisplayContent(result: unknown): ContentPart[] {
  const png = (result as { pngBase64?: string } | null)?.pngBase64;
  if (png) {
    return [{ type: 'image', mediaType: 'image/png', data: png }];
  }
  return [{ type: 'text', text: stringify(result) }];
}

// LLM 工具循环 + 读回验证回环：启动即取工具表与键名注入系统提示，逐轮执行
// 模型产出的工具调用，读回屏幕/栈结果，最终返回答案与可验证证据。可选 onEvent
// 回调把进度（状态、工具调用、思考增量、答复增量、读回证据）逐步发布给网页 SSE
// 前端，实现实时思考过程与答复的流式展示。
export async function runAgent(params: AgentParams): Promise<AgentResult> {
  const onEvent = params.onEvent;
  const options: Required<Omit<AgentOptions, "skillsDir">> & { skillsDir?: string } = {
    maxIterations: params.options?.maxIterations ?? 100,
    settleMs: params.options?.settleMs ?? 400,
    thinking: params.options?.thinking ?? false,
    vision: params.options?.vision ?? false,
    skillsDir: params.options?.skillsDir,
  };

  onEvent?.({ type: 'status', message: '正在连接计算器控制接口…' });
  const tools: MCPToolInfo[] = await params.mcp.listTools();
  const llmTools = filterLLMTools(tools, options.vision);

  // HP 50g 章节技能：只在技能目录存在时暴露 list/load 两个本地工具，让模型按需
  // 加载当前章节，避免把所有章节一次性塞进上下文。
  const skillsDir = params.options?.skillsDir ?? resolveSkillsDir();
  const skillsEnabled = existsSync(skillsDir);
  const skillsCatalog = skillsEnabled ? await listSkills(skillsDir) : [];
  const skillTools: MCPToolInfo[] = [];
  if (skillsEnabled) {
    skillTools.push({
      name: 'list_hp50g_skills',
      description:
        '列出可用的 HP 50g 章节技能（名称+简介）。先调用它了解有哪些按章节组织的知识，' +
        '再按需用 load_hp50g_skill 只加载当前需要的那一章。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    });
    skillTools.push({
      name: 'load_hp50g_skill',
      description:
        '加载指定名称的 HP 50g 章节技能正文（含该章的入口菜单、按键序列与验证方式）。' +
        'name 取 list_hp50g_skills 返回的名称；一次只加载当前章节，避免上下文过大。',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    });
  }
  if (params.lookupManual) {
    skillTools.push({
      name: 'search_hp50g_manual',
      description: '通过 SQLite 查找 HP 50g 的操作步骤、菜单名和读回方法。可按当前界面、RPN/ALG 和命令名补查。',
      inputSchema: {
        type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false,
      },
    });
  }
  const allLlmTools = [...llmTools, ...skillTools];

  const capabilities = await params.mcp.callTool('get_capabilities', {});
  const system = buildSystemPrompt(capabilities, allLlmTools, options.vision);

  const messages: ConversationMessage[] = [
    { role: 'user', content: params.intent },
  ];
  const keys: string[] = [];
  let toolCallCount = 0;
  if (params.lookupManual) {
    const id = 'operation-manual-search';
    const name = 'search_hp50g_manual';
    const args = { query: params.intent };
    toolCallCount += 1;
    onEvent?.({ type: 'tool_start', id, name, args });
    try {
      const result = await params.lookupManual(params.intent);
      onEvent?.({ type: 'tool_result', id, name, args, result });
      if (result.results.length) {
        messages[0] = { role: 'user', content: `${params.intent}\n\nSQLite 操作手册片段\n${stringify(result.results)}` };
      }
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : String(cause);
      onEvent?.({ type: 'tool_result', id, name, args, error });
    }
  }

  for (let iteration = 0; iteration < options.maxIterations; iteration++) {
    onEvent?.({ type: 'status', message: '正在思考…' });
    const response = await params.provider.complete({
      system,
      messages,
      tools: allLlmTools,
      thinking: options.thinking,
      callbacks: {
        onReasoningDelta: (text) => onEvent?.({ type: 'reasoning_delta', text }),
        onTextDelta: (text) => onEvent?.({ type: 'answer_delta', text }),
      },
    });

    if (response.kind === 'final') {
      onEvent?.({ type: 'status', message: '正在读回屏幕与栈…' });
      const evidence = await readBack(params.mcp, options.settleMs, onEvent);
      onEvent?.({
        type: 'evidence',
        displayText: evidence.displayText,
        stack: evidence.stack,
        verified: evidence.verified,
      });
      return {
        answer: response.text,
        keys,
        displayText: evidence.displayText,
        stack: evidence.stack,
        verified: evidence.verified,
        toolCallCount,
      };
    }

    messages.push({ role: 'assistant', content: '', toolCalls: response.calls });
    for (const call of response.calls) {
      toolCallCount += 1;
      onEvent?.({ type: 'tool_start', id: call.id, name: call.name, args: call.arguments });
      // 单次工具调用失败不应中断整轮：把错误作为 tool_result 回喂给模型，让它
      // 在下一轮据错误纠正参数（例如模型给 read_display_text 误传了 level）。
      let result: unknown;
      let error: string | undefined;
      try {
        if (call.name === 'search_hp50g_manual' && params.lookupManual) {
          const query = call.arguments.query;
          if (typeof query !== 'string' || !query.trim()) throw new Error('手册查询需要非空 query');
          result = await params.lookupManual(query);
        } else if (call.name === 'list_hp50g_skills' && skillsEnabled) {
          result = { skills: skillsCatalog };
        } else if (call.name === 'load_hp50g_skill' && skillsEnabled) {
          const name = String(call.arguments?.name ?? '');
          const skill = await loadSkill(skillsDir, name);
          result = skill ?? { error: `未找到技能 ${name || '(空)'}` };
        } else {
          result = await params.mcp.callTool(call.name, call.arguments);
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      // 代数对象由 agent 侧确定性还原成公式后再交给模型，避免模型从像素猜公式。
      if (!error && call.name === 'read_stack') {
        result = enrichStackResult(result);
      }
      onEvent?.({ type: 'tool_result', id: call.id, name: call.name, args: call.arguments, result, error });
      const content: string | ContentPart[] = error
        ? `工具调用失败：${error}`
        : call.name === 'read_display' && options.vision
          ? readDisplayContent(result)
          : stringify(result);
      messages.push({
        role: 'tool_result',
        toolCallId: call.id,
        name: call.name,
        content,
      });
      if (call.name === 'press_keys' && !error) {
        keys.push(...extractKeys(call.arguments));
      } else if (call.name === 'hold_key' && !error) {
        // 把按住/释放也记入按键序列（如 leftShift↓ / leftShift↑），便于报告和弦。
        const key = String(call.arguments?.key ?? '');
        if (key) {
          keys.push(`${key}${call.arguments?.down === true ? '↓' : '↑'}`);
        }
      }
    }
  }

  throw new Error(`超过最大迭代次数（${options.maxIterations}）`);
}

function stringify(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  return JSON.stringify(value);
}
