import { readInterpretation } from '../src/planning/intent.js';
import type { LLMResponse } from '../src/providers/provider.js';

// 单目标回放只提供本轮原文。检索、授权和设备操作仍走实际执行路径。
export function interpretation(source: string, route: 'calculator' | 'manual' | 'tutor' = 'calculator'): LLMResponse {
  const goal = { manual: '查阅使用手册', tutor: '跟练', calculator: '操作计算器' }[route];
  return {
    kind: 'tool_calls',
    calls: [{
      id: 'intent', name: 'interpret_request',
      arguments: {
        route,
        goals: [{ source, goal, terms: [], dependsOn: [] }],
        entities: [],
        constraints: [],
      },
    }],
  };
}

// 手册问答模块仅做独立回归，不经过面向用户的入口。
export function manualFacts(source: string) {
  return readInterpretation(interpretation(source, 'manual'), source)!;
}
