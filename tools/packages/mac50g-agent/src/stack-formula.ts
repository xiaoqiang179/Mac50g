import { decodeStackNibbles } from '@mac50g/shared'

/**
 * Decode algebraic objects and integer vectors and matrices in `read_stack` responses.
 *
 * The host currently reports algebraic objects as `objectType=unsupported` because it lacks
 * that enum case. The full `nibblesBase64` payload lets the agent reconstruct the formula
 * deterministically. Defer to the host when it supplies `objectType` and `text`.
 */
export function enrichStackResult(result: unknown): unknown {
  if (result === null || typeof result !== 'object') return result;
  const record = result as {
    objectType?: unknown;
    text?: unknown;
    nibblesBase64?: unknown;
  };
  // Keep results already decoded by the host.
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
