import { connect, type Socket } from "node:net";

// 经 Unix domain socket 调用 Mac50g 宿主 JSON-RPC 2.0 控制接口的最小客户端。
// 请求与响应均为换行分隔 JSON；每次请求建立一条连接并半关闭写端，与
// script/mac50g-control 的行为一致。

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
        fail(new ControlClientError(`等待响应超时（${timeoutMs}ms）`));
      });

      socket.once("connect", () => {
        socket.end(`${payload}\n`);
      });

      socket.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });

      socket.on("error", (error) => {
        fail(new ControlClientError(`无法连接 ${this.socketPath}：${error.message}`));
      });

      socket.on("close", () => {
        if (settled) return;
        settled = true;
        const text = Buffer.concat(chunks).toString("utf-8").trim();
        if (!text) {
          reject(new ControlClientError("收到空响应"));
          return;
        }
        try {
          resolve(JSON.parse(text) as JSONRPCResponse);
        } catch {
          reject(new ControlClientError("响应不是合法 JSON"));
        }
      });
    });
  }
}
