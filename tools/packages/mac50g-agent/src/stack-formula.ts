import { decodeStackNibbles } from '@mac50g/shared'

/**
 * 为 `read_stack` 的结果补上代数对象与整数向量/矩阵的解码。
 *
 * 宿主目前对代数对象返回 `objectType=unsupported`（枚举里还没有代数类型），
 * 但响应里带完整 `nibblesBase64`，因此可以在 agent 侧确定性还原公式。
 * 宿主将来接入解码后，这里会因为已有 `objectType`/`text` 而自动让位。
 */
export function enrichStackResult(result: unknown): unknown {
  if (result === null || typeof result !== 'object') return result;
  const record = result as {
    objectType?: unknown;
    text?: unknown;
    nibblesBase64?: unknown;
  };
  // 宿主已经解出结果时不覆盖。
  if (record.objectType !== undefined || record.text !== undefined) return result;
  if (typeof record.nibblesBase64 !== 'string') return result;

  const decoded = decodeStackNibbles(record.nibblesBase64);
  if (decoded.objectType === 'unsupported') return result;

  const enriched: Record<string, unknown> = { ...record, objectType: decoded.objectType };
  if (decoded.formula !== undefined) enriched.formula = decoded.formula;
  if (decoded.latex !== undefined) enriched.latex = decoded.latex;
  if (decoded.error !== undefined) enriched.formulaError = decoded.error;
  return enriched;
}
