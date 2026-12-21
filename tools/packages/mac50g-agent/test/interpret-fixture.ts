import type { LLMResponse } from '../src/providers/provider.js';

// 单目标回放只提供本轮原文。检索、授权和设备操作仍走实际执行路径。
export function interpretation(source: string, route: 'calculator' | 'manual' = 'calculator'): LLMResponse {
  const goal = route === 'manual' ? '查阅使用手册' : '操作计算器';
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
