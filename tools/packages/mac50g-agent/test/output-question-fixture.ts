// 复现本机对话中首轮只给“结果”做了假设依赖、输出对象仍待确认的情况。
// 后两次响应是独立脚本，不是供应商的实测答复。
import type { LLMResponse } from '../src/providers/provider.js';

export const original = '生成一个随机 10*10矩阵并计算器行列式，然后打印出来';
export const answer = '打印原矩阵，结果到打印机';
export const question = '只打印行列式还是也打印原矩阵？屏幕显示还是发送到打印机？';
export function tool(name: string, args: Record<string, unknown>): LLMResponse {
  return { kind: 'tool_calls', calls: [{ id: name, name, arguments: args }] };
}
export function askOutput(effect = '然后打印出来', constraint?: string) {
  return tool('interpret_request', {
    route: 'clarify', goals: [
      { source: '生成一个随机 10*10矩阵', goal: '新建随机矩阵', terms: ['RANM'], dependsOn: [] },
      { source: '并计算器行列式' + (constraint ? '，' + constraint : ''), goal: '计算行列式', terms: ['DET'], dependsOn: [1] },
      { source: effect, goal: '打印输出，待用户指定对象', terms: ['print'], dependsOn: [2] },
    ], entities: [
      { goal: 1, role: '矩阵维度', source: '10*10' }, { goal: 1, role: '矩阵元素性质', source: '随机' },
      { goal: 2, role: '所需计算量', source: '行列式' }, { goal: 3, role: '输出动作', source: '打印' },
    ], questions: [{ goal: 3, roles: ['打印对象', '输出方式'], question }], constraints: constraint ? [constraint] : [],
  });
}
export function selectOutput(source = '原矩阵，结果') {
  return tool('resolve_request', {
    action: 'continue', bindings: [{ entity: 1, role: 'shape', goal: 1 }],
    answers: [
      { goal: 3, role: '打印对象', source }, { goal: 3, role: '输出方式', source: '打印机' },
    ],
  });
}
export function proposeOutput(targets = ['input', 'result']) {
  return tool('execute_plan', { steps: [
    { action: 'RANM', rows: 10, cols: 10 }, { action: 'DET', source: 'previous' },
    { action: 'PR1', targets },
  ] });
}

// 单轮回归只保留原话和模型给出的结构化提案，不依赖手册、对话文件或远端服务。
export const singleIntent = '生成随机 10*10方阵并计算器行列式，最后打印到打印机，需要打印矩阵本身和行列式的结果';
export function singleInterpretation() {
  return tool('interpret_request', {
    route: 'calculator', goals: [
      { source: '生成随机 10*10方阵', goal: '在计算器上生成一个 10×10 的随机方阵',
        terms: ['RANM', 'random matrix', 'matrix', 'MAKE', 'CREATE'], dependsOn: [] },
      { source: '并计算器行列式', goal: '计算所生成方阵的行列式', terms: ['DET', 'determinant', 'matrix'], dependsOn: [1] },
      { source: '最后打印到打印机，需要打印矩阵本身和行列式的结果', goal: '将矩阵本身与行列式结果一并打印到打印机',
        terms: ['print', 'printer', 'matrix', 'determinant', 'PR1'], dependsOn: [1, 2] },
    ], entities: [
      { role: '待生成的矩阵', source: '随机 10*10方阵', goal: 1 },
      { role: '方阵尺寸', source: '10*10', goal: 1 },
      { role: '行列式运算对象', source: '计算器行列式', goal: 2 },
      { role: '打印内容', source: '矩阵本身和行列式的结果', goal: 3 },
      { role: '输出设备', source: '打印机', goal: 3 },
    ], constraints: ['需要打印矩阵本身和行列式的结果'],
  });
}

export function singlePlan(targets = ['input', 'result']) {
  return tool('execute_plan', {
    steps: [
      { action: 'RANM', rows: 10, cols: 10 }, { action: 'DET', source: 'previous' },
      { action: 'PR1', targets },
    ],
    bindings: [{ entity: 2, goal: 1, role: 'rows' }, { entity: 2, goal: 1, role: 'cols' }],
  });
}
