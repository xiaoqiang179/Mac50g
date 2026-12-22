# Mac50g 开发日志归档

按编号追溯历史证据。当前工作见[项目计划](../PROJECT_PLAN.md)，新记录追加到[开发日志](../DEVELOPMENT_LOG.md)。

| 记录编号 | 日期（2026 年） | 主要内容 |
| --- | --- | --- |
| [0001–0129](DEVELOPMENT_LOG_0001-0129.md) | 7 月 18 日至 30 日 | 从早期 CPU 实验转到 Emu48 整核移植，接通显示、键盘、存储和打印管线 |
| [0130–0212](DEVELOPMENT_LOG_0130-0212.md) | 8 月 15 日至 11 月 8 日 | 50g 串口打印、v3 快照、RTC、快捷键、读屏、MCP 和 RPL 栈接口 |
| [0213–0418](DEVELOPMENT_LOG_0213-0418.md) | 12 月 10 日至 21 日 | 助手授权与评测、手册检索、工作区、本地化、机型收敛和 48GX 接入 |
| [0419–0431](DEVELOPMENT_LOG_0419-0431.md) | 12 月 21 日至 22 日 | 助手架构决策、计算器存档、知识库分块评审与文档分卷 |

记录 0298–0305 涵盖 Vercel AI SDK、Zod 与工具拆分，从 0306 起可追溯授权、验证、规划、导师及实测。
原日志有两条 0172，一条记录 SYSTEM 字库提取，一条记录确定性字形匹配。两条均保留原编号和顺序。
跨卷追溯时按编号查找，归档前的路径和命令以各次提交为准。

本目录保留旧版[默认界面](images/default_skin.jpg)、[三栏工作区](images/mac50g-ai-assistant.jpg)
和 [Calypso 皮肤](images/calypso2k-de-50g-skin.jpg)截图。

## 追溯旧稿

助手实测与知识库试验见[评测基线](../../tools/evals/BASELINES.md)。
早期日志中引用的旧计划、演示和原始实验记录可从 Git 提交 `b126f32` 查阅。
在仓库根目录列出当时的文件，再按文件名查看原文。

```sh
git ls-tree --name-only b126f32:docs/archive/
git show b126f32:docs/archive/AI_AGENT_ROADMAP.md
```
