# Mac50g AI Assistant

Mac50g 的 AI 助手通过 AppKit 窗口或浏览器打开。网页界面基于 [ai-elements-vue](https://www.ai-elements-vue.com)
（Vue 3 + Vite + Tailwind CSS 4 + shadcn-vue）构建，提供 AI 计算器控制对话界面。

原生窗口和凭据、设置桥接位于 `native/`，对应的 Swift 测试位于 `native-tests/`。
`web/` 包含 Vue 源码、样式、构建配置和前端测试。
`skills/` 存放助手按需加载的 HP 50g 章节和索引，原有 DSH 入口通过相对符号链接访问同一份文件。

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
