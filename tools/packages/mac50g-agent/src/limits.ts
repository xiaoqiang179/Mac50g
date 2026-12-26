// Web requests and evaluations can only lower the local sequence loop limit.
export const DEFAULT_MAX_ITERATIONS = 64;
export const DEFAULT_TIMEOUT_MS = 180_000;
export const SANDBOX_TIMEOUT_MS = 600_000;
export const DEFAULT_LOCK_TTL_MS = 180_000;
export const MAX_LOCK_TTL_MS = 3_600_000;

// A standalone foreground request can opt out of its timeout. A turn with access to
// private exploration must retain a wall clock bound even if usage reporting is absent.
export function assistantTimeout(ms: number | undefined, hasSandbox: boolean, sandboxOnly = false) {
  if (!hasSandbox) return ms ?? DEFAULT_TIMEOUT_MS;
  const requested = ms ?? (sandboxOnly ? SANDBOX_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  return requested > 0 ? Math.min(requested, SANDBOX_TIMEOUT_MS) : SANDBOX_TIMEOUT_MS;
}

export function parseMaxIterations(value: string | undefined): number {
  if (value === undefined) throw new Error("--max-iterations requires an argument.");
  if (value === "0" || value === "unlimited") return Number.POSITIVE_INFINITY;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("--max-iterations requires a positive integer, 0, or unlimited.");
  }
  return parsed;
}

export function parseTimeoutMs(value: string | undefined): number {
  if (value === undefined) throw new Error("--timeout-ms requires an argument.");
  if (value === "0" || value === "unlimited") return Number.POSITIVE_INFINITY;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("--timeout-ms requires a positive integer in milliseconds, 0, or unlimited.");
  }
  return parsed;
}

/** Add a margin to the task deadline and cap it at the host lock limit. Unlimited tasks use that cap. */
export function lockTtlMs(timeoutMs: number | undefined): number {
  if (!timeoutMs || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return MAX_LOCK_TTL_MS;
  return Math.min(Math.max(timeoutMs + 30_000, 1_000), MAX_LOCK_TTL_MS);
}
