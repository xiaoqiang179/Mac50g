import { setImmediate as nextTurn } from "node:timers/promises";
import { abortable, bindTimeoutSignal, throwIfAborted } from "./abort.js";
import { DEFAULT_LOCK_TTL_MS, MAX_LOCK_TTL_MS } from "./limits.js";
import type { MCPToolHandle } from "./mcp-client.js";

interface LockResult {
  token?: unknown;
  locked?: unknown;
  ok?: unknown;
  ttlMs?: unknown;
  inputStopped?: unknown;
}

interface Lease {
  token: string;
  until: number;
  closing: AbortController;
  signal?: AbortSignal;
}

export interface SessionRelease {
  cancelled: boolean;
  unlocked: boolean;
}

// The snapshot token detects when our lock expired and another client acquired a new one.
const ownedTools = new Set(["press_keys", "hold_key", "cancel", "read_stack_snapshot"]);

function granted(result: LockResult | undefined): result is LockResult & { token: string } {
  return typeof result?.token === "string" && !!result.token.trim() &&
    (result.ok === undefined || result.ok === true) && (result.locked === undefined || result.locked === true);
}

/** A locked handle lasts for one lease. Closing and reacquiring the lock invalidates it. */
export class CalculatorSession {
  private waiting?: AbortController;
  private lease?: Lease;
  private releasing?: Promise<SessionRelease>;

  constructor(private readonly mcp: MCPToolHandle, private readonly options: { stopInputOnRelease?: boolean } = {}) {}

  get acquired(): boolean {
    return !!this.lease && !this.lease.closing.signal.aborted && performance.now() < this.lease.until;
  }

  get tools(): MCPToolHandle {
    const lease = this.lease;
    if (!lease) throw new Error("The calculator session does not hold the input lock");
    const invoke = async <T>(call: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal, method?: string) => {
      if (this.lease !== lease) throw new Error("The calculator session has ended");
      const remaining = lease.until - performance.now();
      if (remaining <= 0 || lease.closing.signal.aborted) throw new Error("The calculator session has expired");
      // Abort pending calls so late receipts cannot reach a new session. Allow
      // explicit key release after cancellation.
      const signals = [lease.closing.signal];
      if (signal) signals.push(signal);
      if (method !== "cancel" && lease.signal) signals.push(lease.signal);
      const bound = bindTimeoutSignal(AbortSignal.any(signals), Math.ceil(remaining));
      try {
        throwIfAborted(bound.signal);
        const pending = call(bound.signal!);
        let result: T;
        try {
          result = await abortable(pending, bound.signal);
          throwIfAborted(bound.signal);
        } catch (error) {
          if (method !== "press_keys" || !bound.signal?.aborted) throw error;
          // A partial receipt may race cancellation. Let this turn's wrapper process it without waiting for
          // a disconnected request.
          const settled = await Promise.race([pending, nextTurn(undefined)]);
          if (this.lease !== lease || lease.closing.signal.aborted || settled === undefined ||
              (settled as { cancelled?: boolean } | null)?.cancelled !== true) throw error;
          result = settled;
        }
        if (performance.now() >= lease.until) throw new Error("The calculator session has expired");
        return result;
      } finally {
        bound.dispose();
      }
    };
    return {
      listTools: signal => invoke(stop => this.mcp.listTools(stop), signal),
      callTool: async (name, args, signal) => {
        if (name === "lock_input" || name === "unlock_input") throw new Error("Tool calls cannot manage the input lock");
        const params = ownedTools.has(name) ? { ...args, token: lease.token } : args;
        const result = await invoke(stop => this.mcp.callTool(name, params, stop), signal, name);
        if (name === "cancel" && (result as LockResult | undefined)?.ok === false) {
          lease.closing.abort();
          throw new Error("The calculator session has expired");
        }
        if (name === "get_status" && (result as { inputLocked?: boolean } | undefined)?.inputLocked === false) {
          lease.closing.abort();
        }
        return result;
      },
      close: async () => {
        if (this.lease === lease) await this.close();
      },
    };
  }

  async lock(ttlMs: number, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    if (this.waiting || this.lease || this.releasing) throw new Error("This session is already using the input lock");
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 0 || ttlMs > MAX_LOCK_TTL_MS) throw new Error("Invalid input lock duration");
    const started = performance.now();
    const ttl = ttlMs || DEFAULT_LOCK_TTL_MS;
    const request = this.waiting = new AbortController();
    const bound = bindTimeoutSignal(signal ? AbortSignal.any([request.signal, signal]) : request.signal, ttl);
    try {
      // Keep the stop signal out of lock_input so the SDK cannot discard a granted lock's token.
      const pending = this.mcp.callTool("lock_input", { ttlMs }) as Promise<LockResult>;
      let result: LockResult;
      try {
        result = await abortable(pending, bound.signal);
        throwIfAborted(bound.signal);
      } catch (error) {
        void pending.then(late => {
          if (granted(late) && this.lease?.token !== late.token) void this.cleanup("unlock_input", late.token, 1000);
        }, () => {});
        throw error;
      }
      if (!granted(result)) throw new Error("lock_input did not return a valid token");
      // Count the lease from dispatch to avoid treating transport latency as extra time.
      const duration = result.ttlMs ?? ttl;
      const valid = typeof duration === "number" && Number.isSafeInteger(duration) && duration > 0;
      const until = valid ? started + Math.min(duration, ttl) : 0;
      if (performance.now() >= until) {
        await this.cleanup("unlock_input", result.token, 1000);
        throw new Error("The calculator session has expired");
      }
      this.lease = { token: result.token, until, closing: new AbortController(), signal };
    } finally {
      bound.dispose();
      if (this.waiting === request) this.waiting = undefined;
    }
  }

  private async cleanup(name: "cancel" | "unlock_input", token: string, timeoutMs: number): Promise<boolean> {
    // Use separate cleanup deadlines. Always try to unlock even if cancel hangs
    // or fails. The host TTL is the last resort.
    const bound = bindTimeoutSignal(undefined, timeoutMs);
    try {
      // Block writes with this token on exit so late key requests cannot slip in between cancel and unlock.
      const stopInput = name === "cancel" && this.options.stopInputOnRelease;
      const args = stopInput ? { token, stopInput } : { token };
      const result = await abortable(this.mcp.callTool(name, args, bound.signal), bound.signal) as LockResult;
      return result?.ok === true && (name === "cancel" ? !stopInput || result.inputStopped === true : result.locked === false);
    } catch {
      return false;
    } finally {
      bound.dispose();
    }
  }

  release(timeoutMs = 1000): Promise<SessionRelease | undefined> {
    if (this.releasing) return this.releasing;
    this.waiting?.abort();
    const lease = this.lease;
    if (!lease) return Promise.resolve(undefined);
    this.lease = undefined;
    const timeout = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : 1000;
    this.releasing = Promise.resolve().then(async () => {
      const cancelled = await this.cleanup("cancel", lease.token, timeout);
      const unlocked = await this.cleanup("unlock_input", lease.token, timeout);
      return { cancelled, unlocked };
    }).finally(() => { this.releasing = undefined; });
    lease.closing.abort();
    return this.releasing;
  }

  async close(): Promise<void> {
    await this.release();
  }
}
