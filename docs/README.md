# Mac50g 文档目录

日常开发先读[项目规约](PROJECT_CONVENTIONS.md)、[项目计划](PROJECT_PLAN.md)和
[开发日志](DEVELOPMENT_LOG.md)末尾的最新记录。查进度可直接定位到[当前工作](PROJECT_PLAN.md#当前工作)。
其余文档按任务选读。

## 计算器助手

迭代只维护一份[计算器 Agent 架构](AI_AGENT_ARCHITECTURE.md)，其中包含当前评审位置、运行步骤、迁移批次和验收条件。

## 模拟器与应用

| 要查的内容 | 文档 |
| --- | --- |
| 阶段 0–8 的详细计划和验收门槛 | [模拟器分册](EMULATOR_PLAN.md) |
| 启动、操作、工作区、语言切换和调试命令 | [中文使用说明](../README_ZH.md) |
| 设备行为、功能差距和验收范围 | [Emu48 迁移盘点](EMU48_MIGRATION_AUDIT.md) · [HP 82240B 打印机](EMU48_MIGRATION_AUDIT.md#内置-hp-82240b) |
| 机型支持与移植顺序 | [多机型扩展计划](MODEL_EXPANSION_PLAN.md) |
| 用户存档、快照与 Flash 还原 | [计算器存档格式](CALCULATOR_DOCUMENT_FORMAT.md) |
| 键盘设置、冲突与输入回放 | [快捷键使用说明](KEYBOARD_SHORTCUTS.md) |
| 比对内核执行结果 | [差分轨迹格式](CORE_DIFFERENTIAL_TRACE.md) |

## 技术参考与发布

- **HP 50g 硬件与固件**　[键帽功能](HP50G_KEY_FUNCTIONS.md) · [ROM 布局](HP50G_ROM_REVERSE_ENGINEERING.md) · [RPL 命令表](HP50G_RPL_COMMAND_TABLE.md) · [SD 指令](HP50G_SD_BUSCC_REVERSE_ENGINEERING.md) · [点阵字库](HP50G_SYSTEM_FONT_EXTRACTION.md)
- **来源与分发**　[Saturn 参考资料](../reference/README.md) · [键盘矩阵来源](HP50G_KEY_MATRIX_PROVENANCE.md) · [第三方来源矩阵](THIRD_PARTY_SOURCE_MATRIX.md) · [发布说明](RELEASING.md)

技术参考中的结论受机型、ROM 版本和采集条件限制。判断功能是否接入及验收是否通过，请查项目计划和迁移盘点。

## 历史追溯

只在需要查证旧决策、原始测试或某个记录编号时打开[归档目录](archive/README.md)。
归档中的计划、工具列表和待办不作为当前开发依据。
