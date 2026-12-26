// Stop requests, disconnects, and wall-clock timeouts share one AbortSignal
// across routing, model requests, and tool calls.

export class RunStopped extends Error {
  readonly reason: "cancelled" | "timeout" | "iterations";
  readonly keys: readonly string[];

  constructor(
    message: string,
    reason: "cancelled" | "timeout" | "iterations",
    keys: readonly string[] = [],
  ) {
    super(message);
    this.name = "RunStopped";
    this.reason = reason;
    this.keys = keys;
  }
}

export class AgentAbortError extends Error {
  override readonly name = "AbortError";

  constructor(message = "Cancelled.") {
    super(message);
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof AgentAbortError
    || (error instanceof Error && error.name === "AbortError");
}

export function isTimeoutReason(reason: unknown): reason is RunStopped {
  return reason instanceof RunStopped && reason.reason === "timeout";
}

function abortErrorFor(signal: AbortSignal): Error {
  if (signal.reason instanceof RunStopped || signal.reason instanceof AgentAbortError) {
    return signal.reason;
  }
  return new AgentAbortError();
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  throw abortErrorFor(signal);
}

/** Stop waiting on cancellation or timeout even when the promise ignores the signal. */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    throw abortErrorFor(signal);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortErrorFor(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(isTimeoutReason(signal?.reason) ? signal.reason : new AgentAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface BoundSignal {
  signal: AbortSignal | undefined;
  dispose: () => void;
}

/**
 * Combine the parent signal with a wall-clock deadline. Keep the parent unchanged if timeoutMs
 * is invalid.
 */
export function bindTimeoutSignal(
  parent: AbortSignal | undefined,
  timeoutMs: number | undefined,
): BoundSignal {
  if (!timeoutMs || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return { signal: parent, dispose: () => {} };
  }
  const timeout = new AbortController();
  const timer = setTimeout(() => {
    timeout.abort(new RunStopped(`Wall-clock timeout after ${timeoutMs} ms`, "timeout"));
  }, timeoutMs);
  const dispose = () => clearTimeout(timer);
  if (!parent) return { signal: timeout.signal, dispose };
  if (typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([parent, timeout.signal]), dispose };
  }
  const combined = new AbortController();
  const abortFrom = (signal: AbortSignal) => {
    combined.abort(signal.reason);
  };
  if (parent.aborted) combined.abort(parent.reason);
  else if (timeout.signal.aborted) combined.abort(timeout.signal.reason);
  else {
    parent.addEventListener("abort", () => abortFrom(parent), { once: true });
    timeout.signal.addEventListener("abort", () => abortFrom(timeout.signal), { once: true });
  }
  return { signal: combined.signal, dispose };
}
