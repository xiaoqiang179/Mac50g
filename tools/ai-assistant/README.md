# Mac50g AI Assistant

Mac50g 的 AI 助手通过 AppKit 窗口或浏览器打开。网页界面基于 [ai-elements-vue](https://www.ai-elements-vue.com)
（Vue 3 + Vite + Tailwind CSS 4 + shadcn-vue）构建，提供 AI 计算器控制对话界面。

原生窗口和凭据、设置桥接位于 `native/`，对应的 Swift 测试位于 `native-tests/`。
`web/` 包含 Vue 源码、样式、构建配置和前端测试。
`skills/` 存放 HP 50g 章节 Markdown 和总索引；章节是摘要 SQLite 的构建输入，运行时不直接加载。

## 手册知识库

### 助手的原文检索

助手在第一次请求模型前用本轮原话查询两册手册。双语索引用于排名，发送给所选模型的材料包括
前五块的英文原文、块号、PDF 文件名、页码及去重后的独立插图。关闭 LCD 图片不影响手册插图。
预算为 48 KiB 文字（含出处与图注）、2 MiB 原始 PNG、最多 24 张图。超限跳过整块或整图。
不自动附上行内符号和原版区域。工具卡列出实际纳入的材料和降级原因。
详见[原文库和双语检索](../../docs/AI_AGENT_ARCHITECTURE.md#原文库和双语检索)。

- 应用随包安装查询代码和章节摘要库。原文 SQLite、媒体、向量模型和 Python 环境由本机提供。
  默认用户根目录为 `~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/`。
  [加载器](../packages/mac50g-agent/src/handbook.ts)优先读取 `MAC50G_ORIGINAL_DB`，
  其次是用户根目录下的 `handbooks-original/HP50g-original.sqlite`，
  再尝试开发目录 `knowledge-base/local/handbooks-original/HP50g-original.sqlite`。
  媒体默认使用库文件旁的 `media/`，可通过 `MAC50G_ORIGINAL_MEDIA` 覆盖。
- 原文入口需要内置 SQLite 和逐行读取能力。开发时还需要支持直接加载 TypeScript 的 Node.js，
  已验证 22.18、24.21、26.13。打包时预编译查询依赖。找不到库、库格式不兼容或运行时不支持时，
  助手记录原因并继续处理请求。没有命中时不混入其他版本。摘要库和逐页库可在[命令行单独检索](#从命令行检索应用手册库)。
- 向量检索使用 `~/Models/Qwen3-VL-Embedding-2B-8bit`。Python 默认查找用户根目录或
  `knowledge-base/local/` 下的 `.query-venv/bin/python`。可用 `MAC50G_EMBED_MODEL` 和
  `MAC50G_EMBED_PYTHON` 分别指定本机模型目录与解释器。离线加载，缺少 Python、MLX 或权重时
  在同一原文库内退回关键词。环境准备和查看方法见[本机检索页](#在本机查看双语手册的图文命中)。

### 随包摘要库与可选逐页库

`knowledge-base/hp50g.sqlite` 随源码和应用发布，通过 Git 管理。`skills/` 中编号的 27 个
Markdown 章节是原文来源。数据库保存小节、原文行号、章节 SHA-256、Ollama 模型摘要及
1024 维 Float32 小端序向量。源码归档和 DMG 使用同一份数据库。

手册更新后，启动本机 Ollama 并用 Node.js 22.13 或更新版本重建数据库，再把数据库与原文
改动一同提交。重建成功后会原子替换旧文件。`search.mjs` 默认检索摘要库。
项目内的逐页 PDF 库也可用时，两库各取前三条。可用 `MAC50G_PDF_KNOWLEDGE_DB` 指定逐页库路径。

这两份库的检索在 Node.js 进程中完成，无需 Python。优先使用内置 SQLite，旧版 Node 用随包的
`sql.js` 读取数据库的内存副本。只读索引按文件版本缓存，替换数据库后会重新载入。Ollama 可用且模型
摘要匹配时融合向量和关键词，两份库共享同一次查询向量。离线或模型不兼容时仍可按关键词查询。

```bash
ollama pull qwen3-embedding:0.6b
node tools/ai-assistant/knowledge-base/build.mjs
```

若需要手动导入模型，使用 [Qwen 官方 GGUF](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF)
的 Q8_0 权重，并以 `qwen3-embedding:0.6b` 导入本机 Ollama。现有资产使用的权重 SHA-256 为
`06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439`。

### 从原版 PDF 构建详细知识库

`knowledge-base/build-pdf.py` 使用 Python 3.11+ 和 Poppler，逐页提取原版 PDF 的文本层，
渲染页面并将有助于看清屏幕标签的小图一起发给 [DeepSeek Flash](https://api-docs.deepseek.com/guides/vision/)。
正文和视觉解读分开切片，均由本机 Ollama 的 `qwen3-embedding:0.6b` 生成向量。
SQLite 记录 PDF 的 SHA-256、文件页码、可提取的印刷页码、视觉模型和每页用量。

默认生成 `tools/ai-assistant/knowledge-base/local/manuals.sqlite`。该文件保存在项目目录内，
用途为本地检索和复核，源手册及其全文派生库按 `reference/README.md` 的资源约定由 Git 忽略。
可向同一文件追加不同 PDF。相同 SHA-256 代表同一份文档，重复执行会继续未完成的页。
模型摘要或分块版本不同的向量应放入新的数据库，避免混合坐标空间。

```bash
# 提取原文，可在没有 Ollama 和 API Key 的环境运行。
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-users-guide-en.pdf --phase extract

# 给整本手册的正文生成本地向量。
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-users-guide-en.pdf --phase text

# 追加高级用户参考手册的全部正文及命令索引。
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-advanced-users-reference-en.pdf --phase text

# 从 Mac50g 钥匙串取已保存的 DeepSeek 密钥，先核对代表性页面。
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-users-guide-en.pdf --phase vision --pages 30,70,450 --keychain

# 续跑整本手册的视觉步骤。
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-users-guide-en.pdf --phase vision --keychain
```

也可通过 `DEEPSEEK_API_KEY` 提供密钥。`--pages` 使用 PDF 中从 1 开始的物理页码，
支持 `30,70,450-455`。`--jobs` 控制视觉请求并发，默认为 3。`--db` 可指定 SQLite 路径。
视觉响应先保存到 SQLite，再生成视觉向量，向量阶段失败后可复用该页已保存的响应。

高级用户参考手册第 3 章的命令说明与附录 I 的菜单路径在提取阶段自动建立索引。
命令条目按标题合并跨页内容，保留输入、输出、系统标志、菜单路径和印刷页码。
明确查询命令名（如 `RANM`、`RANK`、`→LIST`）时优先召回完整条目。未生成向量的
正文仍可通过关键词检索。

原 Q8_0 权重重导入 Ollama 后若 manifest 摘要发生变化，仅已逐字节验证输出一致的两个
摘要视为兼容，其他模型摘要仍由数据库构建器严格校验。

### HP 50g 本地 2B 向量库

`knowledge-base/local/HP50g.sqlite` 保存 Qwen3-VL-Embedding-2B-8bit 对两册手册的编码结果。
`text_embeddings` 保存 2,141 个正文片段及其向量，`image_embeddings` 保存 1,574 个整页图像向量，
不含原图。两类向量均为 2048 维小端序 Float32，可通过 `documents` 和 `pages` 追溯手册及页码。
`metadata` 记录模型和编码参数。该库仅供本机检索评估，由 Git 忽略，不随应用发布。
助手对话使用[原文库](#助手的原文检索)，与此评估库分开。

### 复现 HP 50g 手册分块试验

在仓库根目录运行[分块评测](../evals/manual_blocks.py)。本次使用 Python 3.12 和 PyMuPDF 2.3，
读取上述两册英文 PDF 及本机 `manuals.sqlite`。脚本核对两册手册的 SHA-256，页码分区仅对这两个
版次有效。默认只在本机解析和回放已有结果。输出在 `knowledge-base/local/segmentation-v1/`，
包括 `summary.md`、`units.csv`、`review.csv` 和带原页位置的 JSON。不会改写向量库或切换助手。

```sh
python3 tools/evals/manual_blocks.py
python3 -m unittest discover -s tools/evals -p test_manual_blocks.py
```

仅在明确需要付费实测时加 `--live`，用环境变量 `DEEPSEEK_API_KEY` 或仓库根目录已忽略的
`deepseek-apikey.txt`。首轮向 DeepSeek Flash 发送有歧义的编号文字和图片占位符，模型返回行号和类型。
再用 `--live --review` 复核触发结构警告的小节。两轮按请求摘要复用缓存，`--limit N` 限定新增请求数。
共用同一输出目录时按[试验时的高峰价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
预留最多 2 元，后续重跑须先复核费率。已预留但服务端用量未知的请求不自动重发。
涉及断句、孤图或两种模式混合等风险的小节保留原文。通过结构检查也不能证明操作步骤语义完整。

### 在本机查看双语手册的图文命中

检索页与查询 CLI 省略 `--db` 时使用 `knowledge-base/local/handbooks-fresh/HP50g-fresh.sqlite`。
助手的原文入口独立选择库，不使用这个默认值。
数据库、原版 PDF、模型及 Python 环境均只留在本机。用支持原生 TypeScript 和内置 SQLite
的 Node.js 启动，已用 Node.js 26.13.1 验证。

已建好原文库时，在仓库根目录用以下命令查看。原文版分开保存中英文检索索引与英文原文。
原版图保留表格、按键和数学公式。PDF 文字层可复制，特殊字形和二维排版以原图为准。
命令行加 `--full` 可见完整文字和图片路径，JSON 中的 `original` 是原文，
`bodyZh`、`bodyEn` 是检索描述。每版编号仅在本库内有效。

```sh
kb=tools/ai-assistant/knowledge-base
db="$kb/local/handbooks-original/HP50g-original.sqlite"
node "$kb/query.mjs" "单位换算" --db "$db" --mode text --full
node "$kb/serve.mjs" --db "$db"
```

省略 `--db` 时沿用旧版双语摘要库。

```sh
node tools/ai-assistant/knowledge-base/serve.mjs
```

打开 [本机检索页](http://127.0.0.1:5077/)，输入查询内容、命令名或知识块编号。可用
`--port` 改端口。服务只监听本机回环地址，按 Ctrl+C 停止。点击配图可放大，左右方向键翻图，
Esc 关闭。原页链接读取 `reference/` 下的两册英文手册。

- 关键词使用命令、编号、双语标题、正文和图注。图片标签列出命中知识块的实际配图。
- 向量检索使用本机 Qwen3-VL-Embedding-2B-8bit。每种语言取段落相似度与
  「40% 段落 + 60% 标题」中的较高值，按知识块保留得分较高的语言。菜单路径只有段落向量。
- 混合检索保留精确命令和编号，其他条目累加两路的 `1 / (10 + 排名)`。模型不可用时提示并退回关键词。
  混合和向量模式下，图片标签按图片自身的向量独立排序。命令原文裁图只有知识块关联，
  仍可在正文下查看。向量结果是最相近的候选，排名本身不能证明命令适合当前任务。

仅使用关键词时无需 Python。向量检索需要支持 Metal 的本机环境及已下载到
`~/Models/Qwen3-VL-Embedding-2B-8bit` 的模型。可用 `MAC50G_EMBED_MODEL` 指定同一模型的其他目录，
用 `MAC50G_EMBED_PYTHON` 指定解释器。以下命令在仓库根目录执行。

```sh
kb=tools/ai-assistant/knowledge-base
uv venv --python 3.12 "$kb/local/.query-venv"
uv pip install --python "$kb/local/.query-venv/bin/python" mlx-embeddings==0.1.0 mlx-lm==0.32.2 mlx==0.33.0 numpy==2.5.5 mlx-vlm==0.8.6 transformers==5.27.1
node "$kb/query.mjs" "随机矩阵" --top 5 --json
node "$kb/query.mjs" "PR1" --mode text --full
node --test "$kb/query.test.mjs"
```

### 从命令行检索应用手册库

安装工具依赖后，在仓库根目录构建 Agent，再用 `search.mjs` 单独查询章节摘要和可选逐页库。
结果以 JSON 输出。`--db` 限定只查指定文件，`--operation` 提高操作步骤的排序权重。

```bash
pnpm --dir tools --filter @mac50g/agent... build
node tools/ai-assistant/knowledge-base/search.mjs --search='计算 5x5 随机矩阵的 rank' --operation
node tools/ai-assistant/knowledge-base/search.mjs --search='RPN' --db tools/ai-assistant/knowledge-base/hp50g.sqlite
```

## 功能

当前仅支持 HP 50g 计算器操作。App 和本地网页都使用[操作序列审阅](../../docs/AI_AGENT_ARCHITECTURE.md)。
同一会话有待答问题时，模型先判断新消息是否补充原题。普通计算由模型提交 `execute_sequence`。
输入框旁默认选中「逐次确认」。核对界面列出的操作、结果层、旧栈保护、随机生成和打印顺序，
点「仅执行本次」后才会发键。切换到「自动执行」后，当前对话的计算和补充操作通过预检就自动批准，
包括开机、随机生成和打印。运行中仍可停止，下一次发送前可切回「逐次确认」。刷新或新开页面会恢复默认模式。
`清空栈`、`清栈`、`清空堆栈`、`请清空栈`、`clear stack`、`clear the stack` 须独立输入，清栈另行确认。
`/recap` 直接显示本会话最近的按键记录。普通提问由模型判断是复盘、读取当前设备还是重新操作。

执行时需要精确模式、十进制的 RPN 主栈，命令行应为空。计算器关机时，符合条件的新提案
会列出一次 `ON`。获批后助手才会开机，并核对主栈和纸带。被动读屏不会唤醒计算器。
模型可能误解题意。需要事先核对是否开机或打印几份时，请选「逐次确认」。

更新后先完成或停止在途任务，再用 ⌘Q 退出并重开开发版 App。收起面板会复用原服务。
浏览器用户需要重启网页服务。重启不会恢复内存中的追问，也不会重放按键。
若以前设置了 `MAC50G_AGENT_EXECUTOR=legacy`，请先取消该环境变量。旧执行器已移除，
保留此设置会导致服务拒绝启动。原有 JSONL 仍可在 App 的「显示 → Agent 调试器」中查看。

模型列表只显示[已确认支持思考和工具调用的型号](../packages/mac50g-agent/src/providers/models.ts)。
每次请求都启用思考。升级后保留原有型号、服务地址、截图偏好和钥匙串凭据。若旧型号不兼容，
请刷新列表并选择受支持的型号。发送屏幕截图仍可单独设置，需要模型支持图片输入。
型号默认值和图文消息的验证范围见[思考和图像](../../docs/AI_AGENT_ARCHITECTURE.md#思考和图像)。

- 对话式输入计算意图，AI 通过按键驱动真实 HP 50g ROM 计算；
- 操作前检索手册原文与独立插图，按需读取当前计算器现场；
- 展开「计算器操作序列」查看逐步栈读回、最终屏幕和打印证据；
- 助手答复按 Markdown 渲染（标题、列表、代码块、表格等），禁用模型输出的原始 HTML；
- 本机核实操作和读回后显示「设备执行已核验」。模型对原题的判断单独列为已完成、部分完成或无法确定，
  展开「逐项核对」可查看要求、结论和[证据编号](../../docs/AI_AGENT_ARCHITECTURE.md#核对原题和答复)。
  调试器在运行概览和终局中显示这两类信息，旧记录缺少的模型判断保留为空。
- 供应商/模型/API Key/Base URL 可在界面内覆盖。
- 每轮对话的模型请求、工具调用、审阅决定和设备回执保存在本机 JSONL（默认在
  `~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/`，
  可用 `MAC50G_AGENT_LOG_DIR` 覆盖）。记录过滤凭据和私有推理正文，仍可能包含原话、图片和计算器数据。

## 构建

```bash
cd tools
pnpm install
pnpm build   # 一起更新网页、Agent、MCP 和共享模块
```

构建产物由 `mac50g-agent` 的网页服务（`node packages/mac50g-agent/dist/src/index.js
--web`）静态托管，`/api/run` 以 SSE 流式返回运行进度。

## 网页源码目录

```text
web/src/
  App.vue                  # 对话界面主组件
  components/
    ai-elements/           # ai-elements-vue 组件（conversation/message/prompt-input/tool/loader/suggestion）
    ui/                    # shadcn-vue 基础组件（button/collapsible/input-group/input/textarea）
    ToolCallCard.vue       # 工具调用卡片
  lib/utils.ts             # cn() 工具
  stream.ts                # SSE 客户端
  markdown.ts              # Markdown 渲染（markdown-it，关闭原始 HTML）
  tool-summary.ts          # 工具调用结果摘要
  types.ts                 # 前后端共享事件/状态类型
  components/MarkdownContent.vue  # 助手 Markdown 答复组件
```

> 组件源码由 `ai-elements-vue` 与 shadcn-vue 官方 registry 落盘生成，属于可定制的
> 项目内代码，后续可在不脱离本仓库的前提下微调。
