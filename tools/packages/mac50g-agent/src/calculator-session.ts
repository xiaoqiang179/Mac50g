import { abortable, throwIfAborted } from "./abort.js";
import type { MCPToolHandle } from "./mcp-client.js";

interface LockResult {
  token?: unknown;
}

const inputTools = new Set(["press_keys", "hold_key", "cancel"]);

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

  /** 仅在模型参数校验后附加本次锁令牌，不修改事件和日志引用的原始参数。 */
  get tools(): MCPToolHandle {
    const token = this.token;
    if (!token) throw new Error("计算器会话尚未锁定");
    return {
      listTools: signal => this.mcp.listTools(signal),
      callTool: async (name, args, signal) => {
        throwIfAborted(signal);
        if (this.token !== token) throw new Error("计算器会话已结束");
        if (name === "lock_input" || name === "unlock_input") throw new Error("不能通过工具管理输入锁");
        const result = await this.mcp.callTool(name, inputTools.has(name) ? { ...args, token } : args, signal);
        if (name === "cancel" && (result as { ok?: boolean } | undefined)?.ok === false) {
          throw new Error("计算器会话已过期");
        }
        return result;
      },
      close: async () => {
        if (this.token === token) await this.close();
      },
    };
  }

  async lock(ttlMs: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    // 不带 signal 发出 lock_input，避免宿主已落锁但 SDK 因 abort 丢掉响应里的 token。
    const pending = this.mcp.callTool("lock_input", { ttlMs }) as Promise<LockResult>;
    let result: LockResult;
    try {
      result = await abortable(pending, signal);
    } catch (error) {
      // 已经发出到宿主的锁定请求若迟到返回 token，必须立刻释放，不能等 TTL。
      void pending.then((late) => {
        if (typeof late?.token === "string" && late.token) {
          void this.mcp.callTool("unlock_input", { token: late.token }).catch(() => {});
        }
      }, () => {});
      throw error;
    }
    if (typeof result?.token !== "string" || !result.token) {
      throw new Error("lock_input 没有返回 token");
    }
    this.token = result.token;
    throwIfAborted(signal);
  }

  async close(): Promise<void> {
    const token = this.token;
    if (!token) return;
    this.token = undefined;
    try {
      // 带 token 校验归属：TTL 过期后旧任务不得取消新持有者的按键。
      await this.mcp.callTool("cancel", { token });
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
