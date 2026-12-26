# mac50g-agent

模型提交 HP 50g 操作序列，本机预检完整提案。手动或自动批准后，助手通过 `mac50g-mcp`
驱动模拟器中的 HP 50g ROM，逐步读回栈、屏幕和纸带。支持 DeepSeek、OpenAI 与 Claude。

## 构建与测试

```bash
cd tools
pnpm install
pnpm build      # 同时构建 shared / mac50g-mcp / mac50g-agent / mac50g-web 前端
pnpm test
```

[AI Assistant](../../ai-assistant/README.md) 是基于 [ai-elements-vue](https://www.ai-elements-vue.com) 的 Vue 3 +
Vite + Tailwind 对话前端，`pnpm build` 会把它构建到
`ai-assistant/web/dist/`，供 agent 的网页服务静态托管。

## 启动助手

Mac50g 内置助手会自动启动本地网页服务。单独使用浏览器调试时，在仓库根目录运行以下命令。

```bash
cd tools
pnpm build
node packages/mac50g-agent/dist/src/index.js --web
```

在浏览器中打开终端输出的 `MAC50G_AGENT_URL` 地址，默认是 `http://127.0.0.1:8080`。
当前仅开放计算器操作，读写计算器需要 Mac50g 宿主提供控制服务。
服务只使用序列执行器。若以前设置了 `MAC50G_AGENT_EXECUTOR=legacy`，启动前需取消该变量。
旧版按键工具的 `--settle-ms` 参数已移除。序列执行时会等待设备空闲并核对连续读回。

1. 在设置中选择供应商、填写 API Key，按需指定 Base URL。刷新后选择支持思考和工具调用的模型。
   每次请求都启用思考。发送 LCD 截图需要模型支持图片输入。
2. 输入任务。模型可追问缺少的参数、通过 `read_calculator` 读取现场，或用 `execute_sequence`
   提交计算步骤。默认「逐次确认」，核对操作、结果层、打印对象和份数后点击「仅执行本次」。
   在输入框旁选择「自动执行」可免去本对话的逐次确认，包括必要的开机、随机生成、打印和补充操作。
   刷新或新开页面后恢复默认。两种模式都可停止，清栈始终单独确认。
3. 展开「计算器操作序列」查看每步完整栈、最终屏幕及本次新增纸带。模型使用 `finish_task`
   对照原题及补充逐项核对，引用实际读回并写出答复。本机核对设备效果、结果值和引用，
   单独报告模型判断的完成度。模型对读数的解释仍需结合证据判断。确实漏做操作时，
   模型可以提出一次补充，新增操作按发送时的模式独立审批。只缺解释时直接使用已有回执。
4. 同一会话可使用 `/recap` 查看上次操作，使用 `/resume` 请求续做。恢复依赖服务端保留的检查点和
   已批准的步骤。旧对话文本或日志不能授予新的操作权限。

前端构建产物路径可用 `MAC50G_WEB_DIST` 覆盖（默认相对解析到
`ai-assistant/web/dist`）。

启动程序仅接受网页服务参数，使用 `--help` 查看选项。请在对话框中配置模型和提交请求。
单次任务默认最多 64 轮模型调用、180 秒。可用 `--max-iterations N` 降低轮数上限，
用 `--timeout-ms N` 设置整次任务的超时毫秒数。

## 对话记录

网页服务为每轮助手请求创建一个 JSONL 文件，默认目录为
`~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/`，
可用环境变量 `MAC50G_AGENT_LOG_DIR` 覆盖。文件名按 UTC 时间排序，每条记录带 `at` 与
`type`。从 `run_start` 定位本轮，结合 `model_response`、`sequence_stage` 和
`confirmation_result` 核对提案与审批，其中 `reason` 的 `user` 和 `automatic` 分别表示手动选择和自动批准。
实际设备操作查 `mcp_call`、`device_step` 和 `tool_result`，
最终任务状态查 `run_end` 中的 `result.status`。

在 App 中用「显示 → Agent 调试器」查看当前和历史记录。调试器只读，不会重放按键。
记录过滤凭据、锁令牌和私有推理正文，仍可能包含用户输入和设备数据，分享时可使用脱敏导出。
以下命令列出默认目录中最新的文件名。

```bash
ls -t ~/Library/Application\ Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/ | head -1
```

## HP 50g 手册检索

普通计算调用模型前，本机自动查询[手册原文库](../../ai-assistant/README.md#助手的原文检索)。
`search_hp50g_manual` 是检索记录的名称。查询优先使用本地向量，向量不可用时在同一库内改用关键词。
原文库缺失时记录原因，继续处理计算请求。章节摘要和可选逐页 PDF 库可用
[独立命令行工具](../../ai-assistant/README.md#从命令行检索应用手册库)查询。
