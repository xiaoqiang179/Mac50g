import type { DatabaseSync } from 'node:sqlite';

export type SlotType = 'expression' | 'decimal' | 'matrix' | 'dimension' | 'variable' | 'mode';
const slot = (type: SlotType, label: string, ...aliases: string[]) => ({ type, label, aliases });
const field = (label: string, ...aliases: string[]) => ({ ...slot('decimal', label, ...aliases), named: true });
type Slots = Record<string, ReturnType<typeof slot> & { named?: boolean }>;

// 这些参数必须由第一阶段逐项摘录，不接受仅凭原文能找到某个同值数字的提案。
function explicit(slots: Slots) {
  return { slots, fields: Object.fromEntries(Object.entries(slots).map(([role, def]) => [role, def.label])) };
}

// 只登记已核对过的窗口。由调用方核实本轮明确委托的角色，再按表达式选择。
export const plotWindows = { 'X^2': [-2, 2, -1, 5], 'SIN(X)': [-3.2, 3.2, -1.5, 1.5] } as const;
const windows = Object.entries(plotWindows).map(([expression, [xMin, xMax, yMin, yMax]]) => ({
  when: { expression },
  values: { xMin: String(xMin), xMax: String(xMax), yMin: String(yMin), yMax: String(yMax) },
}));

// 只把隔离 ROM 已走通的路径登记为可执行能力。手册全文和待核实的候选命令不参与分发。
export interface Capability {
  id: string;
  level: 'L1' | 'L2';
  keywords: string[];
  slots?: Slots;
  groups?: Record<string, readonly string[]>;
  fields?: Record<string, string>;
  standalone?: string; // 只能独立执行时，给出面向用户的动作名称。
  defaults?: { when: Record<string, string>; values: Record<string, string> }[];
  source: string;
  // tools/evals/paths.jsonl 和 rom/frames.jsonl 中同名的路径及设备记录。
  evidence: string;
  requires: string;
  input: string;
  action: string;
  output: string;
  effects: string;
  recovery: string;
}

const inspect = '重读屏幕与栈，保留现场，禁止自动重发';
const matrix = 'RPN 主栈，精确模式，完整整数矩阵';

export const catalog = [
  {
    id: 'mode', level: 'L1', keywords: ['RPN', 'ALG', '逆波兰', '代数模式'],
    slots: { target: slot('mode', '目标操作模式') },
    source: '用户指南第 1 章，Operating Mode', evidence: 'equation-01',
    requires: '明确要求切换，当前处于空闲主界面', input: '目标 RPN 或 ALG',
    action: 'MODE → Operating Mode → CHOOS → 选择 → OK → OK', output: '核对状态栏目标模式',
    effects: '改变操作模式', recovery: '焦点或选项不符时停在当前页面，不能盲按 OK',
  },
  {
    id: 'lim', level: 'L1', keywords: ['极限', 'lim'],
    slots: { expression: slot('expression', '表达式'), variable: slot('variable', '变量'), point: slot('decimal', '趋近点') },
    source: '高级用户参考手册 3-131', evidence: 'calc-01',
    requires: 'RPN 主栈，RAD，精确模式，双侧极限', input: '2: 表达式，1: 变量=趋近点',
    action: '构造两个对象并复读 → CALC → LIMITS & SERIES → lim', output: '1: 新精确值或代数式',
    effects: '新增一层结果，不写变量', recovery: inspect,
  },
  {
    id: 'RANM', level: 'L1', keywords: ['随机矩阵', '随机整数矩阵', '随机', 'RANM', 'random matrix'],
    slots: { rows: slot('dimension', '行数'), cols: slot('dimension', '列数') },
    groups: { shape: ['rows', 'cols'], dimensions: ['rows', 'cols'] },
    source: '高级用户参考手册 3-191', evidence: 'matrix-02',
    requires: 'RPN 主栈，精确模式', input: '1: {行 列}，本技能各限 1 至 10',
    action: '录入尺寸列表，复核后执行 RANM', output: '1: 同尺寸矩阵，元素均为 −9 至 9 的整数',
    effects: '新增一层，推进随机数状态', recovery: '重读并保留完整矩阵，不重复生成',
  },
  {
    id: 'matrix', level: 'L1', keywords: ['[['],
    slots: { value: slot('matrix', '整数矩阵') },
    source: '用户指南第 10 章，矩阵输入', evidence: 'matrix-01',
    requires: 'RPN 主栈，精确模式', input: '等长的整数行，按原文顺序录入',
    action: '左移 × 输入外括号及每一行，ENTER 提交', output: '1: 逐项相同的整数矩阵',
    effects: '新增一层', recovery: inspect,
  },
  {
    id: 'RANK', level: 'L2', keywords: ['秩', 'RANK'],
    source: '高级用户参考手册 3-190', evidence: 'matrix-02',
    requires: matrix, input: '1: 整数矩阵', action: 'RANK', output: '1: 介于 0 和较小维数间的整数',
    effects: '消耗一层，返回一层', recovery: inspect,
  },
  {
    id: 'TRN', level: 'L2', keywords: ['转置', 'TRN', 'transpose'],
    source: '高级用户参考手册 3-255～3-256', evidence: 'matrix-03',
    requires: matrix, input: '1: 整数矩阵', action: 'TRN', output: '1: 行列互换的矩阵',
    effects: '消耗一层，返回一层', recovery: inspect,
  },
  {
    id: 'DET', level: 'L2', keywords: ['行列式', 'DET'],
    source: '高级用户参考手册 3-57', evidence: 'matrix-04',
    requires: matrix, input: '1: 整数方阵', action: 'DET', output: '1: 精确整数',
    effects: '消耗一层，返回一层', recovery: inspect,
  },
  {
    id: 'PR1', level: 'L2', keywords: ['打印', 'PR1', 'print'],
    source: '用户指南第 28 章，PR1', evidence: 'multi-08',
    requires: 'RPN 主栈，明确要求打印，打印机可读', input: '1: 待打印对象',
    action: '记录纸带 → PR1 → 复读纸带', output: '栈不变，纸带新增一份内容',
    effects: '追加纸带', recovery: '重读纸带，不重复打印',
  },
  {
    id: 'tvm', level: 'L1', keywords: ['现值', 'PV', '金融表单', 'TVM'],
    slots: { value: field('现值', 'PV') },
    source: '用户指南 6-9～6-12', evidence: 'finance-01',
    requires: '金融表单，PV 数值字段选中', input: '原文现值，保留小数点和正负号',
    action: '核对焦点 → 录入 PV → ENTER', output: '复读原字段，其他字段不变',
    effects: '改变 TVM 现值与焦点', recovery: '焦点变化时停下复读，禁止求解',
  },
  {
    ...explicit({
      expression: slot('expression', '被积式'),
      lower: slot('decimal', '下限', '下界'), upper: slot('decimal', '上限', '上界'),
    }),
    id: 'integral', level: 'L1', keywords: ['定积分', '∫', 'integral'],
    source: '高级用户参考手册 3-288', evidence: 'calc-08',
    requires: 'RPN 主栈，精确模式', input: '4: 下限，3: 上限，2: X²，1: X',
    action: '按原顺序核对上下限、被积式、变量，右移 TAN', output: '1: 新精确值或代数式',
    effects: '新增一层结果', recovery: inspect,
  },
  {
    ...explicit({
      expression: slot('expression', '函数表达式'),
      xMin: slot('decimal', '横轴下限', 'x下限'), xMax: slot('decimal', '横轴上限', 'x上限'),
      yMin: slot('decimal', '纵轴下限', 'y下限'), yMax: slot('decimal', '纵轴上限', 'y上限'),
    }),
    defaults: windows, standalone: '绘图',
    id: 'plot', level: 'L1', keywords: ['画', '绘图'],
    source: '用户指南 12-13～12-15，另见 stats-09', evidence: 'stats-02',
    requires: 'ALG、弧度、空函数表', input: 'X^2 或 SIN(X)，两轴范围须逐项提供或明确委托选取',
    action: '录入 Y1，核对四个边界后 DRAW', output: '原始 LCD 上的曲线与函数逐列对应',
    effects: '增加 Y1，更新窗口，停在图上', recovery: '不清图，不改写已有函数，范围不符时停止',
  },
  {
    id: 'window', level: 'L1', keywords: ['绘图窗口', 'H-View', '横轴', '水平范围'],
    slots: { value: field('横轴上限', '水平上限', '横轴右端', '水平右端', '横轴最大值', '水平最大值',
      'H-View右端', 'H-View上限', 'H-View最大值') },
    source: '用户指南 12-14～12-15', evidence: 'stats-10',
    requires: 'PLOT WINDOW，H-View 右端已选中', input: '原文水平上限',
    action: '核对焦点 → 录入右端 → ENTER', output: '水平右端更新，其他边界不变',
    effects: '改变绘图窗口与焦点', recovery: '焦点变化时停下复读，禁止绘制',
  },
] as const satisfies Capability[];

export type Action = typeof catalog[number]['id'];

// 可在离线构建时写入独立 SQLite。运行时用同一份审定规则建内存索引，避免覆盖用户手册库。
export function indexCatalog(db: DatabaseSync) {
  db.exec(`CREATE TABLE capabilities(id TEXT PRIMARY KEY, level TEXT, metadata TEXT);
           CREATE TABLE keywords(term TEXT, id TEXT REFERENCES capabilities(id));`);
  const add = db.prepare('INSERT INTO capabilities VALUES (?, ?, ?)');
  const link = db.prepare('INSERT INTO keywords VALUES (?, ?)');
  for (const rule of catalog) {
    add.run(rule.id, rule.level, JSON.stringify(rule));
    for (const term of rule.keywords) link.run(term.toLowerCase(), rule.id);
  }
}

let index: DatabaseSync | undefined;

export function queryCatalog(request: string) {
  const text = request.toLowerCase();
  // 工作区仍支持 Node 20。在没有内置 SQLite 的运行时使用相同的字面匹配。
  const sqlite = process.getBuiltinModule?.('node:sqlite');
  if (!sqlite) return catalog.filter(rule => rule.keywords.some(term => text.includes(term.toLowerCase())));
  if (!index) {
    index = new sqlite.DatabaseSync(':memory:');
    indexCatalog(index);
  }
  const hits = index.prepare('SELECT DISTINCT id FROM keywords WHERE instr(?, term) > 0').all(text);
  return catalog.filter(rule => hits.some(row => row.id === rule.id));
}
