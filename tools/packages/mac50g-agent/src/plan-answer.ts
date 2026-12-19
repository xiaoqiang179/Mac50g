import type { Language } from './language.js';
import type { Step } from './planning/request.js';

// 执行说明直接来自已完成步骤。模型对按键过程的描述可能与设备收到的键不同。
export function planAnswer(steps: readonly Step[], keys: readonly string[], value: string, language?: Language) {
  const details = steps.map(step => {
    switch (step.action) {
      case 'lim': return 'lim(' + step.expression + ', ' + step.variable + '=' + step.point + ')';
      case 'RANM': return 'RANM ' + step.rows + '×' + step.cols;
      case 'integral': return '∫ ' + step.expression + ' [' + step.lower + ', ' + step.upper + ']';
      case 'plot': return 'Y1 → PLOT WINDOW → DRAW';
      case 'mode': return step.target;
      case 'tvm': return 'PV = ' + step.value;
      case 'window': return 'H-View → ' + step.value;
      default: return step.action;
    }
  });
  const english = language === 'en';
  const result = (english ? 'Readback ' : '计算器读回 ') + '**' + value + '**';
  const trace = (english ? 'Accepted keys' : '已接收按键') + ' (' + keys.length + ')';
  return [result, details.join(' → '), trace + ' `' + keys.join(' ') + '`'].join('\n\n');
}
