import { isAbortError, isTimeoutReason, RunStopped } from './abort.js';
import type { AgentParams, AgentResult } from './agent.js';
import type { Checkpoint } from './checkpoint.js';
import { createExecution } from './execution.js';
import { localAnswer } from './recap.js';
import { readBack } from './verify.js';

// 只在用户显式要求恢复、持锁且检查点匹配时调用。用原题重新验参，执行器还会逐字节核对矩阵。
export async function resumeMatrix(params: AgentParams & { checkpoint: Checkpoint }): Promise<AgentResult> {
  const { checkpoint, signal, onEvent } = params;
  const intent = checkpoint.snapshot().intent;
  const saved = checkpoint.takeContinuation();
  if (!saved) return localAnswer('没有可继续的步骤。');
  const keys: string[] = [];
  try {
    const mcp = checkpoint.wrap(params.mcp);
    const tools = await mcp.listTools(signal);
    const execution = createExecution({ ...params, intent, mcp }, tools, keys, saved);
    const plan = await execution.execute({
      id: 'resume', name: 'execute_plan', arguments: { steps: [saved.next] },
    }, 0) as { completed: { result?: string }[] };
    const evidence = await readBack(mcp, 0, onEvent, signal);
    const verdict = execution.assess(plan.completed[0]?.result ?? '', evidence);
    checkpoint.finish(verdict.verified);
    onEvent?.({ type: 'evidence', ...evidence, ...verdict });
    params.log?.write('evidence', { ...evidence, ...verdict });
    return { ...evidence, ...verdict, keys, toolCallCount: 1 };
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw new RunStopped('续算已停止，请先核对现场。', isTimeoutReason(signal?.reason) ? 'timeout' : 'cancelled', keys);
    }
    return { ...localAnswer('续算中断，请先核对现场，勿重发。'), keys, status: 'failed', toolCallCount: 1 };
  }
}
