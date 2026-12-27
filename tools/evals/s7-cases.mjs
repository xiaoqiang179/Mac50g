// Freeze user requests independently of the planner, references and post-run audit.
export const trials = Object.freeze({
  sine: 'Calculate sin(π/2)',
  plot: '绘制 sinx 曲线',
  menu: '请查阅 HP 50g 手册，通过计算器的模式菜单把角度单位改成百分度（Gradians），返回主界面。告诉我状态栏实际显示的单位和参考的手册页码。',
  debug: 'Consult the HP 50g manual and debug my UserRPL program « 12 3 + * ». It should multiply 12 by 3 and then add 5 on an empty stack. Run my original first, report the observed fault, correct and run the program. Leave only the result on the stack and cite the manual pages used.',
  repair: 'Please consult the HP 50g manual and debug my UserRPL program « 8 + ». ' +
  'It should add 8 and 13 on an empty stack. Save a checkpoint, run my original as written to reproduce the fault, ' +
  'then restore the checkpoint, fix the program and run it again. Print the corrected result on the virtual printer. ' +
  'Report the observed error, change, result and manual pages used.',
})

export function taskFor(id) {
  const [, task, round] = /^([a-z]+)-([1-3])$/.exec(id) ?? []
  if (!Object.hasOwn(trials, task)) throw Error('Unknown S7 trial')
  return { task, round: Number(round), intent: trials[task] }
}

// Keep fixture selection independent of the revision and the model's proposals.
export const pairedTrials = Object.freeze({
  sqrt: '请用 HP 50g 的代数模式（ALG）计算 √529，给出屏幕上的精确结果。',
  angle: '请查阅 HP 50g 手册，通过计算器模式菜单把角度单位设为度数（Degrees），回到主屏后告诉我状态行的单位缩写和所用手册的 PDF 页码。',
  curve: '用弧度制绘制 y = cos(x) 的曲线。',
  fault: 'Consult the HP 50g manual and debug my UserRPL program « 14 2 * - ». It should double 14 and then subtract 9. ' +
    'Run the original first, then correct and run the program. Start each execution on an empty stack and leave only ' +
    'the final result. Report the observed fault, your change, the result and the manual pages you used.',
  paper: 'Consult the HP 50g manual and debug my UserRPL program « 7 * ». It should multiply 7 by 6 on an empty stack. ' +
    'Save a checkpoint, run my original as written, restore the checkpoint and run the corrected program on empty. ' +
    'Print the result once on the virtual printer. Report the fault, change, result and manual pages used.',
})

export function trialFor(id, foreground = false) {
  const pair = /^(base|fix)([a-z]+)-([1-3])$/.exec(id)
  if (pair && !foreground && Object.hasOwn(pairedTrials, pair[2])) {
    const [, arm, task, round] = pair
    const fixture = task === 'sqrt' || task === 'angle' ? 'sandbox' : 'ready'
    return { arm, fixture, task, round: Number(round), intent: pairedTrials[task] }
  }
  const ready = !foreground && id?.startsWith('ready')
  return { arm: foreground ? 'foreground' : ready ? 'ready' : 'sandbox', ...taskFor(ready ? id.slice(5) : id) }
}
