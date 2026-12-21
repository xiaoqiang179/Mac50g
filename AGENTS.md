# Mac50g Agent 工作规约

任何 agent 在理解、修改、测试或提交本仓库前，必须完整阅读：

1. `docs/PROJECT_CONVENTIONS.md`
2. `docs/PROJECT_PLAN.md`
3. `docs/DEVELOPMENT_LOG.md` 的最新记录

以下规则为强制要求：

- macOS 界面只能使用 AppKit，禁止引入 SwiftUI。
- 产品机型限于 HP 48、49、50 系列。对项目计划列出的机型，完整对齐 Emu48+ 的功能和设备行为。
- 仓库存在 `.codegraph/`；理解或定位代码时必须先使用 CodeGraph，再按需使用 `rg`
  或直接阅读。源码修改后运行 `codegraph sync .`。
- 涉及 Emu48 行为时先查参考源码，优先移植已有实现并做差分验证，不重复发明已有
  CPU、MMU、IO、Flash、键盘或状态逻辑。
- 计算器 AI 助手的自然语言意图理解、能力选择和参数提取由模型负责。
  禁止按具体问法或固定任务组合添加特判，包括在提示词中逐例指定答案或步骤。
  新问题应定位到共用流程或能力定义，原例留作回归。本机保留显式控制命令、
  参数来源与类型校验、授权、设备操作和结果核验。
- 所有项目文档使用中文；每次源码、测试、构建、资源或文档修改，都要在同一提交中
  更新 `docs/DEVELOPMENT_LOG.md`。
- 使用 Git 和规约式提交：`<类型>(<可选范围>): <简短中文说明>`。
- 每个提交只允许包含一个可独立说明、验证和回退的小功能，完成一个立即提交。
- 子 agent 默认只调查、实现或验证，不得执行 `git add`、`git commit`、`git amend`
  或改写历史；只有主 agent 可以提交，除非主任务明确授予某个子 agent 独立提交权。
- 提交前必须检查 `git status --short`、`git diff --check` 和
  `git diff --cached --name-status`，不得夹带其他 agent、ROM、皮肤包、状态文件、日志
  或构建产物。
- 调试按键与显示时优先走确定性路径：通过 C ABI、worker mailbox、测试 CLI 或专用
  调试命令注入键盘矩阵，并通过无副作用 LCD dump 导出真实帧缓冲；不得把纯视觉坐标
  点击或截图猜测作为首要调试手段。
- 功能逻辑、自动测试和 dump 证据完成后，用户已授权 agent 模拟真实 AppKit 点击与
  键盘事件做最终路由验证；需要 macOS 辅助功能等系统权限时仍须请求用户批准。
- 屏幕文字或交互结果必须由 LCD dump、可识别截图/OCR、文字采集或用户观察直接确认；
  不得根据日志、PC、像素数或 LCD hash 推断。
- 每个小功能结束时保持项目可构建、可测试、可启动。

如本文件与 `docs/PROJECT_CONVENTIONS.md` 不一致，先停止修改并同步两处规约；不得自行
选择较宽松的一方。
