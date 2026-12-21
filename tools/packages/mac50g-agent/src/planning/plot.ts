import { plotWindows } from './catalog.js';
import { numberKeys } from '../number-entry.js';
import { check, mainScreen, type Calculator, type Display } from './observe.js';

// 两个经隔离 ROM 实测的绘图区间。显式边界和已委托的默认值共用同一份核实记录。
const plots = {
  'X^2': { bounds: plotWindows['X^2'], keys: ['variable', 'power', 'two'], evaluate: (x: number) => x * x },
  'SIN(X)': { bounds: plotWindows['SIN(X)'], keys: ['sine', 'variable'], evaluate: Math.sin },
};
export type Curve = keyof typeof plots;

export function supportsPlot(curve: Curve, bounds: string[]) {
  return bounds.length === 4 && plots[curve].bounds.every((n, i) => String(n) === bounds[i].replaceAll('−', '-'));
}

export async function drawCurve(calc: Calculator, display: Display, curve: Curve) {
  const header = mainScreen(display, false);
  check(header.mode === 'ALG' && header.angle === 'RAD' && header.base === 'DEC', '绘图需要 ALG、RAD 和 DEC');
  const list = await calc.press('leftShift', 'soft1');
  check(/^PLOT [−-] FUNCTION\nNo Equ., Press ADD\n/.test(list.text) && list.text.includes('F2: ADD'),
    '函数表已有内容或绘图类型不符，不覆盖原图');
  const editor = await calc.press('soft2');
  check(/^Y1.*X.*=/.test(editor.text) && editor.text.includes('F2: CURS'), '未进入 Y1 编辑器');
  const { bounds, keys } = plots[curve];
  const form = await calc.press(...keys, 'enter', 'leftShift', 'soft2');
  check(form.text.startsWith('PLOT WINDOW') && form.text.includes('Enter minimum horizontal value'),
    '绘图窗口焦点不符');
  const window = await calc.press(...bounds.flatMap(value => numberKeys(String(value))));
  const rows = window.text.replaceAll('−', '-').split('\n');
  const read = (line: string, name: string) => line?.startsWith(name)
    ? line.slice(name.length).trim().split(/\s+/).map(Number) : [];
  const x = read(rows[1], 'H-View:');
  const y = read(rows[2], 'V-View:');
  check(rows[0] === 'PLOT WINDOW - FUNCTION' && x.length === 2 && y.length === 2 &&
    [...x, ...y].every((v, i) => v === bounds[i]) && window.text.includes('F6: DRAW'), '坐标范围未核实，已停止绘图');
  const graph = await calc.press('soft6');
  check(graph.text.includes('TRACE') && graph.text.includes('CANCL'), '未确认进入绘图页');
  return graph.text;
}

// 按给定坐标范围逐列投影到 131×80 原始 LCD。底部菜单占 9 行，坐标轴和刻度不算额外曲线。
export function matchesCurve(curve: Curve, pixels: Uint8Array) {
  if (pixels.length !== 131 * 80) return false;
  const { bounds: [left, right, bottom, top], evaluate } = plots[curve];
  const column = (x: number) => Math.round(130 * (x - left) / (right - left));
  const row = (y: number) => Math.round(79 * (top - y) / (top - bottom));
  for (let x = 0; x <= 130; x++) {
    const expected = row(evaluate(left + x * (right - left) / 130));
    let hit = false;
    for (let y = 0; y < 71; y++) {
      if (!pixels[y * 131 + x]) continue;
      if (Math.abs(y - expected) <= 2) hit = true;
      else if (Math.abs(x - column(0)) > 2 && Math.abs(y - row(0)) > 2) return false;
    }
    if (!hit) return false;
  }
  return true;
}
