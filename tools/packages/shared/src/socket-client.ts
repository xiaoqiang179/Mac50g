import { connect, type Socket } from "node:net";

// Minimal JSON-RPC 2.0 client for the Mac50g host over a Unix domain socket.
// Requests and replies use newline-delimited JSON. Open one connection per request
// and half-close the write side to match script/mac50g-control.

export interface JSONRPCRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

export interface JSONRPCErrorObject {
  code: number;
  message: string;
}

export interface JSONRPCResponse {
  jsonrpc: string;
  id: number | null;
  result?: unknown;
  error?: JSONRPCErrorObject;
}

export class ControlClientError extends Error {
  readonly code?: number;

  constructor(message: string, code?: number) {
    super(message);
    this.name = "ControlClientError";
    this.code = code;
  }
}

export interface ControlSocketClientOptions {
  socketPath: string;
  timeoutMs?: number;
}

export class ControlSocketClient {
  private readonly socketPath: string;
  private readonly timeoutMs: number;
  private nextId = 1;

  constructor(options: ControlSocketClientOptions) {
    this.socketPath = options.socketPath;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T> {
    const request: JSONRPCRequest = {
      jsonrpc: "2.0",
      id: this.nextId++,
      method,
      ...(params === undefined ? {} : { params }),
    };
    const response = await this.exchange(
      JSON.stringify(request),
      timeoutMs ?? this.timeoutMs,
    );
    if (response.error) {
      throw new ControlClientError(response.error.message, response.error.code);
    }
    return response.result as T;
  }

  private exchange(payload: string, timeoutMs: number): Promise<JSONRPCResponse> {
    return new Promise((resolve, reject) => {
      const socket: Socket = connect({ path: this.socketPath });
      const chunks: Buffer[] = [];
      let settled = false;

      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        reject(error);
      };

      socket.setTimeout(timeoutMs, () => {
        fail(new ControlClientError(`Timed out after ${timeoutMs} ms waiting for a response`));
      });

      socket.once("connect", () => {
        socket.end(`${payload}\n`);
      });

      socket.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });

      socket.on("error", (error) => {
        fail(new ControlClientError(`Could not connect to ${this.socketPath} (${error.message})`));
      });

      socket.on("close", () => {
        if (settled) return;
        settled = true;
        const text = Buffer.concat(chunks).toString("utf-8").trim();
        if (!text) {
          reject(new ControlClientError("Received an empty response"));
          return;
        }
        try {
          resolve(JSON.parse(text) as JSONRPCResponse);
        } catch {
          reject(new ControlClientError("Response is not valid JSON"));
        }
      });
    });
  }
}
