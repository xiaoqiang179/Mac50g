export interface PressReceipt {
  accepted: string[];
  failure?: { code: string; message: string; inputSent: boolean | null };
}

export function checkReceipt(value: unknown, keys: readonly string[]): PressReceipt {
  const raw = value as { accepted?: unknown; rejected?: unknown; cancelled?: unknown } | null;
  const accepted = raw?.accepted;
  // Record only a confirmed contiguous prefix. Reordered, extra, or
  // unacknowledged keys cannot establish zero input.
  if (!Array.isArray(accepted) || accepted.length > keys.length ||
      !keys.slice(0, accepted.length).every((key, i) => accepted[i] === key) ||
      typeof raw?.cancelled !== 'boolean' || !Array.isArray(raw.rejected) || raw.rejected.length) {
    return { accepted: [], failure: {
      code: 'invalid_receipt', message: '未收到可信的按键回执，已停止，勿重新发送', inputSent: null,
    } };
  }
  if (raw.cancelled || accepted.length !== keys.length) {
    return { accepted, failure: {
      code: raw.cancelled ? 'press_cancelled' : 'partial_press',
      message: raw.cancelled ? '宿主已取消按键序列' : '宿主只接收了部分按键',
      inputSent: accepted.length > 0,
    } };
  }
  return { accepted };
}
