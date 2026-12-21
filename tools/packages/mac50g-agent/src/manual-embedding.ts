import { bindTimeoutSignal, throwIfAborted } from './abort.js';

export const DIMENSIONS = 1024;
const model = 'qwen3-embedding:0.6b';
const prefix = 'Instruct: Retrieve HP 50g manual passages that explain the requested operation.\nQuery: ';

// build-pdf.py 已核实这两份 Ollama 清单使用同一权重，向量逐字节一致。
const equivalent = new Set([
  '8b752ab34efb5f17a84567801ec213e5d2c2da504b5501775cec3588258cc13d',
  '189b49bd611bfe97dc070d280a20698f3937e220d41beacfaa56198a015a2716',
]);

export function compatibleDigest(a: string, b: string): boolean {
  return a === b || (equivalent.has(a) && equivalent.has(b));
}

async function request(endpoint: URL, path: string, timeoutMs: number, signal?: AbortSignal, body?: object) {
  const bound = bindTimeoutSignal(signal, timeoutMs);
  try {
    const response = await fetch(new URL(path, endpoint), {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: bound.signal,
    });
    if (!response.ok) throw new Error(`Ollama ${path} 返回 HTTP ${response.status}`);
    const result = await response.json();
    throwIfAborted(bound.signal);
    return result;
  } finally {
    bound.dispose();
  }
}

// 查询已由手册检索统一规范化。仅当至少一个索引兼容时发送查询，多个库共享一次计算。
export async function manualEmbedding(
  query: string, digests: readonly string[], signal?: AbortSignal,
): Promise<{ digest: string; vector: Float32Array } | undefined> {
  throwIfAborted(signal);
  if (!digests.length) return;
  const host = process.env.OLLAMA_HOST || '127.0.0.1:11434';
  if (!/^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/i.test(host)) return;
  try {
    const endpoint = new URL(host.includes('://') ? host : `http://${host}`);
    const tags = await request(endpoint, '/api/tags', 2_000, signal) as {
      models: { name: string; digest: string }[];
    };
    const digest = tags.models.find(m => m.name === model &&
      typeof m.digest === 'string' && /^[0-9a-f]{64}$/.test(m.digest))?.digest;
    if (!digest || !digests.some(value => compatibleDigest(digest, value))) return;
    const { embeddings } = await request(endpoint, '/api/embed', 8_000, signal, {
      model, dimensions: DIMENSIONS, truncate: false, input: [prefix + query],
    }) as { embeddings: number[][] };
    if (!Array.isArray(embeddings) || embeddings.length !== 1) return;
    const [values] = embeddings;
    if (!Array.isArray(values) || values.length !== DIMENSIONS || !values.every(Number.isFinite)) return;
    const vector = Float32Array.from(values);
    if (vector.every(Number.isFinite) && vector.some(Boolean)) return { digest, vector };
  } catch {
    // 本机模型不可用、请求超时或响应损坏时仍可按关键词检索。用户停止须继续向上传递。
    throwIfAborted(signal);
  }
}
