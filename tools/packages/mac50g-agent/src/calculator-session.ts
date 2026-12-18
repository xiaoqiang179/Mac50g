import type { MCPToolHandle } from "./mcp-client.js";

interface LockResult {
  token?: unknown;
}

/**
 * 一次计算器任务对宿主输入锁的所有权。
 * 只有拿到 token 的会话会在结束时 cancel 并 unlock；锁定失败不会解开别人的锁。
 */
export class CalculatorSession {
  private token?: string;

  constructor(private readonly mcp: MCPToolHandle) {}

  get acquired(): boolean {
    return this.token !== undefined;
  }

  async lock(ttlMs: number, signal?: AbortSignal): Promise<void> {
    const result = await this.mcp.callTool("lock_input", { ttlMs }, signal) as LockResult;
    if (typeof result?.token !== "string" || !result.token) {
      throw new Error("lock_input 没有返回 token");
    }
    this.token = result.token;
  }

  async close(): Promise<void> {
    const token = this.token;
    if (!token) return;
    this.token = undefined;
    try {
      await this.mcp.callTool("cancel", {});
    } catch {
      // 结束时释放 AI 按键失败不能挡住解锁。
    }
    try {
      await this.mcp.callTool("unlock_input", { token });
    } catch {
      // 解锁失败留给宿主 TTL。
    }
  }
}
