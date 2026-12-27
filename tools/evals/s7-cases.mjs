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
