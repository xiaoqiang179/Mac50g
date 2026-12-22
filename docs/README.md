# Mac50g 文档

先读[项目规约](PROJECT_CONVENTIONS.md)、[项目计划](PROJECT_PLAN.md)和[最新开发记录](DEVELOPMENT_LOG.md)。
计算器助手从[唯一的现行架构](AI_AGENT_ARCHITECTURE.md#从这里继续)接续。复测时查[评测入口](../tools/evals/README.md#手册检索回归)。

## 按任务查阅

| 任务 | 资料 |
| --- | --- |
| 助手按键、公式与读屏 | [键帽](reference/HP50G_KEY_FUNCTIONS.md) · [RPL 对象与命令](reference/HP50G_RPL_COMMAND_TABLE.md) · [点阵字库](reference/HP50G_SYSTEM_FONT_EXTRACTION.md) |
| 操作和设置 | [使用说明](../README_ZH.md) · [键盘快捷键](emulator/KEYBOARD_SHORTCUTS.md) |
| 模拟器实施 | [阶段验收](emulator/EMULATOR_PLAN.md) · [迁移盘点](emulator/EMU48_MIGRATION_AUDIT.md) · [机型差异](emulator/MODEL_EXPANSION_PLAN.md) |
| 存档与测试 | [存档格式](emulator/CALCULATOR_DOCUMENT_FORMAT.md) · [调试命令行](emulator/DEBUG_CLI.md) · [差分轨迹](emulator/CORE_DIFFERENTIAL_TRACE.md) |
| 设备与固件 | [ROM](emulator/HP50G_ROM_REVERSE_ENGINEERING.md) · [SD](emulator/HP50G_SD_BUSCC_REVERSE_ENGINEERING.md) · [打印机](emulator/EMU48_MIGRATION_AUDIT.md#内置-hp-82240b) · [Saturn](../reference/README.md) |
| 发布 | [打包](release/RELEASING.md) · [署名](../NOTICE.md) · [来源矩阵](release/THIRD_PARTY_SOURCE_MATRIX.md) |

`rg` 默认跳过专题和[历史归档](archive/README.md)。查专项资料时指定目录，例如 `rg RPL docs/reference`。
