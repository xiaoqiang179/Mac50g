# Mac50g 项目计划

Mac50g 是原生 AppKit 计算器模拟器，范围限于 HP 50g、48GX、48SX 和 49G，按机型对齐 Emu48+。
计算器助手是阶段 5 的独立探索，与模拟器兼容性分开验收。

## 当前工作

**计算器助手迭代**只需从[计算器 Agent 架构](AI_AGENT_ARCHITECTURE.md#从这里继续)接续。
该文档统一维护设计、评审位置和迁移验收。只开放 Calculator，以 HP 50g 为验证基线。
其他机型的知识、能力、执行和读回须单独验证。

**模拟器开发**按[模拟器分册](emulator/EMULATOR_PLAN.md#9-当前工作)推进。阶段 0、1 已完成，
50g 与无外卡 48GX 已能在同一窗口切换存档，48SX 与 49G 目前只提供配置查询。
运行核心为 `Emu48LegacyCore`，`HPEmuCore` 仅作冻结的测试对照。

阶段 0–8 的[交付与验收门槛](emulator/EMULATOR_PLAN.md#5-阶段和验收门槛)是本计划的组成部分，
涉及相应阶段时按需查阅。进度以[开发日志](DEVELOPMENT_LOG.md)中的实际验证为准。
