export interface DisplayHeaderState {
  mode?: 'RPN' | 'ALG';
  angle?: string;
  base?: string;
  exact?: boolean;
}

export function parseDisplayHeader(text: string): DisplayHeaderState {
  const header = text.split('\n')[0] ?? '';
  const angle = /\b(RAD|DEG|GRAD)\b/.exec(header)?.[1];
  const base = /\b(HEX|DEC|OCT|BIN)\b/.exec(header)?.[1];
  // 对话框可能遮住状态栏。只有完整的状态栏才能用缺省标志判断 RPN。
  const mode = /\b(ALG|RPN)\b/.exec(header)?.[1];
  return {
    mode: mode === 'ALG' || mode === 'RPN' ? mode : angle && base ? 'RPN' : undefined,
    angle,
    base,
    exact: /\b[RC]~/.test(header) ? false : /\b[RC]=/.test(header) ? true : undefined,
  };
}
