// 产品入口（网页和 CLI）的默认边界。runAgent 在调用方没传上限时仍不限制，
// 方便回放和库测试显式选择轮数。

// 真实回放 limit-sin 需要 57 轮迭代；默认上限留出余量，避免截断已验证过的任务。
export const DEFAULT_MAX_ITERATIONS = 64;
export const DEFAULT_TIMEOUT_MS = 180_000;
export const DEFAULT_LOCK_TTL_MS = 180_000;
export const MAX_LOCK_TTL_MS = 3_600_000;

export function parseMaxIterations(value: string | undefined): number {
  if (value === undefined) throw new Error("--max-iterations 需要参数");
  if (value === "0" || value === "unlimited") return Number.POSITIVE_INFINITY;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("--max-iterations 需要正整数、0 或 unlimited");
  }
  return parsed;
}

export function parseTimeoutMs(value: string | undefined): number {
  if (value === undefined) throw new Error("--timeout-ms 需要参数");
  if (value === "0" || value === "unlimited") return Number.POSITIVE_INFINITY;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("--timeout-ms 需要正整数毫秒、0 或 unlimited");
  }
  return parsed;
}

/** 任务墙钟加上余量，且不超过宿主接受的锁定时长。无限任务使用上限。 */
export function lockTtlMs(timeoutMs: number | undefined): number {
  if (!timeoutMs || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return MAX_LOCK_TTL_MS;
  return Math.min(Math.max(timeoutMs + 30_000, 1_000), MAX_LOCK_TTL_MS);
}
