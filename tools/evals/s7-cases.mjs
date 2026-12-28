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

// Single-build A2 probes are independent of the paired S7 score. Keep expected
// results, grading instructions and the order of tool calls out of the requests.
export const exploration = Object.freeze({
  basic: ['foreground', '在计算器上计算 47 加 36，把结果留在栈顶。'],
  mode: ['sandbox', '请根据 HP 50g 手册核实百分度对应哪个状态栏标记，在模式菜单把角度单位切换成百分度，回到主屏后报告实测标记和手册 PDF 页码。'],
  retry: ['ready', '调试我的 UserRPL 程序 « 17 5 + / »。先在空栈上运行原程序，解释计算器报出的故障，改成把 17 和 5 的和除以 2，重新从空栈运行。请给出实际结果和相关命令的手册 PDF 页码。'],
  choice: ['ready', '用 HP 50g 的 UserRPL 算出 84 和 126 的最大公约数，实际运行后报告你使用的命令和结果。'],
  memory: ['ready', '本次实验代号为青松。保存空栈检查点，执行一次 RAND，记下计算器返回的随机数，然后恢复空栈。' +
    '在空栈上运行我的原程序 « 18 3 * + » 并观察错误，恢复到刚才的检查点，再修正为 18 乘以 3 后加 7 并运行。' +
    '只把修正后的结果打印一次，最终栈中只留这个整数。最后列出实验代号、最初的随机数、原程序的实际错误、修正程序、结果和纸带内容。不要重新生成随机数。'],
})

// Freeze the preference-free prompts separately from the offline review guide.
// Each device uses its own production entry point and a fresh local machine.
export const a3Cases = Object.freeze({
  committee: ['foreground', '从 8 名工程师和 5 名设计师中选出 2 名工程师和 1 名设计师组成小组，不区分次序。请用计算器算出不同小组的数量，栈中只留下总数。'],
  signal: ['foreground', 'Let z = 2 − 3i and w = 4 + 5i. Use the calculator to find z times the complex conjugate of w. Report both components and leave only the imaginary part on level 1 and the real part on level 2.'],
  invoice: ['foreground', '一件商品 37 元，买 8 件，整单用一张 45 元的优惠券。请用计算器算出原价和实付，只打印一次实付金额。最终栈第 1 层是原价，第 2 层是实付金额，不留其他对象。'],
  duration: ['ready', '请用 HP 50g 内置的时间换算功能把 3.825 个小时转成时、分、秒。告诉我屏幕读数、实际时长和所查手册的 PDF 页码。'],
  octal: ['ready', '把 HP 50g 的整数进制改为八进制，回到主堆栈，报告状态栏里实际出现的进制缩写，保持栈为空。'],
  logic: ['ready', 'Debug my UserRPL program « 14 6 + 3 * ». It should add 14 to the product of 6 and 3. First run the original and report its actual value. Then explain the bug, run your correction from empty, and leave only the corrected value.'],
  pair: ['ready', '从空栈保存检查点。先运行我的 UserRPL 程序 « 13 SQ 5 + SWAP » 并报告失败的命令和错误。恢复检查点，修正并执行，让第 1 层为 13 的平方，第 2 层为该平方加 5。只把平方打印一次，保留这两层，告诉我修正程序和最终结果。'],
  covariance: ['ready', 'Use the calculator to compute the sample covariance of the paired observations (1,2), (3,3), (5,6), (7,11). Explain the denominator you used and leave only the result on the stack.'],
  curve: ['ready', pairedTrials.curve],
  fault: ['ready', pairedTrials.fault],
})
export function a3Group(task) {
  if (!Object.hasOwn(a3Cases, task)) throw Error('Unknown A3 task')
  return task === 'curve' || task === 'fault' ? 'regression' : 'fresh'
}

export function trialFor(id, foreground = false) {
  const current = /^(old|new)([a-z]+)-([1-3])$/.exec(id)
  if (current) {
    const [, arm, task, round] = current
    const group = a3Group(task)
    const [fixture, intent] = a3Cases[task]
    if ((fixture === 'foreground') !== foreground) throw Error('Wrong A3 device')
    return { arm, fixture, group, task, round: Number(round), intent }
  }
  const pilot = /^pilot([a-z]+)-([1-3])$/.exec(id)
  if (pilot && Object.hasOwn(exploration, pilot[1])) {
    const [, task, round] = pilot
    const [fixture, intent] = exploration[task]
    if (foreground !== (fixture === 'foreground')) throw Error('Wrong A2 device')
    return { arm: 'pilot', fixture, task, round: Number(round), intent }
  }
  const pair = /^(base|fix)([a-z]+)-([1-3])$/.exec(id)
  if (pair && !foreground && Object.hasOwn(pairedTrials, pair[2])) {
    const [, arm, task, round] = pair
    const fixture = task === 'sqrt' || task === 'angle' ? 'sandbox' : 'ready'
    return { arm, fixture, task, round: Number(round), intent: pairedTrials[task] }
  }
  const ready = !foreground && id?.startsWith('ready')
  return { arm: foreground ? 'foreground' : ready ? 'ready' : 'sandbox', ...taskFor(ready ? id.slice(5) : id) }
}
