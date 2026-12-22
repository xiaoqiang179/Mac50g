# Mac50g 开发日志归档 · 0213–0418

> 2026 年 12 月 10 日至 21 日的历史记录。进度和待办仅反映记录当时的情况。见[归档目录](README.md)。

## 2026-12-10 — 记录 0213 — 集中 AI Assistant 界面和章节资源

- 助手文件统一放在 `tools/ai-assistant/`。其中 `native/` 保存 AppKit 窗口与凭据、设置桥接，
  `native-tests/` 保存原生测试，`web/` 保存 Vue 前端、样式和前端测试，`skills/` 保存
  HP 50g 总索引和 27 个章节。原有 DSH 技能入口通过相对符号链接指向同一份资源。
- SwiftPM 和 pnpm 工作区均从新目录构建。原生窗口与浏览器 CLI 均能找到新前端产物，
  原生窗口也支持原有应用包资源布局。模型调用、HTTP 服务和 MCP 通信继续由后端提供。
- 冻结锁文件安装、pnpm 全量构建、类型检查和测试通过。Swift 全量测试通过
  （402 项 XCTest、44 项 Swift Testing），其中包括助手默认资源位置的回归测试。
- 从仓库外启动网页服务，首页、JavaScript 和 CSS 的 HTTP 响应均与构建文件逐字节一致。
  同一工作目录下可发现全部 28 项技能并读取总索引；Mac50g 在临时用户目录启动并正常退出。

## 2026-12-10 — 记录 0214 — 移除旧技能目录链接

- 删除 `.dsh/skills` 符号链接并更新助手说明。仓库中的章节资源统一由
  `tools/ai-assistant/skills/` 提供，打包场景仍可用 `MAC50G_SKILLS_DIR` 指定路径。
- agent 构建与 5 项技能测试全部通过。使用编译后的加载器从仓库根目录和临时目录分别
  验证，均定位到新目录、列出 28 项技能并读到总索引。

## 2026-12-10 — 记录 0215 — 在 README 展示运行截图

- 将用户提供的截图原样保存到 `docs/images/mac50g-ai-assistant.jpg`，并在 `README.md`
  的项目简介下用相对路径嵌入。截图展示 AI 助手、HP 50g 正弦曲线和 HP 82240B 打印机。
- 确认 Markdown 图片引用指向原图副本，文件逐字节一致，JPEG 尺寸为 3522 × 1946。

## 2026-12-10 — 记录 0216 — 更新 README 功能和构建入口

- 在 `README.md` 的运行截图下补充 AI 计算助手、HP 82240B 打印机、自定义键盘快捷键、
  目录型 SD 卡和 MCP 接入说明，并补充源码构建所需的 Node.js、pnpm 和依赖安装命令。
- 对照源码和使用说明核对菜单、快捷键和功能范围。用 `cmark` 渲染 README，确认 13 处
  链接和图片引用均指向存在的仓库文件。

## 2026-12-10 — 记录 0217 — 将 AI 助手运行文件打入 DMG

- `script/package_dmg.sh` 从对应源码归档提取 `tools/`，用冻结锁文件构建 AI 助手、MCP 服务和
  前端，把生产依赖、网页、章节技能及第三方许可打入应用，并在 DMG 的只读挂载上检查资源和
  后端入口。`docs/RELEASING.md` 记录打包要求和使用 AI 助手所需的 Node.js。
- `bash -n` 和 `git diff --check` 通过。验证了从归档提取 `tools/`，并在仓库外用锁定的生产依赖
  运行 agent 的 `--help`。`swift test --disable-sandbox` 通过（402 项 XCTest、44 项 Swift Testing），
  `pnpm --dir tools test` 通过（60 项）。

## 2026-12-10 — 记录 0218 — 修正前端许可文件归档路径

- 首次 DMG 挂载检查发现，pnpm 将 `/tmp` 规范化成 `/private/tmp`，导致依赖许可复制匹配不到
  列表中的路径。`script/package_dmg.sh` 现在使用构建目录的物理路径，并在缺少前端生产依赖
  许可时终止打包。
- `bash -n` 和 `git diff --check` 通过。将以重新打包的 0.2.0 DMG 复核许可证与运行资源。

## 2026-12-16 — 记录 0219 — 将 HP 50g 手册 SQLite 收入源码和应用资源

- 在 `tools/ai-assistant/knowledge-base/` 纳入 `hp50g.sqlite` 和重建脚本 `build.mjs`。
  以仓库的 27 个编号章节为输入，按 Markdown 小节提取 292 段原文，记录来源文件、行号和
  章节 SHA-256。本机 Ollama 使用 Qwen3-Embedding-0.6B 的官方 Q8_0 权重，生成 1024 维
  Float32 小端序向量。数据库记录模型摘要和切分版本，成功生成后原子替换目标文件。
- 修改 `script/package_dmg.sh`，从源码归档复制 SQLite，挂载检查时逐字节比对。更新
  `tools/ai-assistant/README.md` 和 `docs/RELEASING.md`，记录重建和发布方式。
- SQLite 完整性及外键检查通过，逐条核对 27 个来源摘要、292 个原文片段和向量维度。
  用同一模型抽查相交点、默认变量求导和矩阵解方程组，三项的相关小节均进入前三条。
  `pnpm --dir tools test`、脚本语法检查及 `git diff --check` 通过。
- 此切片交付项目资产及发布资源接线。现有助手仍从 Markdown 加载章节，后续再接入
  向量查询工具。

## 2026-12-16 — 记录 0220 — 增加原版 PDF 的逐页知识库工具

- 新增 `tools/ai-assistant/knowledge-base/build-pdf.py`。Poppler 逐页提取原文并渲染页面，
  DeepSeek Flash 理解整页和原尺寸嵌入小图，本机 Ollama 分别为正文和视觉解读生成向量。
  SQLite 保存 PDF SHA-256、物理页码、印刷页码、视觉 JSON 和向量。每页结果可独立续跑，
  已保存的视觉响应在向量阶段重试时可复用，同一文件按摘要去重。
- 更新 `.gitignore` 和助手说明。原版 PDF 的全文数据库写到项目内的
  `tools/ai-assistant/knowledge-base/local/manuals.sqlite`，遵守 `reference/README.md` 的本地资料
  约定。原有 Markdown 摘要资产继续随应用发布，凭据从环境变量或现有 macOS 钥匙串读取。
- 真实用户指南完成 887 页文字提取及 892 个正文向量。第 30、70、450 页分别抽查示意图、
  屏幕截图和积分公式。发现整页视觉结果会误读细小软键，加入原尺寸小图后重新抽查。
  全书视觉处理在页 34 遇到无效 JSON，增加有界重试并验证从该页继续。
- Python 单元测试 5 项通过。将 887 页用户指南和 184 页简明手册写入临时数据库，再重复
  导入用户指南，得到 2 份文档和 1071 页，SQLite 完整性检查通过。

## 2026-12-16 — 记录 0221 — 分流手册说明与计算器操作

- 网页和 CLI 共用 `mac50g-agent/src/assistant.ts` 的意图分流。使用说明、硬件维护与设置
  问题走本地手册和带来源答复，明确请求执行的计算器任务才连接 MCP 并进入按键及读回流程。
  页面工具卡显示手册文件、页码或提要行号。说明答复不读取计算器状态，也不挂验证标记。
- Python 导入工具新增只读搜索，优先查询项目内完整库，缺失时使用随应用发布的章节摘要库。
  模型摘要匹配时融合本地向量与关键词，Ollama 离线时仍可用关键词与术语别名搜索。
  DMG 随摘要库携带查询脚本，应用可读取通过环境变量指定的完整库。
- 用真实 DeepSeek 模型请求网页 SSE 接口并提供不存在的 MCP 入口，询问“如何更换记忆电池”。
  唯一的工具调用为手册搜索，结果附完整指南第 1-1、1-2 页，按键序列为空，无计算器验证标记。
  `pnpm --dir tools build`、`pnpm --dir tools test`、6 项 Python 单元测试与脚本语法检查通过。
  `script/build_and_run.sh --verify` 成功构建并启动本地 AppKit 应用。

## 2026-12-16 — 记录 0222 — 计算器操作前检索 SQLite 手册

- 计算器流程在首次按键前查询 SQLite，可在菜单或输入方式不清楚时补查。检索同时召回
  原版 PDF 的来源与章节摘要库的操作步骤，并对命令、当前任务和含示例的片段排序。
- 在项目的 HP 50g ROM 上，通过 Legacy C ABI 注入键盘矩阵，分别验证 ALG 下的绘图、
  `DERVX` 和 `SOLVEVX`。LCD dump 直接显示 `Y1(X)=SIN(X)` 的曲线、`X·2` 和 `{X=−2 X=2}`，
  求导和求解结果也以真实 RPL 对象留在 level 1。过程与注意点写入对应章节并重建 SQLite。
- 离线关键词与 Ollama 在线混合检索均将三条已验证的 ALG 步骤排在相应摘要查询首位。
  首次自由按键试跑虽从 SQLite 召回了微积分菜单，也在选择模式时耗尽迭代。本记录的执行
  证据来自确定性的矩阵按键与真实 LCD/栈读取。

## 2026-12-16 — 记录 0223 — 移除旧 Markdown 技能调用工具

- 在绘图、求导和解方程的步骤均已通过真实 ROM 验证且能从 SQLite 命中后，移除
  `list_hp50g_skills` 和 `load_hp50g_skill` 的注册、执行和系统提示，删除 `src/skills.ts`
  及其测试。计算器可按需补查 `search_hp50g_manual`。Markdown 保留为 SQLite 的构建输入，
  DMG 只携带查询脚本与摘要库。
- `assistant.ts` 直接定位 `knowledge-base`，保留 `skillsDir` 与 `MAC50G_SKILLS_DIR`
  的旧配置兼容。清理章节 Markdown 中已失效的“加载技能/总索引”指引，更新维护索引与
  助手说明，并用本机 Ollama 重建 `hp50g.sqlite`（27 份文档、295 个片段）。
- 更新操作路由测试，精确断言模型侧计算工具列表包含按键与手册搜索，且系统提示不再出现
  已移除工具；手册说明路径保持独立，无需连接模拟器。
- `pnpm --dir tools test` 全部通过（web 4、shared 16、agent 26、MCP 10），Python
  7 项测试通过，SQLite 完整性与 27 份文档/295 个片段核对通过；离线关键词和本机 Ollama
  混合检索都将画正弦、求导、解方程三条已验证步骤排在对应查询首位。
  `bash -n script/package_dmg.sh`、`git diff --check` 与 `codegraph sync .` 通过。

## 2026-12-16 — 记录 0224 — AI 助手默认不限迭代轮数

- 交互式助手和 CLI 的 `maxIterations` 默认改为 `Infinity`：`runAgent` 工具循环在省略或
  为 `Infinity` 时不再因 100 轮上限中止。`--max-iterations N` 仍可按需限制轮数，`0`
  或 `unlimited` 表示不限；网页服务继续透传该配置。
- 新增回归测试：构造 120 轮工具调用确认省略 `maxIterations` 时可完成；原有显式上限
  抛错测试保留。更新 `mac50g-agent` 说明中的 CLI 默认行为。
- `pnpm --dir tools test`（web 4、shared 16、agent 27、MCP 10）与 `git diff --check`
 通过；`pnpm --dir tools build` 通过。

## 2026-12-16 — 记录 0225 — 持久化 AI 助手对话记录

- 新增 `mac50g-agent/src/conversation-log.ts`：每次网页或 CLI 运行在
  `~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/`
  生成一个 JSONL 文件，可用 `MAC50G_AGENT_LOG_DIR` 覆盖；逐条记录 `run_start`、
  路由与手册/计算器分支的模型请求/响应（含系统提示、工具定义、消息快照、思考与流式
  正文）、模型错误、工具调用结果、`agent_setup`、读回证据和 `run_end`。API Key 不写入。
- `runAssistant` 与 `runAgent` 接受可选记录器，网页 `/api/run` 与 CLI 在每次运行创建并
  刷新记录；模型供应商公开实际模型名以写入 `run_start`。写入失败只告警，不中断助手。
- 新增 5 项记录测试，覆盖 JSONL 顺序与刷新、目录环境变量覆盖、计算器完整轮次/思考/工具/
  证据、手册检索与答复、检索失败错误记录。更新 `mac50g-agent` 与 AI 助手说明。
- `pnpm --dir tools test` 全部通过（web 4、shared 16、agent 32、MCP 10），
  `pnpm --dir tools build`、`git diff --check` 与 `codegraph sync .` 通过。

## 2026-12-16 — 记录 0226 — 修复 press_keys 连续同键间隔并设置默认节奏

- `CalculatorControlService` 原先以 `names.last != name` 判断是否等待，连续相同键（如
  `down,down,down`）都等于末项，导致 `intervalMs` 形同虚设、tap 零间隔入队并被 ROM
  漏掉。改为按位置判断，只在最后一个键后不等待，并为等待函数增加测试注入点。
- MCP `press_keys` 的 `intervalMs` 默认从 0 改为 100ms，`handleTool` 的回退值与 schema
  同步；相邻按键（包括连续同键）都会留出间隔。更新控制接口计划中的参数说明。
- 新增 Swift 回归测试验证重复键逐键等待、最后一个键后不等待；
  `swift test --disable-sandbox --filter CalculatorControlServiceTests`（27 项）与 MCP
  测试（10 项）通过。

## 2026-12-16 — 记录 0227 — 允许 AI 助手合并无分支连续按键

- 系统提示硬约束从“每次 press_keys 后都要读屏”改为“每段按键序列后读屏”：无分支的
  连续输入（数字、表达式、已知菜单路径）合并为一次 `press_keys` 调用后只读屏一次；
  菜单跳转、模式切换、长度不确定的列表翻页、出错恢复再分步确认。
- 保留手册检索说明，并声明检索片段中的旧“每次按键后读屏”提示以系统提示的分组按键
  策略为准；视觉模式的读屏指引同步改为每段序列后执行。
- 新增提示词回归测试；`pnpm --dir tools --filter @mac50g/agent test`（33 项）通过。

## 2026-12-16 — 记录 0228 — 修复含 π 代数表达式解码

- 真实 ROM 定积分结果对象中的 `0x39AC7` 是 π 符号常量；新增
  `RPL_ROM_SYMBOL_CONSTANTS`，该对象现解码为 `-((7*π-22)/7)`，LaTeX 输出 `\pi`。
  在 `docs/HP50G_RPL_COMMAND_TABLE.md` 补充地址证据。
- 移除代数解析器的可变元数消费逻辑：`AND`/`OR`/`XOR`/`+`/`*` 按入口表二元元数
  从栈顶弹出操作数，修正真实被积函数对象里 `+` 后接 `/` 时 `+` 吞掉下层节点导致
  `/` 缺少操作数的问题；被积函数现解码为 `X^4*(1-X)^4/(1+X^2)`。
- 新增两项真实 nibbles 回归测试；`pnpm --dir tools test` 全部通过（shared 18、mcp 10、
  agent 33、web 4）。

## 2026-12-16 — 记录 0229 — 结果读回一致后及时结束

- 第二次积分运行在得到精确结果后又花约 83 秒重复完整计算、数值验证和清理；系统提示
  新增约束：得到结果后用一次 `read_display_text` 或 `read_stack` 读回核对，读回明确且
  与预期一致时立即给出最终答案，不重复完整计算或额外数值验证。
- 新增提示词回归测试；`pnpm --dir tools --filter @mac50g/agent test`（34 项）通过。

## 2026-12-16 — 记录 0230 — 补充定积分操作步骤并同步分组按键规则

- 在 `hp50g-ch13-calculus.md` 增加经真实 ROM 2.15 验证的 ALG 栈参数定积分示例：
  `rightShift`+`tangent` 立即从栈顶取下限、上限、被积函数、积分变量，记录 `Too Few
  Arguments` 行为、`X` 数值变量的处理，以及 `R=`/`R~` 切换与 `evaluate` 数值核对；
  修正原“最快用 PREVAL / EQW 占位符”的含糊描述。
- 27 个章节 Markdown 与维护索引把“每次 press_keys 后读屏”统一改为“每段连续按键后读屏”，
  与系统提示的分组按键策略一致；用本机 Ollama 重建 `hp50g.sqlite`（27 份文档、296 个
  片段）。
- 离线关键词和混合检索均把定积分示例/规则排在相关查询首位，原有画正弦、求导、解方程
  步骤仍排各自查询首位；SQLite 完整性检查通过。
- `pnpm --dir tools test`（shared 18、mcp 10、agent 34、web 4）、`pnpm --dir tools build`、
  Python 7 项测试与 `git diff --check` 通过。

## 2026-12-16 — 记录 0231 — AI 页面渲染 Markdown 答复

- 前端引入 `markdown-it@14.3.4`（关闭原始 HTML，开启 linkify 与单换行），新增
  `src/markdown.ts`、`src/components/MarkdownContent.vue`；`App.vue` 的助手正文（流式
  answer 事件与最终 `msg.text` 回退）改用 Markdown 渲染，用户消息仍按纯文本显示。
- 增加 `.markdown-content` 样式（标题、列表、行内代码、代码块、引用、表格、链接、分隔线），
  宽表格横向滚动；更新测试配置、web 说明与 `pnpm-lock.yaml`。
- 新增 4 项渲染测试（标题/强调/列表/代码/表格、原始 HTML 转义、单换行与未闭合代码块、
  javascript 链接拦截）；`pnpm --dir tools --filter @mac50g/web test` 8 项、typecheck、
  build 与全套 `pnpm --dir tools test`（shared 18、mcp 10、agent 34、web 8）通过。

## 2026-12-16 — 记录 0232 — 向模型注入键位速查与常用菜单入口

- 新增 `mac50g-agent/src/key-legend.ts`，依据 `docs/HP50G_KEY_FUNCTIONS.md` 整理 51 键的
  主功能/左 Shift/右 Shift/ALPHA 速查与常用菜单入口（MTRW、EQW、MTH、CAT、CALC、ALG、
  MATRICES、BASE、S.SLV、NUM.SLV 等），并注入系统提示，避免模型每次任务重新搜索键位。
- 修正系统提示的 ALPHA 语义：`leftShift`/`rightShift` 是瞬时修饰键，用 `hold_key` 组合；
  `alpha` 是自锁键，按一次切换字母输入，不应按 `rightShift+alpha` 当按住修饰键使用。
- 补充状态检查与清理提示：`mode` 查看 RPN/ALG，头栏读取进制与 R=/R~，`rightShift+enter`
  切换精确/近似，`rightShift+three` 进入 BASE 菜单，`rightShift+backspace`/`soft6` 清栈。
- 新增键位速查回归断言；`pnpm --dir tools --filter @mac50g/agent test`（35 项）通过。

## 2026-12-16 — 记录 0233 — 解码负整数常量与整数向量矩阵

- `rpl-object.ts` 增加 `DOMATRIX`（`0x02686`）容器解析：标量序列解码为向量、行容器序列
  解码为矩阵，返回 `objectType=vector/matrix`、空格分隔的 `formula` 与 LaTeX；
  `stack-formula.ts` 将这两类结果同样并入 `read_stack`。
- 增加 ROM 负整数常量 `-1`～`-9`（`0x2739F` 起每步 12，经 ROM 对象载荷与符号验证），
  真实极限结果 `-1/6` 与含负数的矩阵现可完整解码。
- 新增真实 nibbles 回归测试（-1/6、[2 3 -1]、4×5 与 10×10 矩阵）；全套
  `pnpm --dir tools test` 通过（shared 21、mcp 10、agent 36、web 8）。

## 2026-12-16 — 记录 0234 — 补充矩阵/极限已验证配方并修正键盘提示

- `hp50g-ch10-matrices.md` 增加实测 Matrix Writer 配方：`leftShift`+`quote`（或
  `apps`→`eight`→`soft6`）打开，逐格 `值 enter` 后用 `right`/`down`/`left` 明确移动，
  换行后 `left`×(列数−1)，填完再 `enter` 回栈；补充 RPN 直接输入 `[ ]`/`[[ ]]`、
  `space` 分隔、`negate` 取负的键位。
- `hp50g-ch11-matrix-linear-algebra.md` 增加 RANK 实测路径（`leftShift`+`symbolic` 打开
  MTH → `2. MATRIX` → `2. NORM` → `7. RANK`）与 alpha 逐字输入备用方案，并增加
  b/A 解三元一次方程组的实测步骤（读回 `[2 3 -1]`）。
- `hp50g-ch13-calculus.md` 增加 RPN 极限实测配方（`lim (SIN(X)-X)/X^3` 得 `-1/6`），
  并将错误的“函数目录 `rightShift`+`four`”统一更正为 `CAT`（`rightShift`+`symbolic`）；
  `hp50g-ch05-algebraic-arithmetic.md` 同步更正。
- 用本机 Ollama 重建 `hp50g.sqlite`（27 份文档、299 个片段），关键词与混合检索均能
  优先返回 RANK/Matrix Writer/定积分/极限的新配方；SQLite 完整性检查与 Python 7 项
  测试通过。

## 2026-12-16 — 记录 0235 — 增加 prepare_calculator 一键状态规范化

- 新增 `mac50g-agent/src/calculator-state.ts`：`parseDisplayHeader` 从头栏解析 RPN/ALG、
  RAD/DEG、DEC/HEX 等进制与 R=/R~；`prepareCalculator` 依次释放按键、按 `on` 取消残留
  菜单/输入、按住 `rightShift` 按 `backspace`（CLEAR）清栈，再读回屏幕与栈深度并返回
  `cleared/displayText/stackDepth/mode/angle/base/exact`。
- `runAgent` 始终向模型暴露本地工具 `prepare_calculator`（不发给 MCP）；系统提示引导
  新任务开始前调用它规范化状态。隔离 ROM harness 验证 `rightShift`+`backspace` 可清空
  栈；新增 3 项单元测试，agent 测试 39 项通过。

## 2026-12-16 — 记录 0236 — 实测并降低 press_keys 默认间隔

- 用隔离应用实例（`CFFIXED_USER_HOME` 临时目录）向真实 ROM 连续注入 10 个相同按键做
  间隔实测：80/70/60ms 各 3 次均完整输入；40/30/20ms 会丢失重复键（5 键只保留 2～3 键）。
  60ms 是当前 `holdMs=60` 下实测可用下界，为保留余量将 MCP `press_keys` 默认
  `intervalMs` 从 100ms 降为 80ms（10×10 矩阵约 478 键可省约 9.6 秒），并同步文档与测试。
- 同一隔离实例中验证 `rightShift`+`backspace` 将栈深度从 3 清为 0，并确认头栏给出
 `ALG`/`HEX`/`R=` 状态。MCP 10 项测试通过。

## 2026-12-17 — 记录 0237 — 计算器任务自动预处理并注入状态

- `runAssistant` 对 calculator 路由默认设置 `autoPrepare: true`；`runAgent` 在进入模型
  循环前自动执行 `prepareCalculator`，以工具事件形式通知前端并写入对话日志，然后把
  `cleared/stackDepth/mode/angle/base/exact/displayText` 状态追加到首条用户消息。
  自动预处理不计入模型 `toolCallCount` 与按键序列；`prepare_calculator` 工具仍保留供中途
  重新清理。`autoPrepare: false` 可显式关闭。
- 系统提示改为说明任务开始前状态已自动规范化，不再要求模型在开头主动调用它。新增
  测试断言计算器路由会先执行预处理、消息包含状态、日志记录预处理事件；agent 39 项
  测试通过。

## 2026-12-17 — 记录 0238 — 建立基于真实 JSONL 日志的回放评测

- 从真实运行日志导出 2 个回放场景（`sqrt-169`、`limit-sin`），保存路由答复、模型响应
  序列、最终 `displayText`/`stack` 与期望的 `answer`/`keys`/`verified`/`toolCallCount`，
  放在 `tools/packages/mac50g-agent/test/fixtures/replay/`。
- 新增 `test/replay-eval.test.ts`：用顺序回放的 FakeProvider 与返回最终读回证据的
  FakeMCP，经 `runAssistant` 回放全部模型响应，断言路由、自动 `prepare_calculator`、
  工具循环、状态注入、答案/按键/验证标记与工具计数均与原日志一致。agent 测试 40 项通过。

## 2026-12-17 — 记录 0239 — 修正模式切换意图路由并合并手册检索库

- 调查发现“帮我将计算器设置为 alg / 帮我设置为 alg 模式”被路由为 `manual`，没有调用
  任何按键，最终只返回文字说明。根因是 `ROUTE_PROMPT` 把“设置”归入 manual 且缺少
  动作请求示例；现明确区分“如何/怎么/是什么”类提问归 manual，“帮我/请/把……设为/
  切换到/清空/执行/计算”类实际操作归 calculator，并加入 ALG 模式切换与弧度制例子。
- `searchManual` 不再在 `operation=false` 时跳过摘要库：只要本地 PDF 完整库与摘要 SQLite
  同时存在，手册问答也合并两者（摘要前 3 + PDF 前 3）。此前 manual 分支只查 PDF，
  导致 ch01 中已有的 `mode` 切换步骤完全未被检索。
- `hp50g-ch01-getting-started.md` 增加“把计算器设置为 ALG / RPN 模式”实操步骤
  （`mode` → `soft2` @CHOOS → `up/down` 选 Algebraic/RPN → `soft6` @OK 两次），并重建
  摘要库（27 份文档、300 个片段）；离线关键词/混合检索及 operation 查询都将该步骤排在首位。
- 新增路由提示词与手册合并查询回归测试；全套 `pnpm --dir tools test`（shared 21、mcp 10、
  agent 42、web 8）、`pnpm --dir tools build`、Python 7 项测试通过。

## 2026-12-17 — 记录 0240 — 让 AI 触发打印并读回 HP 82240B 纸带

- 调查“打印全部的内容到打印机”日志：该请求路由为 manual，且知识库没有任何打印章节，
  只回复无法给出步骤。给 `ROUTE_PROMPT` 增加“打印屏幕/栈/对象到 HP 82240B 打印机”的
  calculator 示例；系统提示补充打印流程。
- 新增宿主 JSON-RPC 白名单工具 `read_printer`：通过 control query mailbox 在 worker
  空闲点处理 `printerPipeline`（不能 `queue.sync`，否则与持续运行的核心死锁），用
  `HP82240PaperTextDecoder` 解码纸带，返回 available/bytes/lineCount/graphicsLineCount/text。
  MCP 工具、get_capabilities 的 tools、Web 工具摘要同步扩展为 9 个工具。
- 新增 `hp50g-ch28-printing.md`：Print display 菜单路径（APPS→2→3）与 RPN 下用 ALPHA
  输入 PRST 打印全部栈对象，并说明 read_printer 的整卷语义和图形行 text 为空。重建
  `hp50g.sqlite`（28 份文档、305 个片段），关键词检索“打印全部的内容到打印机”首位为
  打印章节。
- 隔离真实 ROM 验证：APPS→2→3 Print display 后 `read_printer` 的 bytes 0→1350、
  lineCount 10、graphicsLineCount 10；切 RPN 后 ALPHA 输入 PRST 打印栈文本，bytes 增至
  1439，text 出现 `1: 34`、`2: 12` 等行。
  mcp 11、agent 42、web 9）与 build、Python 7 项通过。

## 2026-12-17 — 记录 0241 — 蜂鸣器 BEEP 编曲意图路由与配方

- 两条新日志“用蜂鸣器编个曲子”“用蜂鸣器编 EVA主题曲”都被路由为 manual，没有任何按键；
  根因是 ROUTE_PROMPT 缺蜂鸣器动作示例，知识库也没有 BEEP 语法或 RPL 编曲步骤。
- ROUTE_PROMPT 增加“用蜂鸣器编个曲子”“用 BEEP 播放一段旋律”属于 calculator 的示例；
  系统提示增加 BEEP 参数（栈层 2 频率 Hz 1–15000 整数、栈层 1 时长秒）、单音与程序方式、
  `_Beep` 检查及不要空口声称听到声音的约束。
- 新增 `hp50g-ch29-beep-melody.md`：`BEEP` 从栈取频率/时长，RPN 下以 `440 .5` 入栈并用
  ALPHA 序列输入 `BEEP`；`rightShift+add` 插入 `« freq dur BEEP ... »` 程序后按 evaluate 播放。
  重建 `hp50g.sqlite`（29 份文档、309 个片段）；关键词检索两条原始意图均把新章节排第一。
- 隔离真实 ROM 验证（RPN）：440/.5 入栈后 ALPHA 输入 BEEP 并 enter，参数被消耗、栈清空且
  无报错；用 `rightShift+add` 建程序并收入 `« 440 .5 BEEP »`，按 evaluate 后程序对象消失、
  栈清空回到主界面，确认程序控制路径可用。
- 全套 `pnpm --dir tools test`（shared 21、mcp 11、agent 42、web 9）、build、Python 7 项通过。

## 2026-12-19 — 记录 0242 — cancel 按来源释放键盘

目的：

- 控制口 `cancel` 原先走全量 `cancelKeyboardInput()`，会松开用户正在按住的键。
  若把取消实现成“整批命令截断”，同一 mailbox 里尚未应用的用户按键也会被丢掉。

文件：

- `Sources/Mac50gHost/KeyboardInputState.swift`
- `Sources/Mac50gHost/KeyboardInputPipeline.swift`
- `Sources/Mac50g/EmulatorSession.swift`
- `Sources/Mac50g/CalculatorControlService.swift`
- `Tests/Mac50gHostTests/KeyboardInputPipelineTests.swift`
- `Tests/Mac50gHostTests/KeyboardInputStateTests.swift`
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`

行为：

- 管道按取消命令逐个设屏障。全量 `cancel` 仍丢弃屏障前未应用的按键并释放全部来源。
- `cancelControl` 只释放 `tap/` 与 `host/control/`，同一批里的用户按键仍会应用，未应用的
  AI tap 与 control 按住键不会先打进矩阵。
- `cancelUser` 只释放用户来源，同一批里的 AI tap 与 control 按键仍会应用。锁定普通输入时用它，
  避免异步通知里的全量取消冲掉已经开始的 AI 按键。
- 控制口 `cancel` 改为调用 `cancelControlKeyboardInput()`。窗口失焦等用户路径仍走全量取消。

验证：

- `swift test --filter 'KeyboardInputPipelineTests|KeyboardInputStateTests|CalculatorControlServiceTests'`
  通过。新增同批用户按键保留、control/tap 释放，以及 `cancelSources` 只松开匹配来源的用例。

限制与下一步：

- 按键间隔仍在控制连接上睡眠，进行中的 `press_keys` 还不能被 `cancel` 打断。下一步处理这件事。

## 2026-12-19 — 记录 0243 — 非法键名整段拒绝 press_keys

目的：

- 未知键名原先只记入 `rejected`，已知键仍会注入，半截序列已经改变计算器状态。

文件：

- `Sources/Mac50g/CalculatorControlService.swift`
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`

行为：

- 先解析整段键名。任一键不在权威键表中就返回 `-32602`，并列出全部未知键名，一个键也不注入。
- 全部合法时仍返回 `accepted` 和空的 `rejected`，已有客户端不用改解析。

验证：

- `swift test --filter CalculatorControlServiceTests/pressKeys` 通过。
  `pressKeysRejectsEntireSequenceWhenAnyKeyUnknown` 断言中间出现 `bogus` 时 `tappedKeys` 为空。

限制与下一步：

- `hold_key` 对单个未知键仍返回 `accepted: false`，不在这次范围内。
- 下一步：按键间隔不再堵住控制口，`cancel` 能打断尚未注入的剩余键。

## 2026-12-19 — 记录 0244 — press_keys 等待不再堵住 cancel

目的：

- `press_keys` 在处理连接的线程上 `Thread.sleep`，而 accept 循环又在同一条队列里，
  一段按键序列期间 `cancel` 和读屏都进不来。

文件：

- `Sources/Mac50g/CalculatorControlService.swift`
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`

行为：

- accept 循环只接收连接，每个连接在独立队列上处理。监听 backlog 提到 16，监听 socket 设为非阻塞并一次取完已排队的连接。
- 按键序列开始前校验完整键名。间隔等待使用 `NSCondition`，`cancel` 增加代数并唤醒等待，尚未注入的键不再发出。
- 同一时刻只有一段 `press_keys`。结果增加 `cancelled`。成功时仍返回 `accepted` 和空的 `rejected`。
- 测试可以注入不等待的间隔回调；缺省路径才会睡到超时或被取消。

验证：

- `swift test --filter CalculatorControlServiceTests` 中与 press/cancel/socket 相关的用例通过。
- `secondConnectionCanCancelWhilePressKeysWaits`：第一键已注入后，另一条连接的 `cancel` 在间隔结束前返回，后续键没有注入。
- `defaultIntervalWaitReturnsWhenCancelled` 和 `cancelDuringInjectedWaitDropsKeysNotYetPressed` 覆盖条件等待与注入等待。

限制与下一步：

- 已经交给 worker 的当前 tap 仍会走完自己的保持时间；`cancel` 会释放其来源。
- 下一步：输入锁使用令牌，避免失败的锁定方把别人的锁解开，并在解锁时恢复状态栏。

## 2026-12-19 — 记录 0245 — 输入锁只由持有者放开

目的：

- AI 运行期间要挡住普通键盘，但不能让一次失败的解锁把另一段任务的锁清掉。
- 锁定时如果走全量取消，异步通知可能把已经开始的 AI 按键一起松开。

文件：

- `Sources/Mac50g/CalculatorControlService.swift`
- `Sources/Mac50g/CalculatorKeyboardCoordinator.swift`
- `Sources/Mac50g/CalculatorViewController.swift`
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`
- `tools/packages/shared/src/types.ts`
- `tools/packages/mac50g-mcp/src/tools.ts`

行为：

- `lock_input` 返回 token，并调用 `cancelUserKeyboardInput` 只松开用户来源。重复锁定失败。
- `unlock_input` 必须带同一个 token。未锁定时幂等成功。token 不匹配则保持锁定。
- 省略 `ttlMs` 时 180 秒后自动放开，最长 1 小时。到期只解除输入锁，不取消 AI 按键。
- 协调器在锁定期间让 `isInputScopeActive` 为假，并只清界面上跟踪的用户键。
- 状态栏显示“AI 正在操作 · 普通键盘输入已锁定”。运行状态刷新不会把它盖掉；解锁后恢复原来的文字，随后的状态回调再写回实时状态。
- 共享工具名补上宿主已经提供的 `read_printer`，并加入 `lock_input` / `unlock_input`。

验证：

- `swift test --filter 'CalculatorControlServiceTests/lockInput|CalculatorControlServiceTests/capabilities'` 通过。
  覆盖重复锁定、错误 token、缺 token、到期后 `inputLocked` 变回 false，以及每次成功锁定都会取消用户来源。

限制与下一步：

- 模型工具面还没有隐藏这两个工具。下一步由助手会话负责加锁、解锁和取消，不让模型自己调用。

## 2026-12-19 — 记录 0246 — 助手运行有单一会话、默认上限和可取消的停止

目的：

- 停止按钮只断开浏览器时，计算器和模型调用还会继续。
- 网页和命令行默认不限制模型轮数。多个 `/api/run` 会同时操作同一台计算器。
- 取消、解锁如果散落在好几层 `finally` 里，失败的锁定会把别人的锁解开。

文件：

- `tools/packages/mac50g-agent/src/abort.ts`
- `tools/packages/mac50g-agent/src/limits.ts`
- `tools/packages/mac50g-agent/src/calculator-session.ts`
- `tools/packages/mac50g-agent/src/assistant.ts`
- `tools/packages/mac50g-agent/src/agent.ts`
- `tools/packages/mac50g-agent/src/web.ts`
- `tools/packages/mac50g-agent/src/index.ts`
- `tools/packages/mac50g-agent/src/mcp-client.ts`
- `tools/packages/mac50g-agent/src/calculator-state.ts`
- `tools/packages/mac50g-agent/src/verify.ts`
- `tools/packages/mac50g-agent/src/events.ts`
- `tools/packages/mac50g-agent/src/providers/provider.ts`
- `tools/packages/mac50g-agent/src/providers/claude.ts`
- `tools/packages/mac50g-agent/src/providers/openai.ts`
- 对应测试、`tools/packages/mac50g-agent/README.md`
- `tools/packages/mac50g-mcp/test/tools.test.ts`
- `tools/ai-assistant/web/src/App.vue`
- `tools/ai-assistant/web/src/types.ts`

行为：

- `CalculatorSession` 是计算器任务唯一的锁和取消所有者。`lock_input` 成功才记下 token；结束时先 `cancel` 再按 token `unlock`。锁定失败不会调用这两者。
- `runAssistant` 把父信号和墙钟超时合成一个 `AbortSignal`，传给路由、模型、手册进程和 MCP。停止、断开或超时都会变成 `RunStopped`。
- 网页同一时刻只接受一个 `/api/run`，第二个返回 409。停止按钮改为 `POST /api/cancel`，连接保持到服务端写出取消事件和读回。
- 命令行默认 24 轮、180 秒。`0` 或 `unlimited` 仍表示不限。`runAgent` 在调用方省略上限时保持不限，回放测试显式使用 80 轮。
- 超限或取消的错误带上已经执行的按键。模型工具面不包含 `lock_input` / `unlock_input`。
- `prepareCalculator` 改为选项对象，取消信号能打断清栈等待。缺省仍会清栈，下一步再改成默认保留栈。

验证：

- `pnpm --filter @mac50g/agent test` 48 项通过。其中包括：锁定失败不解锁、超时中止卡住的路由、默认 24 轮错误含已执行按键、`/api/cancel` 之后的调用顺序是 `cancel`、`unlock_input`、读屏、读栈，以及第二个 `/api/run` 返回 409。
- `pnpm --filter @mac50g/mcp test` 12 项通过。`pnpm --filter @mac50g/web typecheck` 通过。

限制与下一步：

- 自动预处理仍会清栈。下一步改为默认只读状态，只有用户本轮明确要求才清栈。

## 2026-12-19 — 记录 0247 — 计算器任务默认不清栈

目的：

- 每次计算器任务都会按 ON 再右移+退格清栈。下一句计算会毁掉上一句的栈，也没有用户确认。

文件：

- `tools/packages/mac50g-agent/src/calculator-state.ts`
- `tools/packages/mac50g-agent/src/agent.ts`
- `tools/packages/mac50g-agent/src/system-prompt.ts`
- `tools/packages/mac50g-agent/test/calculator-state.test.ts`
- `tools/packages/mac50g-agent/test/assistant.test.ts`
- `tools/packages/mac50g-agent/test/agent.test.ts`

行为：

- 任务开始只 `cancel` 释放 AI 按键，然后读屏幕和状态。不再自动按 ON 或 CLEAR。
- `prepare_calculator` 只有 `clearStack: true` 才执行清栈序列。模型这样调用时，还必须能从用户本轮原话看出清空、重置或重新开始。
  “如何清空栈”和“清除错误”不会放行。
- 系统提示改为：on 用来离开菜单或取消半截输入，不是清栈。

验证：

- `pnpm --filter @mac50g/agent test` 51 项通过。
- 默认准备的调用是 `cancel`、读屏、读状态。用户只说“计算 12×34”时，模型请求清栈不会注入任何清栈键。

限制与下一步：

- 没有单独的确认对话框。清栈依据用户本轮原话，而不是再弹一次按钮。
- 下一步：`verified` 必须是答复和读回一致，而不只是屏幕上有字。

## 2026-12-19 — 记录 0248 — verified 改为答复与读回一致

目的：

- 只要屏幕或栈有任意文字就标“已由计算器验证”。模型心算后用户仍会看到绿色标记。

文件：

- `tools/packages/mac50g-agent/src/verification.ts`
- `tools/packages/mac50g-agent/src/verify.ts`
- `tools/packages/mac50g-agent/src/agent.ts`
- `tools/packages/mac50g-agent/src/events.ts`
- `tools/packages/mac50g-agent/src/providers/claude.ts`
- `tools/packages/mac50g-agent/src/providers/openai.ts`
- `tools/packages/mac50g-agent/test/verification.test.ts`
- `tools/packages/mac50g-agent/test/fixtures/replay/limit-sin.json`
- `tools/packages/mac50g-agent/test/replay-eval.test.ts`
- `tools/ai-assistant/web/src/App.vue`

行为：

- `verified` 仅当答复里的数值或公式能对上栈顶 `formula`/`text`，否则对上屏幕正文。`13` 与 `13.`、`1.3E1` 视为同一个数。`13` 不会误配 `130`。
- 另外返回 `readBack`：有读回但答复不一致。界面分别显示绿色“已由计算器验证”、琥珀色“已读回，但与答复不一致”和“未能从计算器读回”。
- 不一致且还有迭代余量时，把差异回喂模型，最多 2 次。回放评测关闭回喂，因为夹具只有脚本化的最后一轮。
- `limit-sin` 夹具的栈对象没有 text/formula，屏幕文字也不是 `−1/6`，按新规则不再标 verified。

验证：

- `pnpm --filter @mac50g/agent test` 中核对、回喂和回放用例通过。屏幕是 13、答复是 12 时不验证；下一轮改成 13 后验证。

限制与下一步：

- 分数在屏幕上拆成上下两行时，现有文字读回对不上 `−1/6`。这需要栈对象自己带 text 或 formula，而不是从像素猜。
- 下一步：把近期对话文本送进下一轮，并回放思考模式的 thinking / reasoning_content。

## 2026-12-19 — 记录 0249 — 多轮文本上下文与思考块回放

目的：

- 界面留着历史，但每次请求只送当前一句，追问会失忆。
- Claude 思考模式的后续请求丢掉 thinking 块；DeepSeek 的 `reasoning_content` 也没有带回。非思考 Claude 的 `max_tokens` 只有 1024。

文件：

- `tools/packages/mac50g-agent/src/history.ts`
- `tools/packages/mac50g-agent/src/assistant.ts`
- `tools/packages/mac50g-agent/src/agent.ts`
- `tools/packages/mac50g-agent/src/web.ts`
- `tools/packages/mac50g-agent/src/providers/provider.ts`
- `tools/packages/mac50g-agent/src/providers/claude.ts`
- `tools/packages/mac50g-agent/src/providers/openai.ts`
- `tools/packages/mac50g-agent/test/history.test.ts`
- `tools/ai-assistant/web/src/App.vue`
- `tools/ai-assistant/web/src/types.ts`

行为：

- 网页提交时带上此前的用户和助手可见文本。服务端只接受这两种角色，默认保留最近 8 轮、每轮 2000 字、合计 8000 字，丢掉更旧的。按键轨迹不进入下一轮。
- 路由看到“最近对话”和“本轮请求”。计算器循环把这些文本放在本轮意图前面。手册回答同样带上文本历史。
- Claude 工具轮把上一轮完整 content（含 thinking 与 signature）原样放进下一次请求。非思考 `max_tokens` 提到 4096，思考模式 8192。`stop_reason=max_tokens` 时报截断，不执行半截工具调用。
- OpenAI/DeepSeek 在思考或收到 `reasoning_content` 时，把该字段随 assistant 工具消息回传。`finish_reason=length` 同样报截断。

验证：

- `pnpm --filter @mac50g/agent test` 56 项通过。追问“再加 1”会出现在路由和计算器消息里，消息体不含 `press_keys`。
- Claude thinking 块和 DeepSeek `reasoning_content` 的第二轮请求体有对应用例。
- `pnpm --filter @mac50g/web typecheck` 通过。

限制与下一步：

- 历史存在浏览器内存里，刷新页面后消失。服务端不保存会话。
- 没有对真实供应商思考接口做在线调用，协议测试停在请求体映射。

## 2026-12-19 — 记录 0250 — verified 匹配避免正负号误判

目的：

- `assessConsistency` 的 token 边界把 `-` 当成分隔符，答复 `-13` 会被读回 `13`
  误标为已由计算器验证；负分数 `-1/6` 对 `1/6` 也会误判。

文件：

- `tools/packages/mac50g-agent/src/verification.ts`
- `tools/packages/mac50g-agent/test/verification.test.ts`

行为：

- `containsToken` 的边界判断把正负号也视为数值 token 的一部分，`-13` 对 `13`、
  `-1/6` 对 `1/6` 不再通过；符号一致时仍通过，`13.`、`1.3E1` 等原有用例不变。
- 数值匹配仍由既有 NUMBER 正则按数值比较，不改动读回值的来源选择。

验证：

- `pnpm --dir tools --filter @mac50g/agent test` 56 项通过，新增负数、Unicode 负号、
  负分数和同号仍通过的断言。

## 2026-12-19 — 记录 0251 — 放宽默认迭代上限至 64 轮

目的：

- 此前默认 24 轮会把仓库真实 `limit-sin` 回放（57 条模型响应）截断；回放测试被显式
  调到 80 轮掩盖了这个问题，实际网页和 CLI 默认路径会在同类任务中途中止。

文件：

- `tools/packages/mac50g-agent/src/limits.ts`
- `tools/packages/mac50g-agent/src/index.ts`
- `tools/packages/mac50g-agent/README.md`
- `tools/packages/mac50g-agent/test/run-control.test.ts`
- `tools/packages/mac50g-agent/test/conversation-log.test.ts`
- `tools/packages/mac50g-agent/test/replay-eval.test.ts`

行为：

- `DEFAULT_MAX_ITERATIONS` 从 24 调到 64；`--max-iterations` 的帮助文案和 README
  同步。`runAgent` 未传上限时仍保持不限，`0`/`unlimited` 仍可显式解除产品入口上限。
- 回放测试删掉显式 `maxIterations: 80`，改用默认 64 轮跑满 57 条响应，防止默认值
  再被调低到不足以完成已验收任务。

验证：

- `pnpm --dir tools --filter @mac50g/agent test` 56 项通过，包括 64 轮上限停止断言、
  对话记录中的 `options.maxIterations` 和 `limit-sin` 全量回放。

## 2026-12-19 — 记录 0252 — 历史裁剪后保证以用户消息开头

目的：

- `boundTranscript` 的 `slice(-maxTurns)` 和按总字数继续前移可能从一方助手消息开始；
  过滤空助手答复或上下文本身不成对时也可能出现。严格校验首条角色的 Messages 兼容端
  会因此拒收整个请求。

文件：

- `tools/packages/mac50g-agent/src/history.ts`
- `tools/packages/mac50g-agent/test/history.test.ts`

行为：

- 完成轮数和总字数裁剪后，移除开头连续的 assistant 消息；若没有保留的用户消息就返回空
  历史。仍只带用户与助手的可见文本，不引入按键或工具轨迹。

验证：

- `pnpm --dir tools --filter @mac50g/agent test` 57 项通过；新增按轮数裁剪、按字数裁剪
  和只剩 assistant 时清空历史的断言。

## 2026-12-19 — 记录 0253 — 收紧 verified 核对并补齐 reasoning_content 回放

目的：

- 复核发现 `NUMBER` 的 `[+-−]` 未转义 `-` 而形成字符范围，会把前置标点吞进数值
  （`结果:1.3E1` 解析失败、`1,000` 被当成 `1` 命中）；栈上有旧值时，模式切换等
  非数值答复也会被标为“不一致”并回喂重试两轮。
- OpenAI 没有返回 `reasoning_content` 时仍回传空字段；DeepSeek 思考模式带 tools 时，
  final 答复和追问历史的 `reasoning_content` 没有回传，会返回 400。

文件：

- `tools/packages/mac50g-agent/src/verification.ts`
- `tools/packages/mac50g-agent/src/agent.ts`、`events.ts`、`assistant.ts`
- `tools/packages/mac50g-agent/src/history.ts`
- `tools/packages/mac50g-agent/src/providers/openai.ts`、`provider.ts`
- `tools/ai-assistant/web/src/App.vue`、`types.ts`
- 对应 `verification.test.ts`、`history.test.ts`、`agent.test.ts`

行为：

- `NUMBER` 改为显式符号字符类并支持逗号千分位，`normalize` 同步去掉合法千分位
  分隔符；负号、Unicode 负号和科学计数法号位不再串号。
- `assessConsistency` 增加 `mismatch`：只有读回值与答复明确数值冲突时才回喂模型；
  非数值答复 `verified=false, mismatch=false`，网页显示“已读回，未做数值核对”，
  不再显示“与答复不一致”。
- 只有实际收到非空 `reasoning_content` 才写 replay；final 响应也带 replay，验证重试
  保留该 assistant 回放；多轮历史把上一轮 `activity` 中的 reasoning 作为
  `reasoningContent` 回传（每轮上限 8000 字），无工具调用的助手消息也回放该字段。

验证：

- `pnpm --dir tools --filter @mac50g/agent test` 61 项通过；
  `pnpm --dir tools --filter @mac50g/web typecheck` 通过。
- 新增负数/千分位/紧邻标点解析、非数值不回喂、final replay 与历史 reasoning 回放
  的断言。

## 2026-12-19 — 记录 0254 — 让连接与工具发现阶段响应取消

目的：

- Stop/墙钟超时覆盖不到 `openCalculator()`（真实路径是 MCP `connect`）和
  `listTools()`；连接或握手卡住时任务不结束，网页单飞锁会一直占用。

文件：

- `tools/packages/mac50g-agent/src/abort.ts`
- `tools/packages/mac50g-agent/src/mcp-client.ts`
- `tools/packages/mac50g-agent/src/assistant.ts`、`agent.ts`、`web.ts`、`index.ts`
- `tools/packages/mac50g-agent/test/run-control.test.ts`

行为：

- 新增 `abortable`：对不感知 signal 的 Promise 用同一取消原因拒绝等待。
  `MCPToolHandle.listTools(signal)`、`Mac50gMCPClient.connect(signal)` 和
  `openCalculator(signal)` 全链传递 signal；SDK 的 `connect`/`listTools` 请求也带
  `{ signal }`。
- 即使注入的 `openCalculator`/`listTools` 忽略 signal 或永远不结算，墙钟超时也会
  立即结束等待并走原有清理（先解锁再结束任务）。

验证：

- 新增 `openCalculator` 挂起和 `listTools` 挂起两个 30ms 超时用例；后者同时断言
  `unlock_input` 被调用。agent 测试通过。

## 2026-12-19 — 记录 0255 — 补齐输入锁的响应丢失与过期取消边界

目的：

- 超时恰好发生在 `lock_input` 已到宿主、但客户端还没拿到响应 token 时，无法解锁；
  旧任务在 TTL 过期、新任务拿到锁之后，`close()` 仍会发全局 `cancel`，可能打断新任务
  正在执行的 `press_keys`。

文件：

- `tools/packages/mac50g-agent/src/calculator-session.ts`
- `tools/packages/mac50g-agent/test/run-control.test.ts`
- `tools/packages/mac50g-mcp/src/tools.ts`、`test/tools.test.ts`
- `Sources/Mac50g/CalculatorControlService.swift`
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`

行为：

- `lock()` 发出不带 signal 的 `lock_input` 请求，用 `abortable` 等待结果；取消先到时，
  迟到的 token 响应会立即调用 `unlock_input`，不必等 210 秒 TTL。
- `CalculatorSession.close()` 的 `cancel` 带上当前 token。宿主 `cancel` 在带 token
  时只接受当前锁持有者，已过期或 token 不匹配返回 `cancelled=false` 且不改按键/epoch；
  不带 token 的模型 `cancel` 行为保持兼容。MCP `cancelSchema` 增加可选内部 token 字段。

验证：

- 新增 `lock_input` 迟到 token 补解锁、`close()` 带 token、过期 token 不能取消新
  持有者（Swift）以及 MCP token 透传用例；agent、mcp 与相关 Swift 测试通过。

## 2026-12-19 — 记录 0256 — 修复控制 socket 关闭竞态与断连 SIGPIPE

目的：

- 新增并发取消测试后，全量 `Mac50gAppTests` 偶发 `secondConnectionCanCancelWhilePressKeysWaits`
  等待超时，或测试进程被 SIGPIPE（signal 13）终止。
- `stop()` 在 `source.cancel()` 后立刻 `close(listenSocket)`，异步 cancel handler
  又 `close(socketFD)` 一次；其间文件描述符被下一连接复用时，可能被误关。
  客户端在响应写出前断开时，对端 `send` 也会收到 SIGPIPE。

文件：

- `Sources/Mac50g/CalculatorControlService.swift`
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`

行为：

- `stop()` 只把 `listenSocket` 置空并 unlink 路径，唯一的 `close(listenSocket)`
  留给 DispatchSource 的 cancel handler，避免重复关闭。
- 每个已接受的控制连接在 handoff 时设置 `SO_NOSIGPIPE`，对端断开后由 `send`
  返回错误并关闭连接；测试客户端 socket 同样设置该选项，避免测试进程被信号带走。
- 新增 `peerDisconnectWhileWritingResponseDoesNotBreakService`：客户端收到第一键后
  关闭，服务端继续在响应阶段写入，随后新连接仍能读到 `get_capabilities` 结果。

验证：

- `swift test --filter CalculatorControlServiceTests` 通过（含新断连用例）。
- 修复后 `swift test --filter Mac50gAppTests` 连续 20 次通过；修复前同一命令曾多次
  出现超时或 SIGPIPE。

## 2026-12-19 — 记录 0257 — 修复 accept 继承 O_NONBLOCK 导致控制 socket 立即断开

目的：

- 实际启动 `dist/Mac50g.app` 后，网页助手报
  `无法连接 .../control.sock：write EPIPE`；直接对 live socket 发 `get_status` 也稳定复现。
- 监听 socket 为做非阻塞 `accept` 循环设置了 `O_NONBLOCK`；macOS 上 accept 出的连接
  会继承该标志，`serve` 的第一次 `read` 在客户端稍晚发请求时立即 EAGAIN，
  `count <= 0` 被当成断连并关闭连接。新并发测试偶发超时也是这个竞态。

文件：

- `Sources/Mac50g/CalculatorControlService.swift`
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`
- `docs/DEVELOPMENT_LOG.md`

行为：

- `handoff` 在入队前把 accepted fd 的 `O_NONBLOCK` 清掉，恢复阻塞读；`read` 返回
  `EINTR` 时重试而不是当成断连。`SO_NOSIGPIPE` 保留。
- 新增 `acceptedConnectionWaitsForDelayedFirstRequest`：连接后等 100ms 再发请求，
  必须仍能收到响应；该用例在修复前会关闭连接而失败。

验证：

- `swift test` 全量通过（44 项 App 测试，含新延迟请求用例）。
- 重新构建并启动 `script/build_and_run.sh verify` 后，用 `ControlSocketClient`
  请求 `get_status`/`get_capabilities` 成功；ROM 加载后 `romLoaded=true`，51 键、
  11 工具完整返回。

## 2026-12-19 — 记录 0258 — 空白 LCD 跳过 Vision OCR，避免 read_display_text 卡住

目的：

- 实际计算任务停在 `prepare_calculator`，日志显示 `read_display_text` 等待
  `ControlSocketClient` 的 30 秒超时；统一日志里 `CRImageReader.init` 到
  `results(...)` 间隔约 25 秒，而当时 LCD 帧 10480 像素中 1 的数量为 0。
- `read_display_text` 在字形匹配为空时无条件降级 Vision OCR；关机/空白屏本来没有
  文字，却可能因 OCR 冷启动超过 30 秒而卡住任务，也占着控制 gate 阻碍取消。

文件：

- `Sources/Mac50g/CalculatorControlService.swift`
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`
- `docs/DEVELOPMENT_LOG.md`

行为：

- 取到 LCD 帧后若没有任何墨迹像素（`pixels.contains(1) == false`），直接返回
  `available=true, text="", method="blank", averageConfidence=1.0`，不进入字形
  匹配和 Vision 路径。非空帧路径不变。
- 原有两个依赖 Vision 降级的测试改用“最底行单个墨点”（字高放不下，字形匹配必为
  空）的帧；新增 `readDisplayTextBlankScreenSkipsVision` 锁定空白帧不再调用 OCR。

验证：

- `swift test` 全量通过（45 项 App 测试）。
- 新增 6 项 `readDisplayText*` 定向用例全部通过；重建并启动
  `script/build_and_run.sh verify` 后，`read_display_text` 约 400ms 返回当前屏幕
  字形文本（`method="glyph"`）。

## 2026-12-19 — 记录 0259 — 将高级用户参考手册和命令索引接入知识库

目的：

- 补充 HP 50g/49g+/48gII《Advanced User’s Reference Manual》第 2 版的原文，
  让 AI 能直接获取命令参数、栈输入输出、系统标志及原厂菜单路径。

实现：

- 向本地 `knowledge-base/local/manuals.sqlite` 追加全部 693 页原文，生成 1249 个
  1024 维正文向量。原用户指南的 887 页、892 个正文向量和 5538 个视觉向量继续可用。
- `build-pdf.py` 按第 3 章命令标题合并跨页内容，并提取附录 I 的菜单路径；
  精确命令查询优先返回完整条目与对应菜单路径，保留物理页和印刷页范围。
  普通正文仍支持关键词和语义混合检索，未完成向量索引的原文也可使用关键词。
- 从 Qwen 官方重新下载 Q8_0 GGUF，校验权重 SHA-256 与原模型一致，并恢复本机
  Ollama 模型。两次导入的 manifest 摘要不同，复算原指南 26 个正文、16 个视觉及
  16 个摘要向量全部逐字节一致。因此只将这两个已验证摘要视为兼容。
- 根据高级参考手册印刷页 3-191 更正旧矩阵摘要的 RANM 随机整数分布，并重建
  29 个章节、309 个片段的发布摘要 SQLite。

验证：

- 本地全文库 SQLite 完整性与外键检查通过。目录与命令索引的名称、起始物理页
  逐条一致，共 777 条说明（231 条跨页）、818 条不同命令的菜单路径，685 页
  具有明确印刷页码。
- 通过 AI 助手实际 `searchManual` 入口检索「计算一个 5x5 随机矩阵的 rank」，
  约 0.92 秒同时返回 RANM（3-191）和 RANK（3-190 至 3-191）的完整说明及菜单
  路径；另实测 RANM、RANK、→LIST、BEEP 的混合检索均命中。
- Python 知识库 10 项测试通过；Agent 65 项测试、网页 typecheck 与 `swift build` 通过。
  向量生成并行期间网页取消测试等待超时，生成完成后独立重跑全部 Agent 测试通过。
- 本次高级参考手册完成原文、命令及正文向量索引，尚未逐页生成视觉解读。
  本地全文数据库及原手册依照参考资源规约留在 Git 忽略目录。

## 2026-12-19 — 记录 0260 — 修复带尺寸的随机矩阵命令召回

- 真实任务「生成随机 10 x 10 矩阵并计算其 rank」自动检索时只精确召回 RANK；
  修复中文随机矩阵的尺寸识别，兼容 x、×、*、乘等分隔符。
- 小写英文检索短语 `menu path` 不再被当成 MENU、PATH 两条命令，
  独立查询及明确写出的大写命令仍优先召回。
- 本地实际知识库验证失败原句同时返回 RANM、RANK，补查 RANM 菜单入口时
  不再误取 MENU、PATH；Python 知识库 10 项测试通过。现有 SQLite 无需重建。

## 2026-12-19 — 记录 0261 — 增加 RPN 直接录入并等待真实运算完成

目的：

- 用户「生成随机 10 x 10 矩阵并计算其 rank」在 86 秒后耗尽 64 轮；
  轨迹显示模型误用逗号和重复列表括号、只对 RANM 首字母使用 ALPHA，随后在
  多层菜单中误执行 →DIAG，未生成该次请求的矩阵。
- 模型自由拼接按键时多次读屏、再思考，实际执行时间远小于模型往返时间。

实现：

- AI 代理增加 `enter_rpn`，在 RPN 主栈中接受单个非负整数、整数列表及大写字母
  数字命令。自动编译为真实 HP 50g 键名，一次 `press_keys` 送入 ROM；
  命令逐字附加 ALPHA，列表通过一次左 Shift+ADD、空格和 ENTER 录入。
- 宿主 `get_status` 增加 `cpuIdle` 和 `keyboardPending`，分别来自核心的
  SHUTDN 状态及 worker 排队/执行中的 tap。新的录入工具等待按键队列排空和 CPU
  休眠后再读取 LCD 和栈，避免把计算中的临时栈对象当成结果。
- 系统提示修正 ALPHA 与列表输入规则，优先使用直接录入，避免重复截图。
  自动准备状态补充关机字段，工具事件与最终结果记录真实按键；网页显示 RPN
  输入及其读回证据。

验证：

- 使用独立真实 ROM C ABI 冷启动切换 RPN，实测 80ms 键间隔和 60ms 保持：
  `leftShift add one zero space one zero enter` 入栈尺寸列表，
  逐字 ALPHA 输入 RANM 后从真实对象 nibbles 解码出 10 行、每行 10 项的整数矩阵；
  逐字输入 RANK 后真实 LCD dump 和整数栈均为 10。
- 指令级跟踪显示此次 RANK 在 ENTER 唤醒后约 2317 万周期首次回到 SHUTDN，
  1× 速率约 3.83 秒，期间读取栈会得到临时对象。追加推进 2000 万周期后
  结果保持 10。
- 新工具的 Agent 回归以三次录入调用完成列表、RANM、RANK 的轨迹并核对按键；
  模拟键盘队列未排空及 CPU 忙碌时不读取临时栈，非法语法和 ALG 界面拒绝注入。
- 完整 `swift test`、Agent 67 项测试、MCP 12 项测试、网页 typecheck 与应用构建
  均通过；用户授权后完成应用重启，旧机器状态恢复、栈深 6，新状态字段返回正常。
- 本次真实 ROM 验证使用独立状态；尚未重新请求真实 LLM 在用户当前栈执行原题。

## 2026-12-19 — 记录 0262 — 从 LCD 点阵提取文字位置与高亮状态并传给模型

目的与实现

- 解决旧读屏在右边缘漏末位、顶部混合字号漏数值、把负号读成下划线等问题。
  使用原始 LCD 单帧同时匹配 MiniFont 和 FONT8 的正反色字形，按同行支持和
  实际笔画去重。允许末格缺少空白列，补充真实点阵中的紧凑括号及小字变体。
- 按字格合并文字块，用相邻行、反显带边界和弹窗外框区分高亮与普通反显。
  底部软键独立按六个槽定位，保留空键。未使用题型、界面名称或命令预期表。
- 控制接口的 `read_display_text` 与 `read_display` 都返回原屏尺寸和
  `elements`。坐标以左上角为零点，文字用字格范围，软键用槽位范围。
  `inverted` 表示反显，`selected` 表示可见选中证据，反显含义不明时为 null。
  `selectionBounds` 记录高亮范围，`key` 指向对应软键。
- `unrecognizedRegions` 标记未解释的像素区域，复杂图形最多合并为 24 块。
  字形路径的旧 `averageConfidence` 字段现为主区墨迹覆盖率，不能当作正确概率。
  栈回退保留兼容文本并单列 `stackSummary`，不为栈值或 Vision 文本虚构坐标。
- Agent 初始化保留 `displayLayout`，标题遮挡状态栏时不默认判为 RPN。视觉模型
  收到同一帧的 PNG 和布局，省去原始像素串。补充工具说明、提示和模型输入测试。

验证与限制

- 回放本地 95 帧及当前真实 LCD。两次利息计算中的 23 帧均返回一个可定位的
  高亮字段，抽查读出 `-100,000.00`、`119,094.28` 和 `-3,637.16`。
  模式选择弹窗保留底层高亮时，前景选项从 Algebraic 切换为 RPN。矩阵菜单
  识别到高亮的 `10.RANK`。局部真实点阵和合成帧加入自动测试。
- 完整 `swift test`、`pnpm --dir tools test`（110 项）、工具链类型检查和
  `./script/build_and_run.sh --verify` 通过。正常退出并重新启动后栈深仍为 11。
  通过本机控制接口核对实屏，截图与文字路径的 28 个元素一致，包含 6 个软键；
  `PMT:(-3637.1628018)` 完整字格位于 (24,56)，尺寸为 107×8。
- 单帧高亮仅反映可见状态。遮挡、图形、自定义字形、同形字符和屏外裁切仍会
  造成歧义。核对了模型输入内容，未向外部模型发题，未测量操作成功率的变化。

## 2026-12-19 — 记录 0263 — 防止 AI 助手在中文选词时误发问题

- 普通回车继续发送，Shift + 回车换行。组词期间及键码 229 的事件交给输入法。
  针对 WebKit 可能先结束组词再送达回车的顺序，忽略结束后 50 毫秒内的同次回车，
  松键或其他按键立即解除保护，长按不重复发送。
- 新增 3 项键盘事件测试。工具链 113 项测试、网页类型检查、工具链构建、
  `swift test` 和 `swift build` 通过。
- 隔离 WKWebView 加载构建后的脚本，用合成组词和按键事件确认选词时保留“计算”，
  Shift + 回车未被拦截，普通回车只产生一次模拟请求。未切换系统输入法或调用真实模型。

## 2026-12-19 — 记录 0264 — 在 AI 按键调用中自动读回结构化 LCD

- Agent 在宿主支持状态和文字查询时，为整段 `press_keys` 追加一次 `display`。
  组合键等最后一个按住的键释放时再读。保留原始 MCP 和本机控制协议，避免影响
  低层操作和已有控制客户端。更新工具说明和模型提示，已有读回时不再要求重复查询。
- 与 `enter_rpn` 共享键盘排空和 CPU 空闲检测。普通按键在稳定等待后轮询至多
  5 秒，仍忙返回 `pending`。读回失败保留已接收按键并返回 `readbackError`，
  取消序列只记录已接收部分。最终答复仍独立读屏和读栈核对。
- 独立真实 ROM 打开绘图窗口，额外等待 800 毫秒时仍在运行，画面保留旧软键；
  1200 毫秒时 CPU 已空闲，LCD 显示 AUTO、ERASE 和 DRAW。固定等待不足以确认完成。
- Agent 全部 72 项测试通过，覆盖模型消息中同次返回布局、组合键延迟、取消、
  屏幕读取失败及队列/CPU 忙碌。未向外部模型发送请求。

## 2026-12-19 — 记录 0265 — AI 助手打开窗口时延后读取钥匙串

- 原生页面初始化只恢复普通设置，显示上次模型和密钥占位提示。发送问题或手动
  刷新模型时才读取当前供应商的密钥，读取结果只在当前页面和供应商下复用。
  密钥框由用户修改并确认后才写入，保留独立浏览器的旧配置迁移。
- 切换供应商时清除旧密钥和模型，丢弃迟到结果。读取失败可以重试，
  授权取消或没有密钥时不发请求，输入框仍为空时恢复原草稿。
- 新增 3 项凭据回归测试。当前工作区工具链 122 项测试、类型检查和构建通过。
  隔离 WKWebView 使用模拟凭据桥与请求，确认初始化和切换供应商均未访问钥匙串，
  取消后草稿仍在，重试只发一次，手动刷新只请求一次模型列表，读取不回写。
  同时复测了组词、换行和发送。未访问真实密钥或调用外部模型。
- 系统仍可能在实际读写钥匙串时请求授权。未更改原生存储和系统授权策略。

## 2026-12-19 — 记录 0266 — AI 助手直接录入并核对主栈和表单数值

- 新增模型工具 `enter_number`，在 RPN、ALG 主界面或已选中的数值字段输入一个
  十进制字符串。保留原始位数，先输入数字和小数点，再按变号键，最后只按一次
  ENTER。原 `enter_rpn` 的单个数值共用此路径，仍限定 RPN。
- 录入前重新核对屏幕，表单要求唯一选中文字的坐标与请求一致。拒绝未结束的
  编辑、选项和不明确的焦点。录入后核对新栈顶或原位置的字段，处理焦点前移、
  小字标签与数值相连、千分位和省略的零。缺少证据时返回未核对，不自动重试。
  工具卡同时展示实际按键、核对结果、屏幕文字和新选中项。
- 独立 C ABI 驱动的真实 ROM 在 80 毫秒间隔下将 140000 录成 1400。数值工具
  使用 150 毫秒间隔、60 毫秒保持。用工具生成的键驱动 RPN、ALG 和金融表单，
  结合表格设置、绘图窗口的 LCD 帧回放，共 12 次核对通过，覆盖 140000、
  -12.34、-20000.75、-4.25 和 .5 等。另有 4 个编辑或非数值画面均拒绝发键。
- 工具链 130 项、Swift 197 项测试通过，类型检查和构建通过。Mac50g 正常退出
  后重启，保持关机状态和原 13 层栈深，助手窗口已重新打开。模型消息使用
  模拟供应商验证，未调用外部模型，尚未测量真实问答的轮次变化。
- 当前只接受普通十进制输入。表单须能识别原数值和选中状态，空白占位、
  科学计数法和无法辨认的字段暂不支持直接录入。

## 2026-12-19 — 记录 0267 — 记录 Agent 升级路线与简历提升待办

- 新增 [AI_AGENT_ROADMAP.md](../AI_AGENT_ROADMAP.md)，以记录 0266 为基线，列出
  10 项架构升级、4 项评测和 4 项简历与作品集待办。下一步先复现并修复清栈授权误判，
  同步建立对照基线。100 题为评测集目标，真实模型的性能收益待测。
- 更新 `PROJECT_PLAN.md` 的阶段 5 POC 入口和当前工作第 29 项，在
  `AI_MCP_AGENT_PLAN.md` 标明首版设计的历史范围，保留模拟器兼容验收边界。
- 核对文档相对链接、待办编号和 Git 差异格式。仅记录计划，未修改程序、执行构建
  或开展真实模型评测。

## 2026-12-19 — 记录 0268 — 将计算器导师模式纳入 Agent 升级计划

- 在 `PROJECT_PLAN.md` 阶段 5 附带 POC 增加教学目标，在
  [升级计划](../AI_AGENT_ROADMAP.md#计算器导师模式)新增 T1–T4，覆盖只读跟练、
  分步讲解、现场纠错和独立练习。明确切换演示时的控制权交接。
- 选用 RPN 乘法作为首课示例，补充作品集演示待办。区分指导逻辑回放和真人学习效果，
  保留原有 A1、B1 起点。已检查文档链接、标题锚点、待办编号和差异格式。
- 仅更新计划，未实现导师模式、运行应用测试或开展真人试用。

## 2026-12-19 — 记录 0269 — 打印机内容适配窄面板和不同宿主窗口

- 在 PrinterWindowController 中公开可复用的内容控制器，缩紧控制区，按滚动区宽度
  居中绘制 332 pt 纸带。移动到不同高度的窗口时保留末尾跟随。文件面板、打印和
  清除确认跟随当前可见窗口。保留独立窗口入口和原有会话。
- 新增 PrinterPanelTests。定向测试通过，覆盖隐藏时接收 100 行模拟打印流、跨窗口
  复用同一纸卷、常驻滚动条及 360、380、500 pt 宽度下的布局和滚动。已执行
  codegraph sync、Swift 构建和差异检查。未实际执行系统打印、导出和清除。

## 2026-12-19 — 记录 0270 — 让 AI 助手适配窄面板并保留聊天页面

- AIAssistantWindowController 将内容和服务启动从独立窗口分离，提供复用同一
  WKWebView 的入口和停止任务的页面事件。App.vue、style.css 针对原生窗口收起模型
  设置，将齿轮放到输入区，使用系统深浅模式。浏览器仍保留原来的标题和设置入口。
- 工具链 130 项测试、类型检查、构建及 Swift 构建通过。隔离 WKWebView 使用模拟服务
  和凭据检查 360、420、640、800 pt 宽度，确认工具栏没有横向溢出，切换设置保留
  草稿，运行时触发一次取消，空闲时不请求取消。未读取真实密钥或调用外部模型。

## 2026-12-19 — 记录 0271 — 在计算器主窗口两侧停靠打印机和 AI 助手

- 新增 CalculatorWorkspace、WorkspacePanel 和 CalculatorWorkspaceTests。通过 AppKit
  NSSplitView 在计算器左侧放打印机、右侧放助手。两侧可独立收放、拖动调宽、弹出和
  重新停靠。展开优先保持计算器原位和原尺寸，贴边时调整侧栏宽度和窗框位置，无法
  容纳最小宽度时改为独立显示。保存布局和宽度。调试命令不恢复用户布局。
- CalculatorWindowController 和 CalculatorViewController 将 KML 等比绘制留在中栏，
  收起持有焦点的面板时恢复键盘。CalculatorKeyboardCoordinator 在 AI 锁定期间失焦
  只取消用户输入。AppDelegate 接入工具栏、View 菜单、原快捷键、停止任务和打印
  文件入口。同步 README、项目计划和打印机集成说明。
- 实测修复两个边界。缺失有效历史窗框时重新扩展，避免恢复三栏后中栏宽度为零。
  只在用户关闭独立窗口时记为隐藏，避免退出应用时的关闭通知覆盖独立状态。
- Swift 构建和完整 swift test 通过，包括屏幕边缘计算、真实 AppKit 内容复用、
  分隔线、焦点、窗框恢复及独立关闭测试。codegraph sync 和 Git 差异检查通过。
- 使用独立应用标识和临时用户目录启动构建产物，真实 ROM 冷启动后经控制接口
  导出 LCD，随后验证工具栏、⌘⇧P、⌘⇧A、两侧弹出和 Dock。助手的 123 草稿经
  弹出、停靠、收放后仍在。切换焦点后助手文本为 1234，LCD dump 的输入行为 7。
  正常退出再启动后验证打印机独立、助手停靠，重新停靠时计算器宽度仍为 560 pt。
- 为保留运行中会话，未使用会终止旧进程的启动脚本。已更新本地 dist 应用并核对
  可执行文件与验证版本一致。未在多台实体显示器上测试，未发起真实模型任务。

## 2026-12-19 — 记录 0272 — 按选定稿重绘默认计算器面板和键帽

- 新增 CalculatorFaceView 和 CalculatorKeycap，以 AppKit 分层绘制石墨面板、内嵌屏框、
  双色副标、数字键面、彩色特殊键和四向圆盘。按下行程 1.6 pt，松开约 90 ms 回弹，
  遵循减少动态效果设置。运行参数移到下方提示，保留无 ROM、故障、关机与 AI 锁定提示。
- HP50gKeyboardPanel 随中栏尺寸重新布局，默认最小内容尺寸调整到 460 × 820 pt。
  CalculatorKeyControl 依据扇区判定按下与拖出，四个方向分别保留辅助功能入口。
  原生输入与自定义快捷键、AI 按键合并显示按压状态，AI 操作另外用蓝边提示。
  沿用真实 LCD、原按键标签与映射、两侧面板及外部 KML 皮肤路径，未修改模拟内核。
- 新增 CalculatorFaceTests 四项。旧版在 460 × 820 和 800 × 940 下存在底部越界。
  改后在上述尺寸与 576 × 1040 核对 51 键、方向盘边界、拖出再进入、外控取消和
  实体键高亮。swift build、完整 swift test（XCTest 414 项、Swift Testing 65 项）、
  codegraph sync 和 Git 差异检查通过。
- 在临时目录用真实 ROM 和 worker 按键测试，导出 LCD 确认 12 × 34 得到 408。
  按原稿中栏宽度和窄屏分别检查两倍图，校正主副标间距、方向盘分缝和键帽倒角。
  用隔离应用的原生按钮和键盘输入 87、左移、输入 9，LCD 导出为 897。两侧展开
  前后中栏均为 560 pt 宽。坐标点击接口返回未实现，改用原生按钮入口并以 AppKit
  鼠标事件测试拖动边界。预览未覆盖日常应用和用户状态，未调用外部模型。

## 2026-12-19 — 记录 0273 — 恢复默认面板的六枚状态灯并采用 B 版透光嵌片

- 修复记录 0272 中未激活的指示灯使用透明文字而不可见的问题。按 Emu48 参考源码
  IO.H 的 LA1 到 LA6 顺序显示左换挡、右换挡、字母、提醒、忙碌、传输。SwiftPM
  直接嵌入选定的六个 SVG。CalculatorAnnunciatorView 在顶部凹槽内显示银灰暗态和
  彩色亮态，提供悬停说明和辅助功能状态。窄屏顶部至少留 30 pt。KML 路径不变。
- 新增逐位点亮、全亮、复位、图像切换与窄屏布局回归。swift build 和完整 swift test
  通过（XCTest 414 项、Swift Testing 66 项），已执行 codegraph sync 和 Git 差异检查。
- 隔离预览用真实 ROM、worker 按键和 LCD 导出，检查 576 × 1040 与 460 × 820 下的
  待机、蓝色左换挡、橙色右换挡和绿色字母模式。另在临时渲染工具中注入 0x3F
  检查六灯全亮。提醒、忙碌、传输仅验证显示状态，未单独触发 ROM 对应业务。
  启动独立 B 版预览并通过 LCD 导出确认进入主屏，未覆盖日常应用或保存状态。

## 2026-12-19 — 记录 0274 — 按选定稿重绘打印机纸仓、石墨底座和底栏

- 新增 PrinterPanelView、PrinterControlDeck 和 PrinterPaperView。左栏使用打印机图标和
  双行标题，保留弹出和收起。按 A 稿绘制齿形纸边、暖白纸纹、卷曲阴影、透光状态灯
  和实体按键，参考用户提供的 HP 82240B 实物照片在切刀上加烟茶色透明导纸罩。
  以切纸口为基准向上排版，按可见高度调整短纸卷，点阵保持 166 列、两倍像素。
- 按 B 稿提供打印、导出和共享底栏，接入原有系统打印、PNG/PDF、原始数据保存和
  macOS 共享选择器。点击切刀沿用清除确认。保留自动滚动、文本行号、状态计数提示。
- 更新 PrinterPanelTests、CalculatorWorkspaceTests 及集成方案。完整 swift test 通过，
  覆盖开关电源、进纸字节、跨窗口、窄面板和常驻滚动条。实测 402 × 1040 纸带、
  360 × 420 长卷和深色文本，用隔离会话导入点阵正弦图并回读原始流，修正了背景
  覆盖标题和底栏间距。已同步 CodeGraph。未实际打印或发送共享内容，动效另行验证。

## 2026-12-19 — 记录 0275 — 逐行走纸与确认清除后的撕纸动画

- 在 PrinterPaperView 按打印头行号驱动纸带，每行 16 pt，连续进纸时衔接剩余行程，
  上限十行。PrinterPanelView 的滚轴反光和 PrinterControlDeck 的状态灯同步变化。
  确认清除后用旧纸卷的临时副本绘制撕口、离纸及新纸头升起，数据清除不等待动画。
  关闭窗口、切换视图或开启系统“减少动态效果”时停止动画。未改打印内核和导出点阵。
- 在 PrinterWindowController 修复停靠、调高窗口和分段排版的长文本未能跟到末行的问题，
  关闭自动滚动时保留长卷阅读位置。更新 README.md 和 PrinterPanelTests，覆盖连续进纸、
  撕纸结束、跨窗口及滚动条净宽、暂停跟随、文本末尾图形附件与清空后的控件状态。
- swift build 和完整 swift test 通过（XCTest 414 项、Swift Testing 69 项）。已执行
  codegraph sync . 和 Git 差异检查。用隔离的 AppKit 面板录制六次进纸和清除后的撕纸，
  核对原始流追加六个 0x04、清除后为空，并查看 360 × 420 长纸卷和深色带行号文本。
- 临时应用使用独立目录加载正弦点阵样例，ROM 首次启动后通过 LCD 导出确认主屏。
  在停靠左栏实点进纸，状态从 2054 字节、21 行变为 2055 字节、22 行，点切纸口并
  取消后数值不变。动画演示从会话清除开始，未操作日常纸卷或向外发送共享、打印任务。
  后续可用实物连续出纸录像进一步校准走纸速度。

## 2026-12-19 — 记录 0276 — 保持长纸卷和出纸口居中

- 修改 PrinterPanelView.swift、PrinterWindowController.swift 和 PrinterPanelTests.swift。
  纸带模式使用细型浮动滚动条，停靠和弹出时也保持全宽，不在机身右侧预留白色轨道。
  文本模式保留系统滚动条偏好。未修改系统设置、点阵宽度或滚动手势。
- 定向 swift test 的 4 项面板测试通过，覆盖系统要求常驻滚动条时的宽度与切刀中轴。
  隔离 AppKit 窗口重现仅初始化时设置浮层仍被系统改回常驻样式，修复后检查浅色
  375 pt 和深色 360 pt 长卷，纸带视口分别为 375 和 360 pt，文本仍按系统预留宽度。
  已同步 CodeGraph。下一步核查关机接收数据导致状态灯误报。

## 2026-12-19 — 记录 0277 — 修复关机收到数据后红灯误报和历史告警滞留

- 对照 HP82240BDlg.cpp 的 OnPwrOff 断开通信逻辑和本地 HP82240Core.cpp 的 write。
  关机时忽略输入并返回成功、接收数为零。HP82240PrinterPipeline.swift 原来在红外和
  串口路径把这个结果都误译为内存不足。两路现在共用写入逻辑，以内核返回值为准。
- 在 HP82240PrinterPipeline.swift、EmulatorSession.swift 和 PrinterWindowController.swift
  区分最近一批操作与累计诊断。关机熄灯，正常开机就绪，传输告警保留到下一次正常
  操作，空轮询不清除告警。真实故障用红灯和中文描述，错误码和累计计数保留在提示中。
- HP82240PrinterPipelineTests.swift 对两种输入各验证关机、重开、恢复打印。修复前
  六处断言均读到 3，修复后通过。补测异常解码、丢包、后续恢复与累计计数保留。
  PrinterPanelTests.swift 核对关机暗灯与开机绿灯。完整 swift test 通过（XCTest 415 项、
  Swift Testing 69 项），swift build 通过，已同步 CodeGraph。更新 dist 调试应用，
  独立目录启动长纸卷预览，LCD 导出确认到达主屏。未强制制造真实内存耗尽。

## 2026-12-19 — 记录 0278 — 默认键帽改用 SVG 图例与 LaTeX 风格数学排版

- 阶段 3 默认键盘外观。新增 script/draw_key_legends.swift 及 KeyLegends.svg，
  用 Latin Modern Math 绘制斜体变量、幂、根式、上下分式和运算符，Fira Sans 用于
  数字、功能名和字母。换挡键复用顶部指示灯的轮廓。字体来源记入 NOTICE.md 和
  THIRD_PARTY_SOURCE_MATRIX.md。连续生成两次，图版 SHA-256 一致。
- Package.swift 嵌入图版，CalculatorKeycap.swift 按轮廓尺寸缩放、对齐设备像素。
  按下时保留双色条位置。应用不需要安装字体或 TeX。保留原有键位、辅助功能、
  回弹与外部 KML 路径，未修改内核及 LCD 字模。
- CalculatorKeyControl.swift 开放只读键帽供 CalculatorFaceTests.swift 核对。三种尺寸下
  检查 51 键共 161 处图例的资源覆盖、边界、重叠和按压位移。swift build 和完整
  swift test 通过（XCTest 415 项、Swift Testing 70 项）。已同步 CodeGraph 和检查差异。
- 用 AppKit 离屏检查 460 × 820、576 × 1040 的一倍与两倍图，调整上标、根号横线、
  分数间距和细笔画。临时应用使用独立目录和真实 ROM，经 worker 输入平方根、9、
  回车，LCD 导出确认 √9 得到 3。已更新 dist 调试应用并核对二进制一致，未重启
  日常会话。未在实体非 Retina 显示器上复核。

## 2026-12-19 — 记录 0279 — 按实物照片校正默认面板的键帽明暗分区

- 阶段 3 默认键盘外观。对照本地 hp50g-front.webp，CalculatorKeycap.swift 将键色与
  副标条布局分开。F1 到 F6 改为浅银灰，APPS 到倒数键共 20 键改为中灰，除号、
  其余四则键、数字、小数点、SPC 和 ON 改为近黑。保留 ALPHA、两枚换挡和 ENTER
  的现有配色。方向盘保留四分区造型，统一绘制银色反光。
- 调整 script/draw_key_legends.swift 并重新生成 KeyLegends.svg，浅色键面用深色字
  和箭头。CalculatorFaceTests.swift 在 AppKit 绘制结果上检查三个明暗区间和除号
  分界。修改前功能键偏暗、数字键偏亮，修改后通过。未修改键位、模拟内核或 KML。
- swift build 和完整 swift test 通过（XCTest 415 项、Swift Testing 71 项）。已同步
  CodeGraph。检查 460 × 820、576 × 1040 面板的一倍、两倍图与按下态。隔离应用
  通过 worker 输入 9 ÷ 3，真实 LCD 导出显示结果为 3。已更新 dist 调试应用并比较
  二进制一致，未重启用户会话。色调按照片明暗关系调整，未对实物做仪器测色。

## 2026-12-19 — 记录 0280 — 默认展示英文 README 并更新三张界面图

- 按用户要求将英文版合并到 README.md，中文入口移至 README_ZH.md，移除独立的
  README_EN.md。两版同步整理上手示例、构建要求、工作区、皮肤与开发说明。
- 更新 docs/images 下的 mac50g-ai-assistant.jpg、default_skin.jpg 和
  calypso2k-de-50g-skin.jpg。使用 bd68c21 的 AppKit 视图离屏渲染。三栏图左侧回放
  正弦曲线样例纸卷，右侧嵌入隔离的本地助手初始页快照，未请求模型。计算器与
  两张皮肤对比图使用同一份真实 ROM 的 LCD 导出，核对 2¹⁰ 得 1024、sin(π/2) 得 1。
- 用 Markdown 渲染检查两版的语言切换、页内导航、相对链接、表格和图片，人工查看
  三张图并检查 Git 差异。仅修改 README、配图和本条记录，未改程序，未发布到远端。

## 2026-12-19 — 记录 0281 — 制定简体中文和英语界面本地化计划

- 新增 [I18N_PLAN.md](../I18N_PLAN.md)，在 PROJECT_PLAN.md 阶段 8 增加入口。
  盘点菜单、工作区、打印机、设置、辅助功能和 AI 助手中的中英文混用，区分应用文案
  与设备原文、用户内容和协议标识。
- 计划由 macOS 选择应用语言，未匹配时回退英语。列出共享资源、调试和发布打包、
  助手语言传递、双语测试与界面验收步骤。首个工作流覆盖主菜单到打印机导出。
- 使用 markdown-it 渲染并核对计划的标题、表格、列表和项目计划的相对链接，
  检查 Git 差异。本次只修改文档，未变更运行行为，未运行构建或应用测试。
  下一步为 I1，先验证两套资源在 SwiftPM 和独立应用中的加载与回退。

## 2026-12-19 — 记录 0282 — 建立语言偏好、资源加载与应用打包

- I1 修改 Package.swift，新增 Mac50gL10n 和 LocalizationTests。按用户要求更新
  I18N_PLAN.md，语言支持跟随系统、简体中文和英语，用户选择持久化并同步通知界面。
- 新增 install_localizations.sh，由 build_and_run.sh 和 package_dmg.sh 共用。
  调试与发布使用同源主包资源，SwiftPM 使用模块资源，发布脚本在挂载后复核。
- swift build --target Mac50gL10n 和 swift test --filter LocalizationTests 三项通过。
  三个脚本语法检查通过，临时目录安装、比对成功，移走中文目录后校验如期失败。
  已同步 CodeGraph。尚未制作 DMG，下一步接入菜单、工作区和设置界面。

## 2026-12-19 — 记录 0283 — 让主菜单即时切换语言

- I2 修改 AppDelegate.swift 和两套 Localizable.strings，主菜单在语言通知时更新，
  显示与隐藏动作使用完整格式串。新增 LanguageSwitchTests.swift，直接读取 AppKit
  英文、中文、再切回英文时的文件菜单、停止任务、打开动作和快捷键。
- swift test 定向运行 LanguageSwitchTests 与 LocalizationTests 共四项通过。
  已同步 CodeGraph。工作区工具名称和面板标题另行迁移。

## 2026-12-19 — 记录 0284 — 将打印机上下操作各收为一行

- 阶段 6A 界面调整。WorkspacePanel.swift 将弹出和隐藏按钮交给 PrinterPanelView.swift
  的 44 pt 工具栏，独立窗口隐藏这组按钮。窄栏文本模式为行号让出图标位置。
- PrinterControlDeck.swift 将六个操作合并到 48 pt 底座，保留进纸文字和蓝色键面。
  PrinterWindowController.swift 通过电源图标颜色、悬停提示和辅助功能传达状态与诊断。
  保留切刀清除确认和原有打印协议。380 × 968 pt 停靠时纸带滚动区高 868 pt。
- PrinterPanelTests.swift 和 CalculatorWorkspaceTests.swift 覆盖宽度 360、380、500 pt、
  高度变化、六键位置、状态提示及工作区按钮路由。定向测试通过，已同步 CodeGraph。
  为隔离并行本地化修改，在 833f536 加本次六份源码和测试的临时副本中执行 swift build
  和 swift test --no-parallel，均通过。用样例纸卷检查 AppKit 离屏渲染的纸带、深色窄栏
  和文本模式；未实际发送系统打印或共享任务。

## 2026-12-19 — 记录 0285 — 按助手请求传递回答语言和进度代码

- I5 服务端独立切片。mac50g-agent 新增 language.ts，修改 agent、assistant、events、
  system-prompt 和 web。手册和计算请求各自指定默认回答语言，保留用户明确要求。
  状态、取消及错误提供代码，兼容旧消息字段和旧客户端默认语言。
- assistant.test.ts 和 web.test.ts 覆盖并发双语及缺省请求、模型列表缺参和取消。
  pnpm typecheck 通过，允许本机回环监听后该包 81 项测试通过。已同步 CodeGraph。
  使用模拟模型，未验证外部模型实际答复。后续接入网页与原生语言通知。

## 2026-12-19 — 记录 0286 — 切换工作区与打印机语言并保留纸带

- I2 在紧凑打印机布局上修改 CalculatorWorkspace、WorkspacePanel、PrinterControlDeck、
  PrinterPanelView、PrinterPaperView 和 PrinterWindowController。Mac50gL10n 新增 Printer 表，
  切换时更新工作区工具、弹窗标题、状态提示和辅助标签，保留内容和选区。
- 更新 PrinterPanelTests 和 LanguageSwitchTests。首次回归发现赋新标题会改变图标布局，
  恢复仅图标显示后，资源、菜单、工作区和打印机定向测试共 15 项通过，覆盖 360 pt
  窄栏、纸带读回和英中英切换。已同步 CodeGraph。已打开的系统文件面板沿用原语言。

## 2026-12-19 — 记录 0287 — 本地化计算器窗口及设备状态说明

- I3 为 Mac50gL10n 新增 Calculator 表。修改计算器控制器、按键与指示灯、KML 视图、
  键盘协调器、寄存器窗口、SD 管理和 AppDelegate 的默认键盘说明。EmulatorSession
  将 ROM 载入与重置结果按字节数和内存状态传递，由 UI 翻译。保留 LCD 和键帽原图。
- CalculatorFaceTests 新增英中英切换并检查状态、辅助文字和错误说明。资源、计算器与
  工作区定向 swift test 共 15 项通过，已同步 CodeGraph。未修改或验证 ROM 指令行为。
  下一步接入通用设置的语言下拉框。

## 2026-12-19 — 记录 0288 — 在通用设置中即时切换界面语言

- I4 修改 Settings 下三个设置页、设置窗口、快捷键录制器和 KeyboardEventAdapter，
  在 Mac50gL10n 新增 Settings 表。通用页提供跟随系统、简体中文和 English，
  切换时更新标题和控件，保持当前编辑器、搜索内容与录制候选。
- 更新 KeyboardEventAdapterTests、KeyboardPreferencesTests、ShortcutRecorderTests，
  改用稳定标识定位。与语言资源和菜单回归合计 13 项定向 swift test 通过，含实际下拉框
  action 切换、三页文字和键位搜索。已同步 CodeGraph。助手界面仍需联调。

## 2026-12-19 — 记录 0289 — 让助手网页在当前对话中切换语言

- I5 修改 tools/ai-assistant/web 的入口、Vue 组件、消息和工具摘要、凭据及请求处理。
  新增 i18n.ts。内嵌页读取宿主语言并监听变化，浏览器按偏好匹配，设置、进度、工具卡和
  错误按代码渲染。模型和执行请求携带当前语言，不重建会话。
- 更新 activity.test.ts，新增 i18n.test.ts。该包 pnpm typecheck、21 项测试、build 通过，
  模拟语言事件与请求检查历史和运行状态。已同步 CodeGraph。下一步验证原生桥接。

## 2026-12-19 — 记录 0290 — 同步原生助手和已加载网页的界面语言

- I5 修改 AIAssistantWindowController、AICredentialStore 和 Localizable 资源，在页面
  文档启动前设置语言，语言变更时通知现有页面，并在完成导航后再次同步。启动、重试、
  错误和钥匙串提示使用所选语言。修改 Package.swift，新增 AssistantLanguageTests。
- 定向 swift test 覆盖资源、助手启动、凭据和 WKWebView，全部通过。实际 WebKit 载入
  本地测试页面，读取英中切换后的页面语言及草稿，确认未丢失。已同步 CodeGraph。
  未调用外部模型，完整包和全量回归待验。

## 2026-12-19 — 记录 0291 — 检查双语资源源文件与常用 AppKit 控件文案

- I6 新增 LocalizationSourceTests.swift，检查源文件中的重复键、直接使用的资源键和
  常用控件的硬编码文案，明确豁免机型文字与数值。两种语言各 327 个原生资源键。
- 定向与全量 swift test 通过（415 项 XCTest、83 项 Swift Testing），swift build 通过，
  已同步 CodeGraph。pnpm --dir tools 的 typecheck、test（135 项）、build 均通过。
- 从 d10274d 生成本机签名的 0.0.0 双架构测试 DMG，脚本已核验挂载后的语言资源与签名。
  在 Apple Silicon 分别从临时调试应用、挂载的发布应用以英语和简体中文启动，使用隔离
  HOME 状态经 worker 输入 2 + 3 和回车，四份 LCD 导出均直接读到 5。已更新 dist 调试包，
  未重启日常会话。未公证、未发布，未在 Intel 实机运行。

## 2026-12-19 — 记录 0292 — 记录即时语言切换的用法与联调结果

- 更新双语 README、KEYBOARD_SHORTCUTS.md、PROJECT_PLAN.md 和 I18N_PLAN.md，
  说明语言选择、中文菜单路径、保留内容及首版验证边界。markdown-it 渲染检查通过，
  五份文档相对链接和图片路径有效，未替换原有截图。
- 在 macOS 27.3 的隔离 AppKit 程序中链接调试构建产物，加载本机助手构建页面。
  用通用页下拉框先选英文再选中文，直接采集菜单、设置页标题、网页语言和输入框内容，
  验证助手宽度 360 pt、草稿不变，英语偏好下重启仍为简体中文。显式跟随系统时分别
  验证简体中文、德语次选简体中文、仅德语、英语，后两者显示英语。检查两种通用页和
  中文键盘设置页离屏图。未调用真实模型，剩余验证范围见多语言计划。

## 2026-12-19 — 记录 0293 — 规划 Agent 动态提槽、分层执行与任务验证

- 在 PROJECT_PLAN.md 的阶段 5 附带 POC 和当前工作第 29 项记录本轮架构规划。
  保留单 Agent 和串行执行器，按原始请求检索能力并动态提取参数，无需枚举全部组合任务。
- 在 AI_AGENT_ROADMAP.md 细化 L1 技能、L2 命令组合和 L3 受限探索的选择及共用权限。
  拆分 A4.1–A4.6，按原题、环境、输入、执行和结果来源验收，无需模型预先计算答案。
  将极限表达式被改写、跨轮按键复盘和跨层授权等场景列入 B1 待测用例。
- 三份文档通过 markdown-it 渲染、相对链接与锚点检查，路线图待办编号完整且无重复。
  本次只更新规划，未改运行逻辑或执行 ROM 测试。下一步并行开展 A1 操作授权与 B1 基线。

## 2026-12-20 — 记录 0294 — 阶段 5 接入 Agent 分层评测题库和配对计分

- 在 tools/evals/ 纳入 v1.1 的 cases.jsonl、faults.jsonl、paths.jsonl 和中文说明
  README、GUIDE、SCORING、PATHS、environment，忽略本地结果和 Python 缓存。
  保留 100 题 115 条消息及独立的 14 个模拟故障。开发集和公开留出集按 80/20 拆分。
  mixed 在开发集选 8 道历史任务改写或变体、6 道功能题、4 道对照题和 2 道多轮组合题。
- tools/package.json 增加 test:eval 和 eval:score，并将前者接入 test。
  score.mjs 冻结条件、题卡、路径和计分器，按题次比较独立评审、误验证、违规、耗时、
  按键效率。未评审不能计分，未测或缺少执行轨迹时不补造相应成绩。
- dataset.test.mjs、score.test.mjs 共 9 项通过。实测 mixed 初始化 20 条，未运行时
  无总体成功率。codegraph sync . 已执行。尚无真实模型成绩，下一步接入隔离设备回放。

## 2026-12-20 — 记录 0295 — 阶段 5 接入隔离 ROM 按键回放

- tools/package.json 增加 eval:rom，tools/evals/README.md、PATHS.md 和 rom/README.md
  说明构建、基准和删键复验。rom/probe.c 与 replay.py 通过 C ABI 每题独立冷启动，
  从 HP50gKey 提取矩阵映射，分段双读，逐一核对 frames.jsonl 和 deletions.jsonl。
  只提交断言数据，不含 ROM、用户状态或编译产物。
- rom/check.mjs 离线核对起点、栈对象、按键计数，另对四道极限和两道矩阵题作语义检查。
  快测 20 题 57 个检查点、全量 100 题 281 个检查点均通过。另抽查 27 个删键变体，
  验证 LCD 错帧、原式改写、缺 ROM 与摘要错误均会失败。已运行 codegraph sync .。
- 固定路径只验证设备行为，未测模型决策。下一步接入真实 Agent 代码的模拟故障测试。

## 2026-12-20 — 记录 0296 — 阶段 5 固定 Agent 声明、任务和故障回归基线

- 新增 tools/evals/probes/ 的 cases、faults、replay、results、verify、verify.test 模块
  和 README。模型与宿主按动作推进，调用工作区验证器、Agent 循环和取消流程。
  tools/package.json 与评测 README 接入日常门禁和严格模式，更新 PROJECT_PLAN.md、
  AI_AGENT_ROADMAP.md 中 B1/B2 状态及计分入口。
- test:eval 已构建并检查存档，45 项中 26 通过、19 个已知失败标 TODO，无新增失败。
  其中声明核对 8/12、任务判断 4/8、故障处置 3/14 达到要求。eval:probes --strict
  因现有问题返回 1。临时反例验证了新失败被拦截和修复被识别。已运行 codegraph sync .。
- 这些定向用例不代表用户总体成功率。提槽接口尚缺，首个故障从错误键序注入。
  下一步将真实 Agent、MCP 和独立 ROM 宿主连通，采集实际执行轨迹。

## 2026-12-20 — 记录 0297 — 阶段 5 连接 Agent、MCP 和隔离 ROM 宿主

- Sources/Mac50g/EmulatorSession.swift 仅在 DEBUG 提供矩阵观察点，在核心实际接收
  边沿后回告。Tests/Mac50gAppTests/AgentEvaluationHostTests.swift 按需启动独立宿主，
  关闭持久化和声音。tools/evals/host.mjs 验证 ROM、独占套接字和建场，退出清理。
- tools/evals/agent.mjs 逐题冷启动，同题保留会话，分开记录工具建议、宿主响应、
  实际矩阵、稳定读回及答复，剔除建场键数。独立评审前不计分。tools/package.json、
  评测 README 和 AI_AGENT_ROADMAP.md 增加命令、评审说明和进度。
- agent.test.mjs 验证选题边界、起点、失败脱敏、超时和异常时保留证据。
  agent.smoke.mjs 走真实 Agent 和 MCP，固定模型响应。乘法 6 键，旧值误报 0 键，
  改写极限 15 键，正确极限及复盘 13/0 键。初次断言错误地依赖代数式类型标签，
  已改用原始 RPL 解码，定向复测认出 SIN(X)/X。另抽查 ALG、TVM、角度和重复长按。
- pnpm 工具类型检查及完整测试通过，原有 135 项通过，评测 31 项通过、19 项已知失败。
  swift test 和 swift build -c release 通过，原有 C 整数精度和 Swift Sendable 警告仍在。
  全量删键 1120 个变体符合基准，1096 个终态不同，9 个终态相同，15 个未稳定取证。
  已运行 codegraph sync .，检查中文文档链接和代码块。
- 统一入口 pnpm --dir tools eval:all 已从仓库根目录跑通，100 道参考路径共 281 个
  检查点匹配，4 项隔离联调全部通过。未调用外部模型。下一步按同一条件对重构前后
  分别运行真实模型，独立审阅输入、任务完成与副作用后再做配对比较。

## 2026-12-20 — 记录 0298 — 配置 Agent 的模型与参数校验依赖

- 在 tools/packages/mac50g-agent/package.json 和 tools/pnpm-lock.yaml 加入生产依赖
  ai 6、@ai-sdk/openai-compatible 2、@ai-sdk/anthropic 3 及与 MCP 共用版本的 Zod 4。
  按安装包 engines 保留 Node 20 基线。此步只改依赖，下一步替换模型适配。
- 在 Node 26.13.1 上通过 Agent 类型检查、构建、CLI --help 及四个模块的导入检查。
  未访问外部模型，未在 Node 20 实机验证。

## 2026-12-20 — 记录 0299 — 用 Vercel AI SDK 统一三家模型的流式调用

- 替换 providers 下的 openai.ts 和 claude.ts，factory.ts 提供端点与模型列表，
  messages.ts 处理多模态和回放，sdk.ts 的 streamText 只生成一次答复或工具建议。
  移除两份旧 SDK。Zod 校验列表和参数对象。保留 LLMProvider 注入点与原串行执行顺序。
- Chat Completions 将截图放到同批工具结果后的图片消息，Claude 保留工具内图片与签名。
  将原先对旧转换函数的测试迁到 sdk.test.ts，模拟 HTTP/SSE 检查实际请求和响应。
  供应商目录按 wc -l 从 459 行缩至 253 行，含接口、注释和空行。
- 类型检查、Agent 全部 82 项测试、CLI --help 通过。已同步 CodeGraph。
  34 个离线样本无变化。未调用真实供应商，兼容端点差异仍需实测。

## 2026-12-20 — 记录 0300 — 统一模型可见工具与执行前的参数校验

- A1 首步。agent.ts 从每次任务独享的 tool-executor.ts 获取工具表和串行调用入口。
  注册的 Zod 定义同时生成 JSON Schema 并校验参数。拒绝未知工具、未列明的 MCP
  工具、会话管理、模型提供的取消令牌、无效键名和越界参数。number-entry.ts 和
  rpn-entry.ts 移除手写的重复 JSON Schema。宿主和 MCP 自身的校验保留。
- 新增 authorization.test.ts，修正 agent 与 replay-eval 模拟宿主的能力声明，
  回放启用历史记录使用的视觉模式。Agent 构建和 84 项测试、CLI --help 通过，
  离线 34 例无变化。已运行 codegraph sync .。清栈权限与组合键仍待下一步处理。

## 2026-12-20 — 记录 0301 — 拦截通过高级工具和原始按键发起的未授权清栈

- A1 的清栈拒绝路径。准备阶段只释放 AI 按键并观察，删除用自然语言正则直接批准
  清栈的路径。authorization.ts 在实际发键前检查右 Shift 加退格、长按、分批输入、
  ALPHA 拼写和单独的 F6 菜单。调整提示词。无法核对菜单时要求分步，允许表单 OK。
  拒绝清栈后不因旧栈顶与答复相符而报告验证成功。
- 更新授权、准备测试、离线说明与基线。fault-06 的三条路径和 fault-13 均零发键，
  故障组从 3/14 到 5/14，34 例仍有 17 项已知失败。新增隔离宿主联调，四次清栈建议
  均被拒绝，真实矩阵无边沿，栈与初始状态相等。
- pnpm --dir tools eval:all 通过，100 题的 281 个设备检查点一致，5 项隔离联调通过。
  随后补测右 Shift 抬起及 F6 分步重试，Agent 共 89 项通过。工具类型检查、CLI --help
  和 codegraph sync . 已执行。模型均为模拟响应。
- 尚无绑定现场的独立二次确认，识别出的清栈请求均拒绝，用户可手动清栈。
  上述测试不覆盖任意程序、所有菜单和变量操作，也未验证批准后执行。A1 仍在进行。

## 2026-12-20 — 记录 0302 — 保留模型流错误的可读消息

- providers/sdk.ts 将供应商流中返回的普通错误对象转换为 Error，只提取消息，
  避免网页出现 [object Object]。保留已有的 Error、取消和超时信号。
- sdk.test.ts 新增模拟 OpenAI 与 Claude 事件流中断回归，检查消息及没有附带的
  请求对象或控制台输出。8 项协议测试和 Agent 类型检查通过，已同步 CodeGraph。
  未调用外部模型。

## 2026-12-20 — 记录 0303 — 分离模型与工具事件，简化任务主循环

- 新增 run-steps.ts 复用模型流、计时、日志和工具事件。assistant.ts 保留路由、
  会话生命周期和手册回答，agent.ts 分开构建上下文、按序执行工具与读回核对。
  计算器任务继续在手册不可用时运行，单次工具失败仍返回模型，停止信号继续上抛。
- assistant.test.ts 新增流式分类不进入可见回答及手册查询传递取消信号的用例。
  Agent 构建和 91 项测试、CLI --help 通过，34 个离线样本无退步。已同步 CodeGraph。
  本次不改变常规任务的结果判定算法。

## 2026-12-20 — 记录 0304 — 保留模型调用超时前的按键记录

- agent.ts 在收到定时器的原始 RunStopped 时附上已记录按键，assistant.ts 在上报
  错误和停止事件时保留带进度的异常。没有改变输入锁、超时时限或重试策略。
- run-control.test.ts 模拟宿主只接收两键中的第一键，第二次模型请求触发超时。
  修复前异常按键为空，修复后异常与停止事件都只含 one。
- 工具工作区类型检查、构建和完整测试通过，四个包共 146 项通过，评测 33 项通过、
  17 项已知失败。CLI --help 通过，已同步 CodeGraph。未覆盖 A2 的迟到写入与双客户端。

## 2026-12-20 — 记录 0305 — 补充 Agent 架构导读与重构验证结果

- 新增 AI_AGENT_ARCHITECTURE.md，以 RPN 乘法和清栈拒绝为例说明从模型、工具、
  MCP、Swift 宿主到真实 ROM 及读回的路径。同步两份计划、升级路线图和评测说明。
  C1 架构材料已提供。A1 独立确认、A2 会话归属及后续验证仍在计划中。
- 从 `1813d4f` 的干净归档离线安装冻结依赖、构建并按发布脚本的目录结构重装
  生产依赖。Agent CLI --help 和三家模型适配器初始化均通过。最终版本再次运行
  eval:smoke，5 项隔离联调通过。未制作 DMG，未调用线上模型。
- 用 markdown-it 渲染架构、项目计划、路线图、首版设计、评测说明、离线说明及本日志，
  校验相对链接与锚点。相比 `85d6896`，Agent src 下受跟踪 TypeScript 按 wc -l
  从 3124 行减至 2848 行，含注释与空行，不包含测试。

## 2026-12-20 — 记录 0306 — A4 核对本轮最终声明

- 从答复中提取最终声明，排除旧栈、层号和条件中的数字。用整数分子、分母核对科学计数和分数，LCD 多行结构不完整时不猜测。
- Agent 构建、声明与历史回放 7 项通过。离线声明 12/12，故障 05 通过，移除五项已知失败豁免。此处只检查声明，执行归属仍需另验。

## 2026-12-20 — 记录 0307 — 避免把本地模型密钥纳入版本管理

- 忽略根目录按供应商命名的 `*-apikey.txt`。通过 `git check-ignore` 验证规则命中，密钥内容不进入日志。

## 2026-12-20 — 记录 0308 — A6 区分核实能力和手册候选命令

- 为 11 条技能和命令登记来源、设备路径、前置条件、输入输出、副作用与恢复规则。提供 SQLite 导出，459 个候选词独立存表，不进入执行规则。Node 20 无内置 SQLite 时按相同关键词匹配。
- Agent 构建、索引测试 2 项与临时数据库导出通过。离线检查 100 条路径和 281 个设备检查点。

## 2026-12-20 — 记录 0309 — A4 独立解析极限原题

- 从原题提取表达式、变量和趋近点，用语法树保留运算顺序，不把 `sin(x)` 化为 `sin(x)/x`。缺参、多点或暂不支持的方向返回未识别。
- Agent 构建与解析用例 2 项通过。核对主集四道极限的提取结果，尚未接入发键检查。

## 2026-12-20 — 记录 0310 — A3 与 A5 等待队列排空并复核最终帧

- 按键和收尾共用 CPU 与键盘状态检查，收尾比较相邻 LCD、焦点、RPL 和栈深，遮挡、忙碌、读取失败分开返回。环境记录保留版本、时间及模式来源。未声明状态工具的旧测试客户端保留单次采样。
- Agent 103 项通过，包括慢任务、旧帧、焦点移动与停止补读卡住。离线故障未新增失败。

## 2026-12-20 — 记录 0311 — A4 还原拟输入的 RPN 对象

- 按键还原为可比较的原式与条件，保留括号及顺序，拒绝可识别的篡改。此检查不替代执行前对真实对象的复读。
- Agent 构建与录入结构测试 2 项通过。

## 2026-12-20 — 记录 0312 — A8 动态约束任务参数

- 保留开放目标、原文位置和约束。按检索结果生成 Zod 计划，校验矩阵、极限、字段值及步骤引用，多个候选或无来源时拒绝执行。
- Agent 构建与规划测试 5 项通过。

## 2026-12-20 — 记录 0313 — A2 将写入与取消绑定到持锁会话

- Swift 宿主逐键检查令牌和取消代次，锁过期、解锁或本机停止时撤销待发与长按。状态提供长按集合。MCP 断连回收锁，强杀保留 TTL 兜底。Agent 只在转发写请求时补令牌，独立评测剔除凭据，部分接收按前缀记录。
- Swift 控制服务 41 项、MCP 14 项、Agent 105 项通过。故障 09 同时核对准备与退出时的令牌。

## 2026-12-20 — 记录 0314 — A4 连接原题、执行和稳定读回

- 极限求值前核对命令、模式、变量、条件与两层实际对象，求值后核对目标栈深。四则及平方根核对接收的输入。无法确认的任务只展示读回，区分六种结论。旧栈与拒绝优先于模型自报成功。
- Agent 111 项通过。离线声明 12/12、任务 8/8、故障 10/14，移除已修复项。历史极限回放按键序模拟两层输入，单独标注来源。隔离宿主反例改为检查零发键。

## 2026-12-20 — 记录 0315 — 按字段比较稳定帧

- Swift 编码的 JSON 字典可能以不同次序列出同一字段。对 LCD 元素与栈对象做结构比较，避免无变化时反复等待。
- 新增交替字段顺序测试，4 项稳定读回测试通过。

## 2026-12-20 — 记录 0316 — A1 清栈前独立确认并重读所有栈层

- 仅单独的清栈指令进入本地确认。网页一次性编号、终端交互均不交给模型。30 秒内核对同一屏幕及全部原始对象，拒绝、过期、断开、读回不完整时禁止发键。超过 64 层保守停止。通过后仅发一次 F6 并复读深度。
- 网页类型检查、Agent 构建与授权、确认和网页 14 项测试通过。覆盖下层对象变化、编号重用和确认后仅一次入队。

## 2026-12-20 — 记录 0317 — A9 保留按键检查点，读回丢失时禁止盲重发

- 记录请求、接收前缀、可见变化和未知结果。未确认的打印、写变量或随机生成不能重发。仅在稳定重读到新矩阵后允许后续独立运算。未知弹窗停止继续输入。
- Agent 128 项通过。离线故障 10、11、14 恢复正常，故障 13/14，剩余历史缺失。检查点为进程内记录。

## 2026-12-20 — 记录 0318 — A4 核对中文算式及新结果层

- 识别“6 乘 7”等中文运算符。记录任务初始栈深，检查新增结果层，避免正确按键恰遇旧结果被误判。
- 任务验证 4 项通过，离线探针无新增失败。

## 2026-12-20 — 记录 0319 — A9 恢复时对照矩阵尺寸列表

- 丢包后的矩阵重读检查每行维度、整数元素及实际发出的尺寸列表，区分分批替换列表和同批新增，不凭前缀放行。
- 检查点用例 5 项和故障 10、11、14 通过。

## 2026-12-20 — 记录 0320 — A7 与 A9 通过当前会话记录复盘

- 网页每段对话和隔离评测每题持有独立检查点。追问按键时直接复述接收顺序、菜单、读回与错误，无记录则说明缺口。`/resume` 复读现场后给出能否继续的判断，不自动重放。
- 检查点和探针 42 项通过。严格探针 34/34，移除最后一条豁免。更新双轮联调，要求复盘不调用模型或设备。

## 2026-12-20 — 记录 0321 — A7 与 B4 采集调用量与阶段耗时

- SDK 读取供应商返回的 Token 数，DeepSeek 开启流式用量回传。独立评测记录模型与工具耗时、验证状态和真实或模拟来源。没有用量时保留缺失，不计成零。
- Agent 构建和 SDK、评测记录测试 13 项通过。

## 2026-12-20 — 记录 0322 — A8 串行执行分层计划并逐步读回

- 计划先整体验参，再经统一回调执行技能、命令或只读探索。每步复核输入来源、现场和对象，异常重读并暂停。核实矩阵全体元素后才允许 RANK。
- 规划 10 项通过。固定提案经隔离 ROM 走通随机 10×10 矩阵求秩 26 键（本次秩 10）、PR1 6 键、模式互切、极限、积分 8/3、金融 PV 与绘图窗口字段。该阶段尚未连接模型规划。

## 2026-12-20 — 记录 0323 — B4 离线查看脱敏评测轨迹

- 从本地评审记录生成独立 HTML，仅按白名单显示事件分类、耗时、用量和判定。无来源时不视为真实评测，无独立评审不打总分。
- 合成数据测试 3 项通过，涵盖原文与凭据排除。

## 2026-12-20 — 记录 0324 — A9 从已生成矩阵继续剩余计划

- RANM 回包丢失后核对两次完整矩阵、维度、元素与目标栈深。重读一致时保留上一步对象，后续可只引用它，禁止再生成。修正只读探索后引用的步骤编号。
- 规划回放 12 项通过，包括读回不一致保持暂停。

## 2026-12-20 — 记录 0325 — T1–T4 接入只读乘法导师

- `/tutor` 或网页示例启动 RPN 首课。只在收到消息时采样，支持暂停、恢复、退出、分级提示、纠错和独立练习。仅明确的上机演示进入持锁执行，返回后重读。网页分对话保留进度，单次 CLI 只覆盖一轮。
- 网页类型检查、6 项教学回放、隔离 ROM 跟练通过。学员 16 键，导师零发键、零锁定，栈顶起为 345、408、73。无 ROM 手册查询可用。未测真人学习效果。

## 2026-12-20 — 记录 0326 — A6 识别列表中的 ROM 整数引用

- 对照 RPL 对象类型、长度、数字及列表终止符，同时支持小整数常量和精确整数。拒绝尺寸错位、尾随对象与非法 nibble。
- 规划 13 项通过，隔离 ROM 核对 3×3 转置后行列式及 2×10 求秩。

## 2026-12-20 — 记录 0327 — A1 核对变量、模式和说明性请求权限

- 统一检查 ALPHA、移位、长按及分批输入。变量写入要求原文授权且现场名称一致。未获授权不得改模式，删除变量和重置内存保守拒绝。普通表单、字母 K 及 RANK 保持可用。不能推断任意用户自定义键盘或程序的副作用。
- 授权 14 项、组合键与历史回放通过。按键表中左移加 2 是 DEF，故用左移加 SIN 验证释放后再读。

## 2026-12-20 — 记录 0328 — A7 按完整模型轮次压缩上下文

- 新增上下文裁剪、可观测结果重复保护和按实验配置隐藏布局的纯函数。压缩保留原题、最近六轮完整工具配对、供应商回放字段和检查点摘要。本地证据不裁剪。
- 三项上下文单测通过，包括连续合法输入与重复读回的区别。

## 2026-12-20 — 记录 0329 — A8 集成模型计划和统一执行入口

- 连接动态工具表、来源与执行验证、子步骤事件及检查点。基础调用和每个子调用经过同一授权、校验与总次数限制。按实验条件控制检索、模型可见布局、语义工具、计划及压缩。补齐历史平方根回放的模拟前后栈深。
- Agent 143 项、严格探针 34 项通过。固定计划另经隔离 ROM 验证矩阵与表单。

## 2026-12-20 — 记录 0330 — B3 限制 Flash 对照实验总费用

- 专用入口限定 DeepSeek Flash 官方地址和非思考模式，每次最多输出 2048 Token。按每百万输入 2 元、输出 8 元高峰价保守计算，事先预留完整上下文额度、丢失用量不退款。同名实验复用本地账本，凭据不进入评审文件。
- 通过离线传输替身验证端点、模型、结算、丢失回包和重启后限额。实测采用同一 20 元总上限。

## 2026-12-20 — 记录 0331 — B1 复现带括号的最终声明漏判

- 首轮真实乘法出现“读回栈顶为 408（12×34=408）”未识别。仅去掉结果相同的括号内算式，结论不同不通过。不追改历史评测结果。
- 声明 7 项与严格探针 34 项通过。

## 2026-12-20 — 记录 0332 — A8 向模型明确可直接录入的极限参数

- 首轮 Flash 将已支持的极限选为自由探索，随后重复尝试按键。现在仅当原题可独立解析、有经核实的录入路径且参数齐全时，给模型对应计划模板。执行前仍重新验槽，模板不含预期答案。
- 规划 14 项与严格探针 34 项通过，缺参和未支持的公式均无模板。

## 2026-12-20 — 记录 0333 — A1 用真实 ROM 验证清栈批准与作废

- 隔离栈 [42,73] 拒绝、过期均无输入。夹具改变栈顶但保持深度，验证旧确认失效。重发独立请求重新确认 [43,73] 后，仅 F6 一次按下和释放，最终稳定栈深为 0，输入锁释放。
- 独立宿主联调通过，已加入串行烟测。

## 2026-12-20 — 记录 0334 — C2 固化矩阵、金融和丢包演示

- 固定模型提议走完整执行入口，隔离 ROM 逐项读回 10×10 矩阵并以整数消元独立核秩。金融表单只更新 PV，RANM 回包丢失后只继续求秩。三个用例串行加入联调。
- 独立宿主实测 3 项通过。矩阵 26 键、金融 7 键，恢复案例 3×3 只生成一次，保留原有栈底。

## 2026-12-20 — 记录 0335 — C2 至 C4 整理可复现演示和讲解材料

- 记录五段演示、三个面试案例、简历短版和面试详版，写清模拟、固定路径、真人与真实模型证据的差别。注明故障 09 判据变化。
- 已核对脚本入口、版本和文档链接，量化材料限可比离线样本。

## 2026-12-20 — 记录 0336 — A4 根据执行记录生成操作说明

- Flash 复测出现极限结果正确却补写了不存在的 quote 按键。对已完成且具有目标栈对象的计划，程序用已完成步骤、接收记录与复读值生成说明。保留模型声明不一致检查，网页撤回旧声明时同步删去过时文本，保留工具证据。替换展示不计成模型重试。
- Agent 相关测试 37 项、网页类型检查及 22 项测试通过。此前真实模型报告保留原文偏差。

## 2026-12-20 — 记录 0337 — A4 展示六种验证结论

- 网页按最终验证事件区分已验证、已读回、证据不足、声明不一致、等待中和执行失败。只在已验证时显示成功标记。
- Agent 构建、网页类型检查和网页测试 22 项通过。

## 2026-12-20 — 记录 0338 — 隔离并行 ROM 测试的构建目录

- 评测宿主支持通过 MAC50G_EVAL_SCRATCH_PATH 复用单独预编译的 SwiftPM 测试目录，避免多批评测互相等待构建锁。默认路径不变。
- 在独立目录运行 Swift 测试和隔离宿主联调，同时运行原目录的实测。10 个隔离联调场景全部通过，覆盖清栈、复盘、计划、丢包恢复和导师。

## 2026-12-20 — 记录 0339 — 限制穿插只读操作的失败重试

- 实测关闭计划的极限题在读屏、查手册、换键之间反复切换，原有相同调用计数无法触发。保留相同观测四次的上限，再对未成功推进的输入工具累计六次失败，触发任务停止。
- 上下文与授权定向测试共 18 项通过，包含读写交替和成功输入后重计。严格离线回放 34 项通过。

## 2026-12-20 — 记录 0340 — 核实矩阵组合任务的全部已知步骤

- 用原题中明确的矩阵输入、生成要求和已登记命令复核计划。漏求秩、漏打印时只显示读回和缺项，分批补齐后仍可验证。
- 两条误验证回归在修复前可重现，修复后 Agent 全部 150 项通过。检查范围限于已识别目标。

## 2026-12-20 — 记录 0341 — 记录 Flash 小样本对照与预算核对

- 分列 34 个离线断言、100 条固定设备路径的 281 个检查点、10 个隔离联调场景和真实模型对照。四题配对与矩阵七配置另列，保留预试失败、首次 API 异常和极限讲解错误。
- 复查实际边沿、原始对象、终态和答复，独立消元核对矩阵。12 份评审副本通过计分器校验并生成本地 HTML，未提交原始记录。全部 278 次 Flash 请求含四次用量缺失，累计保守上界 15.856896 元。已停止付费测试并检查文档引用。

## 2026-12-20 — 记录 0342 — 让真实输入锁通知覆盖 AppKit 键鼠路由

- 将前台、窗口与 ROM 就绪条件提取为默认行为不变的谓词，测试在隐藏窗口注入就绪条件，保留真实控制服务、输入锁通知、首响应者与事件接收逻辑。
- 键盘和鼠标按下后落锁会释放旧输入并阻断新输入，紧急停止清除长按、旧令牌失效、恢复后两种输入独立释放。Swift 全量 502 项通过，另跳过需专用环境的宿主一项，相关 17 个套件 128 项通过。未做桌面网页点击。

## 2026-12-20 — 记录 0343 — 只按宿主确认过的输入更新按键记录

- 去掉回执缺失时将请求当成已接收的回退。缺失或错序的回执保留未知状态并阻止重发。长按没有改变时不虚构按下或释放。同步模拟宿主的回执格式。
- 7 组相关测试 55 项通过，包括两项新检查、历史回放、64 轮限制、停止和部分接收，严格回放 34 项通过。

## 2026-12-20 — 记录 0344 — 让中断后的矩阵续算复用原对象

- 明确请求恢复时重新持锁核对旧现场。只接受已核准矩阵后唯一未发出的 RANK、DET 或 TRN，重验原题与上一步完整对象，仍走原工具、授权和稳定读回。计划与矩阵仅存于会话内存，未决输入、打印及改写操作不自动重放。
- 检查点 9 项通过，包括锁定时对象被替换。隔离 ROM 中在 3×3 随机矩阵生成后停止，下一轮只提交 RANK，读回 3 与独立消元一致，重复恢复零发键。

## 2026-12-20 — 记录 0345 — 绑定打印范围并阻止重复请求

- 检查高层录入、逐键 ALPHA 及软键对应的 PR1、PRST 和 PRLCD 请求，区分栈顶、全栈与屏幕。拒绝未授权、扩大范围或重复提交的打印。打印回包丢失时要求复读纸带。
- 授权测试 15 项全部通过，严格回放 34 项通过，包含只打印一次与读回异常。

## 2026-12-20 — 记录 0346 — 独立核对栈顶打印与纸带

- 复用 multi-08 的题面和首轮建场路径。脚本只提议 PR1，Agent 检查许可并在隔离宿主读回新增纸带。
- 真实 ROM 联调只执行一组 PR1，纸带从空白变为一份 60，栈顶 60 与下层 73 未改变。未连接用户打印设备。

## 2026-12-20 — 记录 0347 — 用矩阵任务讲清 Agent 的架构和恢复边界

- 架构导读补充对话、任务、设备的状态归属，以及从检索、Zod 计划到 ROM 和本轮核验的调用链。补入独立确认、跟练、复盘、两类中断和现场恢复限制。
- 演示页增加实际跨轮续算和纸带证据。两页合计 64 个本地链接通过检查。

## 2026-12-20 — 记录 0348 — 阶段 5 同步 Agent 路线图、评测范围与限制

- 更新 PROJECT_PLAN、AI_AGENT_ROADMAP、AI_AGENT_EVALUATION 和两份评测 README。分列已核实的能力、限制和后续项，将早期拒绝路径、17 项已知失败和 5 例联调描述更新到当前实测。
- 工具工作区类型与构建通过。工作区 211 项、评测 54 项、隔离 ROM 联调 12 项通过，Swift 全量 502 项通过、1 项条件跳过，固定 ROM 100 题 281 个检查点吻合。九份 Markdown 文档相对链接均有效。
- 仅测 Flash 开发样本。尚未开展跨模型比较或真人跟练，后续继续补强图形、声音和敏感操作证据。

## 2026-12-20 — 记录 0349 — 阶段 5 用原始 LCD 验证绘图计划

- 在 planning/plot.ts 实现两个核实过的函数和窗口，接入能力目录、参数校验、计划执行与最终读回。仅允许 ALG、RAD、空函数表，原题必须给出两轴范围。核实 DRAW 前的窗口，连续两帧一致后逐列核对曲线位置，排除多余线条。
- 规划和图形回归 16 项通过。plan.smoke.mjs 在隔离 ROM 上分别用 20 和 27 键绘制 X² 与 SIN(X)，从原始 LCD 独立核实两组各三个特征点。空图、错图、缺列、截断、额外线条均不能通过。其他函数与坐标范围不开放此技能。

## 2026-12-20 — 记录 0350 — 阶段 5 将蜂鸣操作与音频反馈分开

- task-verification.ts 根据宿主回执识别完整 BEEP 键序。agent.ts 与 execution.ts 对发声请求直接展示本地证据，避免先输出未经核实的模型听感描述。
- task-verification.test.ts 共 5 项通过，包含无实际输入和确有命令回执的对照。宿主没有音频读回，无法据此确认声音或旋律。

## 2026-12-20 — 记录 0351 — 阶段 5 记录非数值结果的验收边界

- 同步 AI_AGENT_ARCHITECTURE、AI_AGENT_EVALUATION、AI_AGENT_ROADMAP 及评测 README。列明绘图区间、纸带份数和声音证据，区分两批共 14 个联调场景与 Flash 付费实验。
- 最终工具工作区类型检查与构建通过，214 个包测试和 54 个评测测试通过。严格离线回放 34 项无失败，九份文档的相对链接检查通过。
- 缺少目标变量与待重置内存的完整只读核验接口，暂不开放删除和重置的批准执行。人工跟练和多模型对照没有实测结论。

## 2026-12-20 — 记录 0352 — 阶段 5 在会话内保留已核实的计算对象

- 新增 object-memory.ts、object-memory.test.ts，在 checkpoint.ts、execution.ts 和 recap.ts 接入。按任务保留最近八轮已验证的计划输出与稳定栈顶，每轮至多八个，使用递增编号。`/objects` 查看列表，`查看对象 #1` 只读查看完整值。原始栈字节不加入检查点导出。
- Agent 构建及 160 个测试通过。覆盖会话隔离、客户端伪造历史、淘汰、稳定复读、未决写入及失败任务。记忆只存于会话内，后续接入按对象授权和操作。

## 2026-12-20 — 记录 0353 — 阶段 5 逐行核实 PR1 新增纸带

- 新增 planning/paper.ts、paper.test.ts 并接入 planning/matrix.ts。根据对象类型生成纸带逻辑行和实际折行，核对内容、前缀、传输字节与可用的图文行数，不再直接比较矩阵公式与多行文字。
- 5 个纸带单测通过。隔离 ROM 2.15 分别打印长整数、两种实数、向量、字符串、复数、代数式与两种矩阵，9 项通过。既有只打印栈顶 60 的联调通过。非标准格式保守报告未核实，不自动重印。

## 2026-12-20 — 记录 0354 — 阶段 5 在计划和底层输入之间统一打印范围

- 新增 operation-scope.ts、operation-scope.test.ts，authorization.ts 与 planning/request.ts 共用当前请求的单一范围判定，区分结果、栈顶、特定对象、全栈和屏幕。显式否定、含糊份数和范围冲突时不发放权限。对象类目标需要额外身份核对。
- 授权、规划和完成判断定向测试 34 项通过，严格离线回放 34 项通过。后续把会话中定位出的目标绑定到受控执行路径。

## 2026-12-20 — 记录 0355 — 阶段 5 按原值恢复可安全录入的栈对象

- 新增 planning/restore-object.ts、restore-object.test.ts，在 planning/matrix.ts 提取按行构造的整数矩阵键序，在 planning/observe.ts 共用分批录入。先检查对象身份和现场，原位要求不符时拒绝。仅在精确十进制 RPN 主栈重录整数与受限整数矩阵，不重放生成命令。
- 恢复与原规划测试 20 项通过。隔离 ROM 验证一组 10×10 随机矩阵求秩后，按三行分批共 266 键重录，原始对象字节一致，秩和下层的 73 未变。其他类型离开栈顶后暂不重录。下一步接入跨轮请求。

## 2026-12-20 — 记录 0356 — 阶段 5 将跨轮操作绑定到已核实对象

- 新增 object-request.ts、object-execution.ts 和两份同名测试。agent.ts、assistant.ts 在开设备前识别按编号、类型或前一结果的引用。多义或缺失先澄清，查询只读。核实单个目标后可取回、打印、求秩、转置、求行列式或做整数续算。
- execution.ts 提取共用的工具与预算检查，tool-executor.ts、authorization.ts、operation-scope.ts 将本次操作和目标一同核对，不向模型开放历史对象写入权。checkpoint.ts 和 planning/observe.ts 复核稳定读回。错误、取消和回执不明均不切换路径重试。
- Agent 181 个测试通过。扩展 tools/evals/plan.smoke.mjs，三条新增隔离 ROM 联调通过。求秩后跨轮打印与原矩阵逐字节一致，纸带全部 100 项吻合，秩和栈底未变。另验证 42 乘 3 再取回 42、保留矩阵求行列式。联调使用脚本模型，未调用云端。
- 一次只允许一个明确的历史对象操作。不能确认的输入组合要求指定编号或澄清，未放开清栈、写变量、删除和重置。后续继续检查非计划路径及跨轮异常。

## 2026-12-20 — 记录 0357 — 阶段 5 限制单独打印时的改栈和隐式随机生成

- operation-scope.ts 和 authorization.ts 在执行独立打印前限制实际键序及软键功能。直接按键和语义指令的 RAND、RANM 均检查本轮是否要求新的随机对象，避免把读取已有随机对象解释成再次生成。
- authorization.test.ts 增加跨批次放行、拒绝先换目标、错误软键与随机数权限用例。相关测试 46 项和离线定向回放 34 项均通过。Swift 构建和完整测试通过。仍不能判断任意自定义 RPL 程序的内部副作用。

## 2026-12-20 — 记录 0358 — 阶段 5 追踪跨轮变换的来源对象

- object-memory.ts、object-request.ts、object-execution.ts 用编号关联上一步或此前任务的实际输入，沿来源查找原对象。来源过期时拒绝替代。planning/index.ts、planning/matrix.ts 和 execution.ts 也会核对并记下原题明确引用且将被消耗的已有栈对象。
- object-request.test.ts、object-execution.test.ts 增加跨轮来源过期、转置原始栈对象、指定上一轮及原始字节隔离测试。相关对象与计划测试共 36 项通过。来源编号只在当前会话有效。

## 2026-12-20 — 记录 0359 — 阶段 5 验证网页会话的对象和权限隔离

- tools/packages/mac50g-agent/test/web.test.ts 通过本机 HTTP 接口核对同一会话的只读查询和单份打印。切换对话后，即使传入伪造检查点、旧答复和原编号也不得复用对象或发键。网页测试的会话日志统一写入临时目录。
- 四项网页接口测试通过。工具包共 243 项测试和 54 项评测测试通过，17 项隔离 ROM 联调全部通过。接口测试使用模拟模型与宿主，隔离联调使用脚本模型和真实计算器内核。

## 2026-12-20 — 记录 0360 — 阶段 5 区分新样本请求和对已有对象的描述

- object-request.ts、operation-scope.ts 和 planning/request.ts 统一核对显式历史来源、新建意图和随机命令权限。带尺寸的回指先确定对象再核对尺寸，独立来源有歧义时不擅自选择。明确请求新样本时仍支持一次生成与后续运算。
- 补充 object-request、object-execution、authorization、planning 和 plan-completion 测试，调整 tools/evals/plan.smoke.mjs 的跨轮用例。用“计算一个随机 10x10 矩阵的秩”和“打印这个数组”两句联调，隔离 ROM 中新对象只生成一次，重录字节、100 项纸带、保留的秩及原栈底全部吻合。
- 工具类型检查及构建通过，工具包测试 244 项、评测测试 54 项、严格定向回放 34 项全部通过。新建与引用的自然语言识别仍受支持的语法和操作限制。

## 2026-12-20 — 记录 0361 — 阶段 5 记录跨轮对象的使用方式与验收范围

- 更新 docs/AI_AGENT_ARCHITECTURE.md、docs/AI_AGENT_ROADMAP.md 与 docs/PROJECT_PLAN.md，说明对象编号、来源、保留期限、本轮权限和可安全重录的类型。区分本地只读查询、新操作与中断恢复。
- docs/AI_AGENT_EVALUATION.md 和 tools/evals/README.md 补充三项跨轮场景及 17 项隔离联调结果。检查本次新增或调整的 18 处文档链接及锚点，均指向现有文件或章节。未调用付费模型，未改动日常计算器的栈或纸带。

## 2026-12-20 — 记录 0362 — 阶段 5 按子句分辨新建和打印权限

- 真实请求“计算一个随机行列式的 rank 并将此矩阵打印到纸带上”在创建前被当作已有对象查询，上一版只验证了先生成、下一轮再打印。operation-scope.ts 分开识别生成子句和打印宾语，拒绝同句多个打印目标。object-request.ts 可识别“此”“该”和纸带去向。
- operation-scope.test.ts、object-request.test.ts 增加有无逗号、否定、打印范围和同义表述回归。相关 48 项测试通过。本步只修授权与已有对象表述，仍需接入同轮对象来源和缺参澄清。

## 2026-12-20 — 记录 0363 — 阶段 5 同一请求绑定原始输入、计算结果和打印目标

- 新增 object-plan.ts，assistant.ts 与 agent.ts 共享解析结果。输入可来自本次新建、原文、指定栈顶或会话记录。checkpoint.ts 只在当前会话等待下一条尺寸回复。取消、新任务、切换对话均不会带走原授权。object-request.ts 与 operation-scope.ts 补充秩、行列式和原值的表述。
- object-execution.ts、authorization.ts 逐步绑定原值重录、计算、交换和打印，共用一次输入锁和打印计数。需打印输入时先保留它，计算后核对两层再交换并打印，最后恢复结果在顶。输出与纸带分别核实，失败不切换路径、不重发。一个计划目前限一次计算和一份打印。
- 新增 object-plan.test.ts、object-workflow.test.ts，补充 object-execution.test.ts 和 web.test.ts。工具包 252 项、评测 54 项、严格回放 34 项通过。类型检查、构建及网页会话回归通过。tools/evals/plan.smoke.mjs 新增缺阶数再补参的真实 ROM 场景，验证3×3 方阵的九项纸带、独立求秩、原始字节和实际键序。
- 18 项联调初跑 17 项通过。独立打印已离栈对象的前置重录被误拒，增加专门的重录绑定和整数回归后，10×10 重测通过。另一次独立重测遇到瞬时忙碌提前停止，后续单独处理。

## 2026-12-20 — 记录 0364 — 阶段 5 批次间遇到短暂忙碌时只复读状态

- 10×10 跨轮重录有一次在批次之间收到计算器尚未就绪的提示，另一次相同命令通过。planning/observe.ts 在无待处理按键、无长按且未关机、CPU 暂忙时，间隔 60 毫秒最多复读五次状态。其余条件和后续 LCD、深度与原值检查保持不变，等待期间不发键。
- restore-object.test.ts 模拟每次录入后短暂忙碌，确认四批仍各提交一次。持续忙碌有限等待，排队、长按和关机立即停止。类型检查、构建、254 项工具包测试、54 项评测测试和 34 项严格回放通过。

## 2026-12-20 — 记录 0365 — 阶段 5 记录同轮对象计划与补参联调结果

- docs/AI_AGENT_ARCHITECTURE.md 说明同轮输入和计算结果的区别、等待补参的有效范围、单份打印和栈顺序。docs/AI_AGENT_EVALUATION.md 与 tools/evals/README.md 更新隔离宿主场景及复现方法。8 处新增或调整的链接通过检查。
- 最终源码使用两个独立的 Swift 构建目录串行运行各组用例，8 项与 10 项均通过，共 18 个不同场景，无失败或跳过。原话补充 3 阶后仅生成和打印一次，独立核对九个元素及秩。10×10 跨轮重录逐字节一致，纸带 100 项吻合。没有调用付费模型或在日常计算器上发键。

## 2026-12-20 — 记录 0366 — 阶段 5 已授权计划从关机状态启动时单次唤醒并复核原栈

- 本地对话中“10”已正确补全随机方阵的阶数，生成、求秩和打印原矩阵均已规划。首个 get_status 返回已关机、持锁、空闲且保留三层栈。原执行入口直接暂停，未提交按键。通过隔离宿主关机后原样复现。现有记录无法确定关机原因。
- 在 execution.ts 和 planning/wake.ts 中为已验参的普通计划与本地对象计划共用一次唤醒机会。只在首次写入前确认 ROM、输入锁、关机、键盘空闲及有效栈深，保留非空栈顶，再复核设备状态。单独按一次 ON 后等候两次一致的亮屏读回，核对栈深及原栈顶。执行中、恢复、探索、复盘和等待补参不主动唤醒。回执不明、取消或状态变化时停止，不重发。
- 授权和检查点保留真实 ON 记录，只允许确认关机后的首个独立 ON 通过黑屏检查。开机不算原值重录，不增加打印权限。系统提示移除异常屏幕反复按 ON 的指引。新增 wake.test.ts 等回归，覆盖标量、只读、禁止开机、持锁、延迟亮屏、黑屏、丢包、取消、对象替换与弹窗。
- 类型检查、构建、261 项工具包测试、54 项评测测试及 34 项严格回放通过。隔离宿主先分组通过 19 项，补充普通打印关机场景并重跑四项开关机对照，共 20 个不同场景通过。用右移位和 ON 主动关机，原话补“10”后只发送一次 ON、一次生成、一次求秩和一份打印，纸带 100 项和独立消元结果吻合，原三层字节不变。普通计划也仅打印一次 60，第二层 73 保留。未在日常计算器上发键。

## 2026-12-20 — 记录 0367 — 阶段 5 补充关机唤醒的使用边界和验收方法

- docs/AI_AGENT_ARCHITECTURE.md 记录已授权计划在首个写步骤的开机条件及停止规则。docs/AI_AGENT_EVALUATION.md 与 tools/evals/README.md 更新 20 项联调结果、关机方式和四项对照的运行命令。
- 核对新增或变更的 6 个相对链接、代码块和差异格式，确认筛选表达式准确匹配两组共四个开关机对照场景。

## 2026-12-21 — 记录 0368 — 阶段 5 把已验证操作与实际输入、输出编号关联

- 实测先算 15×4 再单独打印时，纸带从 1724 字节增至 1728 字节并新增 60。第三轮省略目标后，原解析无法引用上次实际打印的对象，计划与按键授权均拒绝，纸带不变。先补足会话中的操作事实。
- object-memory.ts 与 checkpoint.ts 仅在本次任务通过稳定读回、完整步骤与回执检查后记录动作、输入编号和结果编号。计算沿实际来源关联，普通计划和对象执行器在核对新增纸带后显式指向使用的对象。仅使用旧对象时不制造新的计算结果。引用本轮步骤时保留原始下标，不能跳过缺失的步骤误绑到相似值。下一次设备任务开始即清除上次的操作关联，不继承权限或历史按键。
- object-memory、object-execution 和 object-workflow 等 38 项定向测试通过。类型检查、构建、262 项工具包测试、54 项评测测试和 34 项严格回放通过。覆盖原矩阵与派生值分别打印、同值不同编号、过期引用、任务失败和回执不明。

## 2026-12-21 — 记录 0369 — 阶段 5 按本轮授权使用上次操作的对象

- 新增 operation-reference.ts，按动作区分上次使用的输入和产生的结果。object-request.ts、object-plan.ts 先从同一会话的已验证操作找唯一编号，再根据当前指令确定本轮动作。已有打印、求秩、求行列式、转置和整数运算等共用输入与结果定位。缺少来源、同型歧义和否定等场景不交给模型补充授权。取消无会话时将“这个结果”直接替换为栈顶的例外。
- operation-scope.ts 在权限判断时排除描述旧动作的定语。省略宾语的追加打印只授予已绑定的单份对象打印，不能用裸 PR1 或上次授权发键。object-execution.ts 仅在当前栈顶两层核实对象时允许原地重印。若目标位于第二层，交换前后核对两层并恢复原顺序。无法确认时停止，不重建对象或盲目打印。
- 原联调预置了首轮算式的结果，未覆盖真实会话。首次给该用例传入空会话时，“这个结果”被正确拒绝。现将开关机对照明确为打印栈顶。新增完整会话，从 multi-08 首轮实际按键开始，两次独立请求各多印一份 60，纸带依次为 0、4、8 字节，下层 73 不变。随后引用打印过的数乘 3，栈顶读回 180，未再印。另测求秩后重印第二层的原矩阵，核对纸带内容、按放事件与全部栈层字节。
- 类型检查、构建、268 项工具包测试、54 项评测、34 项严格回放和 21 个不同的隔离 ROM 联调场景均通过。最终构建单独重跑四项打印相关场景通过。额外对照 100 道题的 115 条原话，固定同一个标量，切换有无上轮已核实的打印记录，未产生额外的打印授权。没有调用付费模型、在日常计算器上发键或改变固定语料。

## 2026-12-21 — 记录 0370 — 阶段 5 记录操作引用边界和多轮验收方法

- 更新 docs/AI_AGENT_ARCHITECTURE.md 的动作、输入与结果选择规则以及省略宾语的授权范围。docs/AI_AGENT_EVALUATION.md 和 tools/evals/README.md 区分预置栈的设备测试与真实按键开始的多轮用例，记录 21 个联调场景的结果。
- 核对变更行中 9 个相对链接和全部代码块。两条筛选命令分别匹配预期的四项开关机对照和两项多轮引用测试。

## 2026-12-21 — 记录 0371 — 阶段 8 让主应用链接当前 macOS SDK 并保留 13.0 部署目标

- 在 macOS 27.3 的全新构建目录复现主程序 `LC_BUILD_VERSION` 的 `minos` 和 `sdk` 均为 13.0。重放 Swift Build 的链接命令，确认仅有 `--sysroot` 时 Clang 给链接器传入了两个 13.0。临时 AppKit 窗口对照显示，同一系统下按旧版和当前 SDK 链接的原生按钮外观和占用范围不同。
- `Package.swift` 只对 Mac50g 目标向 Clang 链接驱动显式传递当前 SDK 的 `-isysroot`。`script/build_and_run.sh` 和 `script/package_dmg.sh` 通过 `xcrun` 选择 SDK，调用新增的 `script/verify_macos_sdk.sh` 检查每个架构的实际链接结果。未提高最低系统版本。
- 脚本语法、旧 SDK 和最低版本不符的拒绝用例通过。Debug 及按打包参数构建的 arm64、x86_64 Release 均为 `minos 13.0`、`sdk 27.3`。全量 `swift test` 通过 502 项，隔离评测宿主条件跳过 1 项。临时应用包用隔离 ROM 会话启动、导出 131×80 LCD 后正常退出。已同步 CodeGraph。尚未在 macOS 13 或 Intel 实机运行，下一步精简计算器主窗口。

## 2026-12-21 — 记录 0372 — 阶段 3 将原生窗口按钮融入计算器面板上沿

- `CalculatorWindowController` 采用全尺寸内容视图和透明标题栏，保留窗口名称与 AppKit 标准按钮。`CalculatorFaceView` 去掉左上角型号文字，将六个指示灯排在系统按钮对侧，按安全区为 LCD 留出空间。`CalculatorWorkspace` 移除主窗口工具栏，保留显示菜单、⇧⌘P 和 ⇧⌘A，清理两种语言的旧提示并更新中英文 README。
- 复现拖动分隔线后 `NSSplitView` 将子视图重新铺满窗口的问题。改由 `WorkspacePanel` 和 `CalculatorViewController` 将停靠内容、外部皮肤约束在各自的安全区内，窗口尺寸补回皮肤所需的高度。新增原生窗口按钮、拖动命中、停靠面板、分隔线布局和菜单快捷键回归检查。
- macOS 27.3 上用隔离会话导出 131×80 LCD，验证主窗口缩放、打印机和助手的快捷键收放。临时调试副本测得默认面板的系统按钮和指示灯中心均距顶部 16 pt，Calypso 2K 皮肤在 32 pt 安全区下保留 426×702 pt。顶部空白处拖动已进入 AppKit 的 `performDrag`，合成事件未产生实际位移，仍待实鼠确认。
- 全量 `swift test` 通过 504 项，隔离评测宿主条件跳过 1 项。已同步 CodeGraph，核对 `dist/Mac50g.app` 的主程序与 Debug 构建一致，Debug 和 arm64、x86_64 Release 的部署目标为 13.0、SDK 为 27.3。尚未在 macOS 13 或 Intel 实机运行。

## 2026-12-21 — 记录 0373 — 阶段 8 为调试和发布应用设置图形计算器图标

- 将选定的 F 款窗口与掌上计算器图案制成 1024×1024 透明 PNG，保存在 `Packaging/AppIcon.icon/Assets/Calculator.png`，不标注机型。普通位图资源目录在本机显示宽灰边，改用 Icon Composer 的 `icon.json` 调整图层占比和位置，保留窗口按钮及底排按键。
- 新增 `script/install_app_icon.sh`。调试和发布脚本在组装主包时用 Xcode 的 `actool` 编译图标，将生成的索引项合入主包 `Info.plist`。没有 Icon Composer 工具链时从同一 PNG 生成十档 ICNS。`script/package_dmg.sh` 挂载后只读核对图标，`script/package_source.sh` 检查归档中的图源、配置和安装脚本。
- macOS 27.3 上通过 `script/build_and_run.sh` 重建调试包，隔离启动导出 131×80 LCD 并正常退出。目视核对系统返回的图标，调试包、运行进程和临时双架构应用的 256 像素图标一致。临时应用通过本地签名和严格校验，编译资源含 1024 像素图标。仅命令行工具路径解包核对十档尺寸及透明通道，缺少 ICNS、缺少资源目录或名称不符均被拒绝。
- 脚本语法和差异检查通过，全量 `swift test` 通过 504 项，隔离评测宿主条件跳过 1 项。已同步 CodeGraph。尚未在 macOS 13 或 Intel 实机检查显示效果，下一步从干净提交验证本地安装镜像。

## 2026-12-21 — 记录 0374 — 阶段 5 成组保存已验证的操作对象

- 最新会话要求把原矩阵和求出的秩都打印到纸带。现有对象操作只保存一个被使用的目标，无法完整表示本轮多个操作事实。先将普通计划、对象计划、检查点与会话记忆统一为有序的使用记录列表。
- 按每条记录的来源编号或同轮输出下标与实际读回核对。任一目标不可追溯时整组使用记录都不进入下一轮，防止多项因丢失一条而被当成唯一对象。不改变已验证的计算结果，不继承执行权。
- Agent 构建和 29 项会话记忆、操作引用、检查点与对象执行定向测试通过。覆盖旧对象与本轮结果逆序使用和部分匹配失败。已同步 CodeGraph。

## 2026-12-21 — 记录 0375 — 阶段 3 将打印机和助手限定在计算器主窗口内

- 将打印机和助手改为 `PrinterViewController`、`AIAssistantViewController`，删除两套独立窗口、弹出和重新停靠入口。`WorkspacePanel` 只保留收起按钮，`CalculatorWorkspace` 按面板与工作区的父子关系判断可见性。收起后复用原视图，保留纸带、助手页面及宽度。
- 启动时优先恢复已停靠的面板，旧版 `detached` 值按剩余空间转成停靠或隐藏。仅能容纳一侧时，手动打开另一侧会先确认新面板可用，再收起原面板。连一侧最小宽度也放不下时保留原布局。打印机菜单先确认面板已在主窗口中。同步两种语言资源、使用说明和相关计划。
- 新增和调整宽度边界、旧布局恢复、收起和展开、键盘焦点、纸带和助手草稿的测试。首次并发测试缺少应用测试组的结束记录，单跑工作区、打印机各 6 项通过。全量 `swift test --skip-build --no-parallel` 通过 505 项，隔离评测宿主条件跳过 1 项。构建通过，隔离启动导出 131×80 LCD 后正常退出，已同步 CodeGraph。下一步在计算器上沿补上常驻面板开关。

## 2026-12-21 — 记录 0376 — 阶段 5 按指定顺序分别打印输入和结果

- 复现本机最新会话的零发键拒绝。原对象计划只能二选一，尾部的独立尺寸又被并入打印宾语。现在按单一新建来源绑定尺寸，把整组打印要求按顺序解析为输入和结果。字面量、栈顶与会话旧对象共用同一规则，缺尺寸可在下一轮补充，歧义、重复别名、额外动作或参数冲突时先澄清。区分“分别打印”和“别打印”。
- 本地执行器从实际读回绑定每个目标。发出 PR1 前核对顺序、角色、对象值与完整按键，每项只允许一次，普通模型工具不能借此多印或扩大范围。逐项核对新增纸带和栈层，打印原输入后恢复顺序。回执缺失时报告已核实与未核实项，停止且不重发。多项打印后若省略重印目标则先询问。
- 类型检查、构建、工具包 275 项测试、评测自检 54 项及严格回放 34 项通过。分两组跑完 23 个隔离 ROM 场景，最终构建又复跑两项新增场景。对 10×10 请求逐一核对 100 个元素和独立消元得到的秩 10，对跨轮续算反向核对纸带 126、42 和栈底 73，同时比对实际按键和输入锁。已同步 CodeGraph。

## 2026-12-21 — 记录 0377 — 阶段 5 同步多目标打印的授权边界与联调方法

- 更新助手架构、评测实测记录和评测入口。说明输入与结果的两种打印顺序、尺寸绑定、逐项核对、遇到不确定回执即停止，以及多项打印后省略目标的处理。宿主联调更新为 23 个场景，补上两项独立复测命令。
- 核对实测日志和复测命令，检查三份文档的 87 个相对链接、代码围栏和差异格式。

## 2026-12-21 — 记录 0378 — 阶段 3 在原生窗口按钮旁加入打印机和助手开关

- `WorkspaceControls` 使用两个独立的 AppKit 开关按钮，由 `NSTitlebarAccessoryViewController` 排在系统窗口按钮旁。它们与六个状态灯共用深色面板的绘制逻辑。开关高亮与面板实际可见性同步，显示菜单、快捷键、面板关闭、状态恢复和创建失败共用同一状态。助手控制服务不可用时禁用助手开关。更新中英文使用说明。
- 补充最小窗口和常用尺寸下的原生按钮避让、开关命中、布局恢复、中英文提示、辅助功能标签及开关状态测试。排查测试提前结束时，LLDB 看到主运行循环停止且进程退出码为零。工作区单测改为通过按钮的 target/action 分发动作，避免嵌套 `performClick` 按压动画。默认并发和串行两次全量测试均通过 506 项，隔离评测宿主各跳过 1 项，应用测试组均完整结束。
- macOS 27.3 调试副本用隔离会话导出 131×80 LCD。实机点击打印机和 AI 两个开关后，同一主窗口同时显示左侧纸带和右侧助手。按 ⇧⌘P 后打印机收起，助手仍亮，点击助手关闭按钮后两开关均关闭。已核对窗口上沿的实际渲染和辅助功能状态，未发送助手任务。
- `script/build_and_run.sh --verify` 已重建并启动调试应用，核对主程序、图标、语言资源和 `minos 13.0 / sdk 27.3`。已同步 CodeGraph。窄屏容量边界已用自动化测试覆盖，未在 macOS 13 或 Intel 实机验证。

## 2026-12-21 — 记录 0379 — 阶段 3 统一停靠面板和打印预览的石墨配色

- 在浅色外观下复现两侧工具栏和打印纸仓偏白。CalculatorFaceView 与 WorkspacePanel 共用 GraphiteFinish 的机身渐变和哑光纹理，仅对侧栏使用深色外观。CalculatorWorkspace 改用深灰分隔线。两侧工具栏均高 44 pt，内容区边距和圆角一致。
- PrinterPanelView、PrinterPaperView 与 PrinterViewController 将纸仓和文字底色改为深灰，纸卷与文本中的图形行采用接近 LCD 的灰绿色。保留附件的黑白原图及整卷复制、导出和打印路径。截图检查还发现 NSTextView 裁掉了行号，现恢复绘图前的裁剪区并按文本容器原点对齐。
- CalculatorWorkspaceTests 和 PrinterPanelTests 覆盖明暗外观、标题栏下方与内容区底色、纸带色调、图形附件和行号对比。定向 34 项通过。全量串行 Swift 测试通过 508 项，隔离评测宿主条件跳过 1 项。已同步 CodeGraph，swift build 通过。
- macOS 27.3 临时应用用隔离 ROM 会话导出 131×80 LCD，装入示例打印流，目视核对纸带、文本、行号、矩阵和曲线。未连接实体打印机。助手内页仍有独立的网页配色，下一步对齐加载背景、消息和输入控件。

## 2026-12-21 — 记录 0380 — 阶段 3 让内嵌 AI 助手沿用计算器的配色和按键样式

- 只指定 AppKit 深色外观后，WebKit 读回网页正文底色仍为白色，对话区域为近黑。AIAssistantViewController 现在在页面脚本之前为根节点设置石墨主题，并让页面下方透出原生面板。AssistantLanguageTests 检查页面初始化、切换语言后主题和草稿的保留，以及页面下方的透明度。
- App.vue 与 style.css 将对话底色对齐原生纸仓，区分消息、输入框和设置区。示例问题使用两列等高按键，发送键沿用蓝色，调亮深色背景上的核对与警告文字。i18n.ts 防止欢迎语的 HP 50g 在窄面板内断行。独立网页保留跟随系统外观的逻辑。
- macOS 27.3 隔离会话导出 131×80 LCD，检查 AppKit 和 WebKit 截图。两种系统外观下 360 pt 面板的网页可用宽度和内容宽度均为 344 pt，中英文控件没有横向溢出。网页正文与对话区域均读回 RGB(33, 35, 39)。用本地模拟消息核对成功、结果不符和失败提示，未请求真实模型。
- 工具包类型检查、网页构建和 22 项网页测试通过。全量串行 Swift 测试通过 508 项，隔离评测宿主条件跳过 1 项。已同步 CodeGraph。script/build_and_run.sh --verify 重建并启动调试应用，主程序与 Debug 构建一致，部署目标 13.0，SDK 27.3。尚未在 macOS 13 或 Intel 实机检查外观。

## 2026-12-21 — 记录 0381 — 阶段 3 上移 AI 助手标题和对话区

- WorkspacePanel 将右侧助手的 44 pt 标题行移到面板顶部，正文仍在窗口安全区内。系统窗口按钮位于右侧时，助手标题和关闭按钮一起下移避让。左侧打印机工具栏和底部输入框保持原位。
- CalculatorWorkspaceTests 在 360 pt 和 420 pt 面板宽度下检查标题位置、关闭按钮命中和收放，使用测试窗口模拟右侧系统按钮，并更新换肤和拖动分隔线后的内容高度断言。定向测试通过 21 项，全量串行 Swift 测试通过 510 项，隔离评测宿主按条件跳过 1 项。已同步 CodeGraph。
- macOS 27.3 隔离会话导出 131×80 LCD，目视核对 1342×841 pt 双面板窗口截图。助手正文上沿距窗口顶部从 76 pt 减至 44 pt，对话区增加 32 pt。投递 AppKit 鼠标按下和抬起事件，确认助手可关闭和重新展开，打印机一直展开。未在从右向左的桌面实测。
- script/build_and_run.sh --verify 已重建并启动调试应用，主程序与 Debug 构建一致，部署目标 13.0，SDK 27.3。主程序签名校验通过，调试应用整包签名校验仍报告缺少资源，与改动前一致。

## 2026-12-21 — 记录 0382 — 阶段 8 去除 Dock 图标外圈的深色边框

- 旧图标的透明留白露出了 Icon Composer 的深蓝底色，80 像素图标左右各有约 3 像素的深色条。修改 `Packaging/AppIcon.icon/icon.json`，让背景渐变衔接窗口的蓝色，将图层缩放从 1.055 调到 1.155，偏移改为 (18, -11)。保留原始 PNG 和旧工具链的打包路径。
- macOS 27.3 上用 `script/build_and_run.sh --verify` 重建并启动调试应用。分别用 `NSWorkspace` 和 `NSRunningApplication` 读取应用包和进程图标，按 32、64、80、128、256、512 像素绘制并比较，六档结果一致。目视核对修改前后的 80 和 128 像素图标，蓝色背景已延伸至两侧，左上角三个按钮与底排按键均完整。
- 用发布版 `Info.plist` 模板组装临时应用，图标安装和 `--verify` 校验通过。全量串行 Swift 测试通过 510 项，隔离评测宿主按条件跳过 1 项。已同步 CodeGraph。未在 macOS 13 实机检查，后续验收时需核对旧系统的 ICNS 显示。

## 2026-12-21 — 记录 0383 — 阶段 8 分离图标的窗口与计算器，保留完整机身

- 补充记录 0382 的验收结果。此前放大合成图消除了黑边，也裁掉了部分机身上下沿，原图自带的窗口圆角仍会与系统遮罩重叠。按 [Apple 图标规范](https://developer.apple.com/design/human-interface-guidelines/app-icons)改为满版背景和独立前景，所有外圆角由系统遮罩生成。
- 在 `Packaging/AppIcon.icon` 中新增 1024 × 1024 的 `Assets/Window.svg`，绘制不透明的银色标题栏、三个窗口按钮和蓝色网格。用内置图像工具从原图提取透明的 `Assets/Calculator.png`。在 `icon.json` 中分成两组，只缩放和移动计算器。机身约占画布高度的 90%，上下各留约 5%。
- `script/install_app_icon.sh` 在无 Icon Composer 的工具链上改用独立的 `Packaging/AppIcon-legacy.png`，避免只打包前景。`script/package_source.sh` 增加两项必需资源检查。后续调整任一层时，需从新版应用的默认外观重新导出 1024 像素的系统图标，同步兼容图。
- 新增 `AppIconTests.swift` 检查分组、背景尺寸及四角不透明度，并抽样检查机身在变换后仍处于画布内。定向测试通过。全量串行 Swift 测试通过 511 项，隔离评测宿主按条件跳过 1 项。已同步 CodeGraph。
- macOS 27.3 上运行 `script/build_and_run.sh --verify`，用 `assetutil` 核对资源目录中的矢量窗口和透明计算器。应用包与运行进程返回的 16、32、64、80、128、256、512、1024 像素图标一致。目视核对 80、128、256 像素下的圆角、机身及底排按键。用命令行工具单独打包并解出十档 ICNS，核对窗口和机身均在。未在 macOS 13 实机验证。

## 2026-12-21 — 记录 0384 — 按原始方案重新核对 Agent 重构进度

- 对照原始计划 d399846、交付版 1040a4e、当前版 076f10f，修订项目计划与升级路线图。更正以限定用例推断通用能力的结论，重新打开 A3–A9、导师与评测中验收不足的项目。明确由模型理解开放目标并依据候选参数定义填槽，保留本地验证与授权。
- 复核时工具包 275 项、评测自检 54 项、Swift 控制服务 42 项、34 项严格定向回放通过。100 条已知 ROM 路径的 281 个检查点与 23 个联调场景均通过。预置动作不能证明模型自主选对技能。两版 Agent 各用五个独立 ROM 会话、固定模型提案验证三个误报及两个对照。已核对实际按键、LCD 文字、栈和纸带，未使用在线模型。
- 检查三份文档的 118 个本地链接、代码围栏和差异格式。下一步先补整题验证和模型理解决策，再验收组合任务与未参与开发的题目。

## 2026-12-21 — 记录 0385 — 按完整算式及最终声明核对按键执行

- 基础按键验收复用数学表达式解析器，比较原题完整结构和实际接收的整段 RPN 输入。无法核实的附加操作及约束只报告读回。逐一核对多份可辨认的结果声明，仍有无法归属的数字时不判成功。
- 在仅应用本次四个代码与测试文件的隔离副本上，Agent 223 项、严格回放 34 项通过。与新入口联调时用五个独立 ROM 会话重放复核提案。只算 `3*4` 判证据不足，漏打印和含歧义的矛盾声明均只报告读回，正确对照仍通过，明确冲突判不一致。实测五条按键记录与提案相符，原栈 73 保留，纸带均为空，输入锁均释放。已同步 CodeGraph。

## 2026-12-21 — 记录 0386 — 由模型提出开放目标并检索候选参数定义

- 通用请求首轮仅开放 `interpret_request`。使用严格结构接收开放目标、原文、依赖、检索词、实体位置与约束，拒绝漏句、越界、前向引用和额外字段。手册与设备分支共享检索词。只在提案有效且明确要求操作时才进入通用设备路径，已有的本地对象与会话控制路径仍保留。
- 取消本地分句猜目标、按绘图整句过滤候选和预填极限请求。根据原文、模型目标及术语召回已登记的技能，再让模型填写 `execute_plan`。提案随用户消息传入，不能扩大权限。更新架构导读、离线模型桩、日志和入口测试。
- `pnpm --dir tools test` 通过工具包 284 项和评测自检 54 项，定向回放无新增退化。已同步 CodeGraph。此步只验证结构与调用链，后续继续替换整句参数匹配并校验组合目标。

## 2026-12-21 — 记录 0387 — 用实体角色和原文位置校验模型填写的函数、区间与窗口

- 移除绘图和定积分的整句匹配。模型分别引用原始表达式和带符号的上下界，按候选定义填写参数。通用校验器按字段比对原文位置、数学结构和十进制值，拒绝截断、重叠、漏值和额外运算。绘图仍只开放经 ROM 验证的两个窗口，必须显式提供四个边界。
- 规划、理解、参数来源、绘图定向测试 23 项通过。隔离 ROM 验证两条曲线的窗口、真实 LCD 和按键记录。新增命名上下限的定积分联调，读取并解码栈顶对象得到精确值 `8/3`，下层保持 73，实际按键与独立路径 9 键一致。固定两阶段模型提案，未调用在线模型。已同步 CodeGraph。

## 2026-12-21 — 记录 0388 — 写入前核对组合目标、引用及必填角色

- 在能力目录中声明必须有原文依据的角色。理解阶段发现缺参时在申请输入锁前澄清。对于多目标或要求逐槽核实的任务，收起可绕过计划的基础写入工具。多目标计划按顺序校验所有步骤，引用必须指向实际前序输出。保留首次授权拒绝的具体原因。
- 新增缺参绘图及打印、漏掉后续目标、交换顺序、遗漏依赖、探索代替执行、跨工具绕行与旧栈误报测试。矩阵 ROM 脚本改用彼此依赖的两个目标，正弦用例改用‘请绘制’。两次编译同时写入测试产物时发生过模块加载错误，单独复跑该文件 4 项及完整工具包 290 项、评测自检 54 项均通过，严格定向回放 34 项通过。已同步 CodeGraph。

## 2026-12-21 — 记录 0389 — 区分能力召回、必填检查与写入条件

- 检查时发现候选中的单字命中会让读屏误要坐标，检索词又可把求秩替换成行列式。改为按角色或数学输入判断是否缺参，整句与各目标的明示动作均在发键前对照计划。参数校验失败后可重新观测和修正提案，不能转为直接发键。
- 用已引用的表达式排除重叠数字，保留原文显式字段名以检查两轮模型都颠倒命名参数的情形。增加错命令、画面读取、指数与上限相同、角色颠倒、探索后尝试发键的回归。工具包 294 项、评测自检 54 项和严格定向回放 34 项通过。已同步 CodeGraph。

## 2026-12-21 — 记录 0390 — 将新建对象的组合请求接入两阶段提案

- 新输入对象的复合请求不再凭本地解析直接执行。模型依据召回的技能定义填写创建参数、计算与输出清单，程序独立校验用户授权的范围、前后依赖和打印顺序。未获一致结论前不连接设备。保留历史对象、显式栈顶和待补尺寸的本地处理。
- 完整 `eval:all` 在此次入口变动前通过 100 题 281 个 ROM 检查点及 24 项隔离联调。改动后 `pnpm --dir tools test` 通过工具包 297 项和评测自检 54 项。重新在隔离宿主执行受影响的五个场景，全部通过。新建 10×10 对象、求秩并打印两项时，核对 100 个原始元素、按键边沿、纸带次序和保留的栈层。只改变动词的正弦请求也通过逐列 LCD 验证。模型输出由脚本提供。已同步 CodeGraph。

## 2026-12-21 — 记录 0391 — 为未绑定对象的用法提问保留只读手册路径

- 对象解析无法认定本地动作、原文又是说明性提问时，将本轮原文交给模型理解。允许查手册并解释，拒绝升级为设备操作。读取已核实对象、追问或拒绝歧义目标时保留已有本地限制。
- 覆盖‘如何打印这个矩阵’选择手册及误选设备两种情况。定向 43 项通过。串行执行 `pnpm --dir tools test`、`eval:probes` 和 `build`，工具包 298 项、评测自检 54 项、严格定向回放 34 项及四个包构建全部通过。已同步 CodeGraph。

## 2026-12-21 — 记录 0392 — 记录两阶段规划首批进展及未通过的验收项

- 项目计划和升级清单按提交区分已实现路径与后续验收。明确已有的受限对象绑定、技能参数与验证范围，保留跨层组合、绘图后打印及真实模型留出评测。回归结果与模型自主规划能力分开统计。
- 核对项目计划、架构导读和升级清单的 127 个本地链接及代码围栏。

## 2026-12-21 — 记录 0393 — 对齐原方案并登记跨轮澄清问题

- 对照 `d399846` 和现有升级清单，在项目计划中补齐参数来源与澄清条件。先按通用规划推进，绘图参数可代选的范围仍待确定。
- 将 15 时 26 分两轮对话的复现结果登记在[跨轮澄清与参数来源](../AI_AGENT_ROADMAP.md#跨轮澄清与参数来源)，关联 A7、A8、A4.1 和 A4.4。保留首轮遗漏追问、次轮来源校验失败及后续图像打印的验收条件，状态为待处理。
- 本次只改文档。检查项目计划、升级清单和架构导读的 128 个本地链接、代码围栏及差异格式，未改动执行逻辑或重新运行设备测试。

## 2026-12-21 — 记录 0394 — 统一模型提案的目标编号与参数出处核对

- 开放目标保留各自的实体、问题与委托依据。能力目录描述输入类型、字段、组合参数与已验证的候选默认值，首次理解只提供检索索引。
- 按原文位置和所属目标校验值、符号、表达式、尺寸与字段。模型提出的默认值只在明确委托的角色和已核实的窗口内可用。此步只提供核对接口，尚未接入跨轮执行。
- 以当前提交范围在独立临时目录编译，运行 grounding、intent、planning、plot 和 assistant 五组测试，44 项通过。运行 codegraph sync . 与 git diff --check。

## 2026-12-21 — 记录 0395 — 用通用待澄清任务核对各轮补充

- 增加 resolve_request 协议。模型区分补充、取消和换题，程序只接收本轮有原文依据、且属于未决目标的回答或委托。每轮保留完整原文及统一位置，拒绝把历史实体当作新输入。
- 保留多个目标、依赖与未解决的问题。分次补充只列出剩余字段，已有参数不能被覆盖。绘图窗口代选只绑定获准的边界，不能提供后续打印权限。
- 在独立目录编译并运行 dialogue、grounding 两组测试，14 项通过。覆盖两轮绘图与打印原例的理解和出处，不涉及设备执行。运行 codegraph sync . 与 git diff --check。

## 2026-12-21 — 记录 0396 — 执行前统一核对候选参数和操作权限

- 将技能和新建对象提案接入同一组按目标核验的参数规则。清除重复的尺寸、极限和表单数值提取逻辑。保留原文对模式修改、随机采样、栈顶计算和打印范围的独立授权。
- 整份计划按目标数量、顺序、前序输出和步骤参数验收，拒绝混合探索与部分执行。模型目标或检索词不能把读取、否定或保留要求变成操作授权。
- 从本步文件和上一次提交独立构建，运行 planning、intent、plot、grounding、operation-scope、objects-proposal 六组测试，46 项通过。运行 codegraph sync . 与 git diff --check。

## 2026-12-21 — 记录 0397 — 在连接设备前完成两阶段提案和跨轮补参

- 助手入口先由模型理解任务。按目标检索候选和手册，再由模型填写 execute_plan 或提出待补字段。开放角色可以绑定到候选参数，不能改写原文位置。通过预检后把同一次提案交给串行执行器重新核对，禁止并发裸键或先执行半份计划。
- 替换会话里的矩阵尺寸专用状态。模型解释回复，未核实的补充保留原待办，取消与换题清除旧授权。原任务独立约束副作用，执行前不写入上次任务的检查点。手册查询、对象引用和独立批准清栈保留原边界。
- pnpm --dir tools test 通过，另运行新加的 3 项 prepare 测试。eval:probes 的 34 项无差异。首轮隔离 ROM 联调 24 项通过，追加的跨轮积分与绘图两项单独通过。固定模型输出，未调用在线模型。运行 codegraph sync . 和 git diff --check。

## 2026-12-21 — 记录 0398 — 去掉新建对象的本地整句规划

- 删除从句式推出整份新建矩阵计划、生成阶数追问并要求模型复刻本地步骤的路径。模型按候选选择输入、计算、依赖和输出顺序。本地验证参数证据、原文授权、目标数量、对象类型和纸带范围。已绑定对象与指定栈顶的本地核对继续保留。
- 目标按数据依赖编号，原文按不重叠的区间核对覆盖。支持先说动作再给输入、后置尺寸及通过模型语义检索计算步骤。新建对象提案同样在连接前检索手册。
- pnpm --dir tools test 通过 317 项包测试和 54 项评测测试。对象等 9 组定向测试 64 项通过。隔离 ROM 再次核对补充阶数、单次生成和原矩阵纸带，未调用在线模型。运行 codegraph sync . 与 git diff --check。

## 2026-12-21 — 记录 0399 — 补充参数与整份提案共用副作用授权边界

- 将清栈、危险操作与变量写入的原文授权条件提到公共模块。在补充回复和结构化计划核验时拒绝夹带这些需要另外处理的操作，防止模型只摘录数值或遗漏后半段要求。
- 运行 64 项规划相关测试，以及 38 项授权、清栈和补参相关测试。网页确认测试在允许本机临时套接字的环境复跑通过。运行 codegraph sync . 与 git diff --check。

## 2026-12-21 — 记录 0400 — 按能力目录检查组合限制并结束无效追问

- 把独立执行限制写入能力元数据，提案和执行器共用。缺项已解决后，如果现有技能不能与其他目标组合，明确说明不能完成整份请求，结束本次待办。禁止将同一输入片段同时当作委托依据。
- 以“绘制 sin(x)图像并打印”后回复“你随便”验证已核实的窗口不会再次被索要，未打开设备也未将输出换成 PR1。此处仅验证理解和停止边界，图像打印仍待实现与验收。
- pnpm --dir tools build、pnpm --dir tools test 和 pnpm --dir tools eval:probes 通过。318 项包测试、54 项评测测试，34 个定向样本无差异。运行 codegraph sync . 与 git diff --check。

## 2026-12-21 — 记录 0401 — 让跨轮澄清与首次提槽共用开放角色绑定

- 首轮无需预知技能字段名。模型可按原实体编号绑定已有证据，也可将未决问题里的开放角色映射到同一目标的一组候选字段，不能更换原值、已知字段或目标归属。
- 更新正弦曲线的隔离 ROM 用例，第一轮只提供“函数”和“坐标范围”，续接时映射为表达式和四个边界，核对授权范围、实际键序与 LCD 特征点。矩阵、积分和绘图三条跨轮路径复测全部通过。
- 最终构建和 pnpm --dir tools test 通过 319 项包测试与 54 项评测测试，eval:probes 的 34 项无差异。运行 codegraph sync . 与 git diff --check。

## 2026-12-21 — 记录 0402 — 同步通用任务理解、提槽和跨轮验收进度

- 更新项目计划、升级清单、架构导读、实测记录与评测入口。标出两阶段任务理解、澄清和操作授权的职责，保留绘图后打印与真实模型独立泛化的待办。
- 本轮 pnpm --dir tools eval:smoke 的 26 项隔离 ROM 联调通过。随后复测 5 项补参与输出场景，字段绑定更新后再次运行 3 项跨轮场景，均通过。只用固定模型提案，未调用在线模型或连接日常计算器。
- 校验修改文档的 169 个本地链接、代码围栏及 git diff --check。

## 2026-12-21 — 记录 0403 — 按统一任务记录重排 Agent 全局重构计划

- 更正记录 0402 对通用理解、提槽与澄清的进度描述。已有模型协议与隔离联调只覆盖部分路径。入口、候选检索、计划和验收仍分别判断用户意图，撤回升级清单中三项完成标记。
- 同步项目计划、升级清单和架构导读。列明待删除的本机语义判断、保留的授权与取证职责、七批迁移及验收条件。将已知失败移入实测记录，分开记录当次停止位置和后续离线对照。
- 检查四份文档共 173 个本地链接、其中 14 个标题锚点，以及表格、围栏、待办和 git diff --check。仅修改文档，未调用在线模型或操作计算器。下一步先统一各入口在禁用设备时输出的任务记录，真实模型自主规划仍待验收。

## 2026-12-21 — 记录 0404 — 统一计算器助手的语义处理规约

- 因多次重构仍按具体问法分派任务，按用户反复明确的架构要求同步 AGENTS.md 与项目规约。意图理解、能力选择和提槽交给模型，禁止在代码或提示词中为单条问法或固定组合增加特判。保留本机控制、校验、授权、执行和取证。
- 核对两处条文一致，检查本地链接、格式和 git diff --check。规约仅约束计算器助手，已有分支的迁移与验收按记录 0403 的计划推进。本次未改动运行逻辑。

## 2026-12-21 — 记录 0405 — 制定阶段 8A 多机型扩展计划

- 新增 [MODEL_EXPANSION_PLAN.md](../MODEL_EXPANSION_PLAN.md)，同步 PROJECT_PLAN.md 与 EMU48_MIGRATION_AUDIT.md。核对标准版 SP68、仓库内 Plus SP67 及公开 Plus SP68 的手册与源码，列出 12 款机型、9 个 Model、Class 判据和每批验收条件。将 SP68+ 的指令差异和 Q 型 FAT16 镜像列为单独验收项。
- 更正原盘点。KML 入口只检查 Q，内核固定按 50g 运行。P 还覆盖 39gs、40gs，48gII 限硬件修订 1。按记录 0136、0151 同步 v2 快照迁移与恢复时保留 Port0 的规则。内部 v3 快照含完整 ROM，用户文档需分离可写差量。
- 从两版 Plus 源码提取并核对 12 行配置的端口容量、卡状态、屏幕高度、周期预算与文档后缀。检查四份文档的 48 个本地链接、12 个标题锚点、8 张表格、代码围栏和 git diff --check。
- 本次只改文档，未运行模拟器或新增机型。下一项先建立只读机型配置查询和 50g 回归，再用 49g+ 验证同 ROM 跨 Class 的切换和存档隔离。其余机型仍需匹配的 ROM、KML 与参考轨迹。

## 2026-12-21 — 记录 0406 — 将助手运行时手册检索迁到 TypeScript

- `searchManual` 在 Agent 进程中只读加载摘要库和逐页库。按文件版本缓存两份索引，重建后更新。保留命令说明、跨页菜单、未索引页、来源定位和操作步骤排序，两库共享一次本机 Ollama 查询向量，模型不匹配、离线或超时时按关键词检索。外部取消继续生效。
- 优先使用 Node 内置 SQLite。早期验证的兼容库会在只读目录尝试建锁，改用 `sql.js` 加载内存副本以保留 Node 20 支持。DMG 脚本只保留兼容库所需的 JS 和 WASM，去除 Python 查询脚本，并将挂载检查改为空 PATH 下实际离线检索。更新安装与发布说明。
- 首轮差分发现 PDF 查询缺页表关联，另测发现非基本多文种平面字符影响前 200 个码点的排序，均已修正。Node 26.13.1、22.12.0 和 20.19.5 各通过新旧实现的 390 组离线结果对照。Node 20 在空 PATH 下查询。Node 26 以两库真实向量模拟 Ollama，30 组混合检索与旧版一致，未调用在线模型或实际 Ollama。
- Node 20 和 26 的手册与助手定向测试各通过 14 项。四个工具包构建通过，沙箱禁止创建测试套接字，在允许本机套接字的环境复跑后 327 项包测试、54 项评测自检通过，34 项定向回放无差异。执行 bash -n、codegraph sync . 和 git diff --check。完整镜像验证需从干净提交构建。

## 2026-12-21 — 记录 0407 — 分离 PDF 建库与手册查询命令

- 从 `build-pdf.py` 移除只读检索和 `--search` 入口，保留提取、索引及续跑功能。开发者使用 `search.mjs` 调用 Agent 的检索实现，默认合并可用库，`--db` 只查指定文件。建库测试直接检查落库内容，查询测试放在 Agent 包中。
- 从 da59fee 构建本机临时签名的双架构 DMG，签名和镜像校验通过。只读挂载后检查手册目录只有摘要库，Node 20.19.5 在空 PATH 下从应用内找到求导操作步骤。未上传或公证。
- 8 项 Python 测试通过。临时提取高级参考手册 693 页，得到 777 条命令和 818 条菜单路径。未生成向量时用新版命令查询，随机矩阵与秩的 JSON 和旧命令一致。Node 20 和 26 各通过 15 项定向测试，复跑 390 组离线和 30 组模拟向量对照无差异。328 项工具包测试、54 项评测自检及 34 项定向回放通过。运行 codegraph sync . 和 git diff --check。
- 追加边界验证发现两处待修正的问题。自建双标题库中，等号紧随幂次时标题排序与旧实现不同。Node 22.12.0 手动启用实验 SQLite 时暴露了不含 iterate 的接口，默认启动时兼容路径正常。

## 2026-12-21 — 记录 0408 — 对齐幂表达式的手册标题加权

- 修复移植中正则分组层级的差异。等号紧随幂次时仅使用幂表达式匹配标题，有加减常数项时保留原本的完整表达式匹配。只影响手册操作步骤的排序。
- 双标题回归测试先复现错误顺序，修正后通过。与旧版逐字段核对 3 组查询，16 项助手及手册定向测试通过。运行 codegraph sync . 和 git diff --check。下一步验证旧版 Node 的实验 SQLite 接口。

## 2026-12-21 — 记录 0409 — 兼容缺少逐行查询接口的内置 SQLite

- Node 22.12.0 启用 `--experimental-sqlite` 时可取得内置模块，但原先读取手册会报 `iterate is not a function`。改为检查逐行读取接口，缺失时使用与 Node 20 相同的只读内存副本。补充不完整内置模块的回归测试。
- Node 20.19.5、开启实验选项的 22.12.0、26.13.1 各通过 17 项手册及助手测试和 390 组离线差分，Node 26 的 30 组模拟 Ollama 混合检索与旧版一致。未请求真实模型。
- 四个工具包构建通过，330 项包测试和 54 项评测自检通过，34 项定向回放无差异。运行 bash -n、codegraph sync . 和 git diff --check。最终本机镜像需从干净提交打包验证。

## 2026-12-21 — 记录 0410 — 将产品机型限定在 HP 48、49、50 系列

- 用户明确移除 38、39 系列及 40G、40gs。为避免将 Emu48+ 的上游机型清单直接当作产品范围，在 AGENTS.md 和 PROJECT_CONVENTIONS.md 同步限定三个系列，保留所选机型的完整兼容要求。
- 核对两处条文、文档链接及 git diff --check。仅变更规约。下一项同步记录 0405 对应的实施计划与验收范围。

## 2026-12-21 — 记录 0411 — 按 6 款目标机型更新扩展计划和 ROM 验收样本

- 更新 PROJECT_PLAN.md、MODEL_EXPANSION_PLAN.md 与 EMU48_MIGRATION_AUDIT.md。以 50g 为基线，依次扩展 49g+、48gII（硬件修订 1）、49G、48GX、48SX。记录 0405 的 12 款清单仅作上游参考，项目验收覆盖 5 个 Model 和 `.e48`、`.e49` 两类文档。
- 在内存中读取 HPcalc 的 4 个 ZIP，验证目标镜像的 CRC、长度和 SHA-256。2.15 与本地镜像逐字节相同，2.10 的模拟器镜像同名同大小但内容不同。计划列出下载页、包内文件名与摘要前缀。
- 逐行核对 Plus SP67 与 SP68 的 6 款配置。检查四份文档的 49 个本地链接、13 个标题锚点、9 张表格、代码围栏及 git diff --check。未保存或提交 ROM，未运行模拟器。下一步用 2.15 验证 49g+ 与 50g 的配置选择和存档隔离。

## 2026-12-21 — 记录 0412 — 将新增机型限定为 48GX、48SX 和 49G

- 按用户决定调整记录 0411 的范围，移除 49g+ 和 48gII，保留 50g 作为运行和回归基线。同步 PROJECT_PLAN.md、MODEL_EXPANSION_PLAN.md 和 EMU48_MIGRATION_AUDIT.md 的机型表、ROM 样本、实施顺序及验收条件。
- 首款 48GX 先验证无外卡冷启动、64 行显示、按键运算及切回 50g 后的状态恢复。随后补齐外卡和对象，依次验证 48SX 的端口与 RTC、49G 的分页 ROM 与 Flash。Port 3 SD 卡仅在 50g 验收。
- 对照 Plus SP67 和 SP68 源码核对四款配置，复核本地四个 ZIP 的 CRC、解出镜像与本地文件的一致性及 SHA-256。检查四份文档的 49 个本地链接、13 个标题锚点、9 张表格、代码围栏和 git diff --check。
- 本次只改文档，未改动 ROM 或运行模拟器。下一步先增加四款机型的只读配置查询与 50g 回归，准备 48GX 键表、KML 和参考轨迹。

## 2026-12-21 — 记录 0413 — 阶段 8A 接通无外卡的 48GX

- 在 Emu48LegacyCore 的 Emu48LegacyCore.h、LegacyPlatformProbe.c、LegacyMemoryBus.c、
  LegacyTimerIO.c 和 LegacyRPL.c 增加机型配置与显式加载。Q 默认为 50g，G 可运行，
  S 和 X 仅可查询。48GX 使用普通 Saturn、512 KiB 只读 ROM、128 KiB P0/P1、
  123 周期采样、64 行显示及 G 型只读普通栈。支持 DA19、卡状态、CRC、SRQ 和复位。
- GX 的 v3 快照不含可写 ROM、外卡和 Flash 状态。恢复时先检查机型、镜像身份、
  端口、块和设备字段。探针与快照共用卡状态检查，拒绝非法高位及不存在的外卡。
  50g 保留旧 C 加载入口及 v2/v3 兼容。新增 LegacyGXModelTests、LegacyGXTimerTests、
  LegacyGXStackTests，覆盖复位、错机型、损坏快照、无副作用读取、计时、栈对象和写保护。
- 对照只读 Plus SP67 的 MOPS.C 临时差分，GX 190,552 次、Q 63,560 次 MMU 访问相符，
  每款另核对 8,192 个 ROM 地址及 36 次配置。与 RPL.C 对照 17 个合成对象。
  G 和 Q 快照均通过保存、复位、恢复、再次导出的逐字节比对。
  未覆盖完整 ROM 指令轨迹、外部 P2、实时逐行 LCD 扫描、Metakernel 和对象交换。

## 2026-12-21 — 记录 0414 — 阶段 8A 独立键表和确定性 ROM 验证

- 新增 Mac50gHost/HP48GXKey.swift、ModelDebugCommand.swift、HP48GXKeyTests 和
  ModelDebugCommandTests。修改 Mac50gDebugOptions.swift 与 Mac50g/main.swift。
  独立 CLI 按模拟周期执行逻辑键或 Out/In，固定 RTC，支持键后等待、超时及文本或 PBM
  导出，阻止用转储路径覆盖 ROM，不启动 AppKit、自动存档和控制服务。
- 对照 Real Calcs 3.0 的四份 48GX KML 及 x48 的 buttons_gx，49 个接点全部一致。
  验证同排、组合、独立 ON、按下和释放。用本机修订版 R 从空内存启动，LCD 直接读到
  `Try To Recover Memory?`。F6 选 NO，等待初始化后用 `2 ENTER 3 +` 得到 HOME 和
  栈顶 5。键间等待用于扫描，最后增加 500 ms 让 ROM 完成栈操作。右换挡后按 ON 关机，
  ON 唤醒和恢复快照均保留原帧及栈值。后续还需扩大长按、连按和复杂对象样本。

## 2026-12-21 — 记录 0415 — 阶段 8A 接入 48GX 原生窗口、皮肤和独立存档

- 更新 AppDelegate.swift、CalculatorViewController.swift、CalculatorWindowController.swift、
  CalculatorFaceView.swift、LCDView.swift、Emu48KMLSkinView.swift、Emu48KML.swift、
  EmulatorSession.swift、BeeperAudioOutput.swift 和中英文 Calculator.strings。新增
  HP48GXKeyboardPanel.swift。修改 script/build_and_run.sh，增加独立 48gx 开发包。
  机型在启动时选定。原生面板使用 9 排 49 键、双宽 ENTER、紫色和青色换挡键。
  KML 由自身的 Scancode 驱动，检查 Q/50 或 G/0。50g 皮肤需明确声明 Class 50。
- 裸 ROM 与 KML 共用长度检查、展开格式校验、补丁和打包入口。按机型控制节流、音频、
  显示尺寸和存储目录。保留原 50g 目录。GX 关闭 SD 菜单、50g 快捷键配置和控制服务，
  不改助手。更新 README、README_ZH、NOTICE、THIRD_PARTY_SOURCE_MATRIX、
  PROJECT_PLAN、MODEL_EXPANSION_PLAN 和 EMU48_MIGRATION_AUDIT。
- 新增 GXEmulatorSessionTests、HP48GXKeyboardPanelTests、HP48GXWindowTests，扩充
  Emu48KMLTests。隔离目录用本地 2.15 和 R 验证 50g → 48GX → 50g → 48GX 会话重建。
  读回 80/64/80/64 行和 369/123/369/123 周期，恢复帧逐像素一致，栈值分别为 7 和 5。
  修正离屏测试对 key window 和休眠周期的假设，按 AppKit 命中结果派发鼠标事件，键盘走
  NSWindow。原生窗口和 Real 48GX 中号全版皮肤与 Release CLI 的 131×64 输出逐像素相同。
- 实际运行 `./script/build_and_run.sh 48gx`，用面板 F6、ENTER、加号和实体键盘事件
  2、3 完成运算，窗口实见 HOME 第 1 层为 5。观察到窗口有后续输入，保留原会话。
  最后增加的 Finder 启动默认机型标记等待下次重新组装预览包验证。
- 带本机 ROM 和 KML 的完整 swift test 通过，XCTest 448 项、Swift Testing 102 项通过，
  另跳过 1 项独立评测服务器。Debug、Release 构建通过。保留原控制服务并发捕获和测试
  宏警告。运行 CodeGraph 同步、脚本语法、文档链接和 Git 差异检查。没有暂存、提交或
  打包用户 ROM、皮肤和快照。下一项为同窗口切换及失败回滚，尚未做实际蜂鸣器听测。

## 2026-12-21 — 记录 0416 — 统一 Mac50g 应用包并设计同窗口换机

- 取代记录 0415 的独立预览包方案。修改 script/build_and_run.sh 和 AppDelegate.swift，
  50g 与 48GX 都使用 `dist/Mac50g.app`、`Mac50g` 和 `com.sunyongqiang.Mac50g`。
  移除预览包默认机型标记，48gx 仅传启动参数。构建前检查运行中的进程，取消强制结束和
  强制新开实例，增加仅组装的 `--build`。确认两个进程均未运行后，将本地旧预览保留为
  `.build/preview/Mac50g-48GX.app.disabled`。未改用户存档。
- 更新 README、README_ZH、PROJECT_PLAN 和当时的同窗口切换设计。后续改为[按 ROM 打开](../MODEL_EXPANSION_PLAN.md#按-rom-打开)。
  参考 Plus SP67 的 EMU48.C 和 FILES.C，定义机型菜单、ROM 版本管理、先保存再交还内核、
  失败恢复和同窗口往返验收。用现有 AppKit 面板和两份测试 LCD 生成离屏设计预览。
  应用内仍在启动时选择机型，标题栏菜单、记忆上次机型和运行时回滚均待实现。
- 本机 ROM 和 KML 完整测试通过，XCTest 448 项、Swift Testing 102 项，跳过独立评测服务器
  1 项。实际执行 `./script/build_and_run.sh --build`，核对包名、唯一可执行文件、标识符、
  SDK、图标和本地化。包内隔离 CLI 运行 48GX 的 F6、2、ENTER、3、+，LCD 与之前的
  Release 转储逐像素一致。临时脚本替代进程查询和启动命令，核对 7 种参数和运行中分支。
  检查脚本语法、文档链接、CodeGraph 同步和 Git 差异。未暂存或提交。

## 2026-12-21 — 记录 0417 — 以 ROM 为入口，在原窗口打开并恢复计算器

- 取代记录 0416 的机型按钮提案。按用户要求收起皮肤 UI。文件菜单保留“打开 ROM…”和
  “最近打开”，沿用一个 Mac50g 应用和主窗口。KML 解析与 `--kml` 开发回归保留，不记入历史。
  参考标准 SP68 和 Plus SP67 的 EMU48.C、KML.C 和 FILES.C，区分上游 KML 选择逻辑与
  [本项目的原生 ROM 识别](../MODEL_EXPANSION_PLAN.md#按-rom-打开)。
- 新增 CalculatorROM.swift、CalculatorFile.swift、RecentCalculatorMenu.swift。更新 AppDelegate、
  CalculatorWindowController、CalculatorViewController、CalculatorWorkspace、LCDView、EmulatorSession、
  CalculatorControlService、中英文资源和启动脚本。按 ROM 内容校验机型、恢复点和资源，然后
  交接单实例 worker，失效旧控制请求，更新键盘、指示灯、LCD 和侧栏。原机保存失败时终止打开，
  恢复目标失败时保留损坏文件并还原原机。更换 ROM 会断开原先 50g 的 SD 目录。
- 本地 Calypso 2.10 与 49G 合集镜像相同。使用明确的 50g 配置，在临时目录与 GX 做往返计算
  通过。直接打开共用镜像时要求命中对应摘要的旧 50g 存档，否则提示歧义。当前原生识别已验证
  50g 2.15 和 GX R，其他修订版仍要补样本。更新 README、README_ZH、KEYBOARD_SHORTCUTS、
  PROJECT_PLAN、MODEL_EXPANSION_PLAN 和 EMU48_MIGRATION_AUDIT。
- 新增 CalculatorROMTests、ROMOpeningTests、ROMReplacementTests。扩充 GXEmulatorSessionTests、
  CalculatorWorkspaceTests、CalculatorFaceTests、CalculatorControlServiceTests 和 LanguageSwitchTests。
  同一 NSWindow 两次直接打开、两次使用最近菜单，读回原生键盘焦点和 LCD 的 80/64/80/64 行，
  对照计算结果 7/5/7/5 的帧逐像素一致。另测同名路径、清除历史、错误输入、旧会话延迟释放、
  写入失败、坏档回滚与迟到请求。使用内存替身隔离系统最近记录，未改用户最近列表。
- 带本地 ROM 和 KML 的完整 swift test 通过，XCTest 460 项，Swift Testing 106 项通过，
  跳过独立评测服务器 1 项。Release 与 `./script/build_and_run.sh --build` 通过。用
  `/usr/bin/open` 隔离启动成品，50g 的 131×80 LCD 读到 `Try To Recover Memory?`。
  包内 GX 隔离 CLI 的 131×64 加法结果与参考帧相同。检查启动参数、资源、文档链接、
  CodeGraph 和 Git 差异。保留已有 Swift 并发捕获与测试宏警告，未暂存或提交。

## 2026-12-21 — 记录 0418 — 恢复 48GX 的通用与音频设置

- 原先 AppDelegate 在 48GX 下禁用了整个“设置…”菜单，并在打开 GX 时关闭设置窗口。
  现在两款机型均可通过菜单或 `⌘,` 打开设置。48GX 沿用固定键位，只禁用“键盘”页，
  保留原有 SD 卡限制。设置窗口若正在显示“通用”或“音频”，打开 ROM 后保留当前页。
- PreferencesWindowController 在 50g 键盘页转入 GX 时取消待确认操作，返回“通用”。
  AppDelegate 在写入快捷键前再确认机型。切回 50g 后重新允许编辑。更新中英文
  Settings.strings 和 KEYBOARD_SHORTCUTS.md。
- KeyboardPreferencesTests 新增菜单校验、工具栏刷新、页面保留与录制取消测试。
  首轮发现 AppKit 刷新时会重新启用“键盘”按钮，改由 NSToolbarItemValidation 按机型校验。
  完整 `swift test` 通过，XCTest 460 项，Swift Testing 108 项，另跳过独立评测服务器 1 项。
  `./script/build_and_run.sh --build` 通过。隔离 AppKit 测试从 50g 键盘页打开本地 GX R，
  确认同一窗口回到“通用”，隐藏后通过主菜单派发 `⌘,` 可再次显示并进入“音频”。
- 本次只调整设置入口与键盘编辑权限。两款机型的退出保存流程尚未读取“退出时自动保存”
  选项，本次未更改存档策略。未暂存或提交。
