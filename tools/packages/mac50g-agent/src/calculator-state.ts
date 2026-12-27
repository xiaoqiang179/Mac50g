export interface DisplayHeaderState {
  mode?: 'RPN' | 'ALG';
  angle?: string;
  base?: string;
  exact?: boolean;
}

export function parseDisplayHeader(text: string): DisplayHeaderState {
  const header = text.split('\n')[0] ?? '';
  // Keep the ROM spelling in the display and normalize only the parsed unit.
  const unit = /\b(RAD|DEG|GRD|GRAD)\b/.exec(header)?.[1];
  const angle = unit === 'GRD' ? 'GRAD' : unit;
  const base = /\b(HEX|DEC|OCT|BIN)\b/.exec(header)?.[1];
  // A dialog may obscure the status bar. Infer RPN from absent flags only when the bar is complete.
  const mode = /\b(ALG|RPN)\b/.exec(header)?.[1];
  return {
    mode: mode === 'ALG' || mode === 'RPN' ? mode : angle && base ? 'RPN' : undefined,
    angle,
    base,
    exact: /\b[RC]~/.test(header) ? false : /\b[RC]=/.test(header) ? true : undefined,
  };
}
