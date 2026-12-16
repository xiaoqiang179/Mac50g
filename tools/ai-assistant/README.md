# Mac50g AI Assistant

Mac50g 的 AI 助手通过 AppKit 窗口或浏览器打开。网页界面基于 [ai-elements-vue](https://www.ai-elements-vue.com)
（Vue 3 + Vite + Tailwind CSS 4 + shadcn-vue）构建，提供 AI 计算器控制对话界面。

原生窗口和凭据、设置桥接位于 `native/`，对应的 Swift 测试位于 `native-tests/`。
`web/` 包含 Vue 源码、样式、构建配置和前端测试。
`skills/` 存放 HP 50g 章节和总索引，助手默认从此目录按需加载。

## 手册知识库

`knowledge-base/hp50g.sqlite` 随源码和应用发布，通过 Git 管理。`skills/` 中编号的 27 个
Markdown 章节是原文来源。数据库保存小节、原文行号、章节 SHA-256、Ollama 模型摘要及
1024 维 Float32 小端序向量。源码归档和 DMG 使用同一份数据库。

手册更新后，启动本机 Ollama 并用 Node.js 22.13 或更新版本重建数据库，再把数据库与原文
改动一同提交。重建成功后会原子替换旧文件，现有对话仍按需读取 Markdown 章节。

```bash
ollama pull qwen3-embedding:0.6b
node tools/ai-assistant/knowledge-base/build.mjs
```

若需要手动导入模型，使用 [Qwen 官方 GGUF](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF)
的 Q8_0 权重，并以 `qwen3-embedding:0.6b` 导入本机 Ollama。现有资产使用的权重 SHA-256 为
`06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439`。

## 功能

- 对话式输入计算意图，AI 通过按键驱动真实 HP 50g ROM 计算；
- 以可展开的「工具卡片」逐步展示 `press_keys` / `read_display_text` /
  `read_stack` 等工具调用与结果；
- 最终答案附带屏幕文字与栈层解码，并显示 `已由计算器验证` 标记；
- 供应商/模型/API Key/Base URL 可在界面内覆盖。

## 构建

```bash
cd tools
pnpm install
pnpm --filter @mac50g/web build   # 输出到 ai-assistant/web/dist/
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
  tool-summary.ts          # 工具调用结果摘要
  types.ts                 # 前后端共享事件/状态类型
```

> 组件源码由 `ai-elements-vue` 与 shadcn-vue 官方 registry 落盘生成，属于可定制的
> 项目内代码，后续可在不脱离本仓库的前提下微调。
