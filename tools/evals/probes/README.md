# Agent 离线回放

从仓库根目录运行，使用 Node.js 20 以上和工作区依赖。命令构建助手后调用测试，不连接模型服务或个人计算器。

```sh
pnpm --dir tools eval:probes
pnpm --dir tools eval:probes --strict
```

两个命令都输出 Node 测试报告，任一断言失败即返回非零。保留 `--strict` 便于沿用原命令。
已经构建时可直接运行 `node --test tools/evals/probes/*.test.mjs`。

## 现行检查

- [声明核验](claims.test.mjs)逐层检查 `finish_task` 的原值、层序、层数和打印份数。缺少读回值时不能核验成功。
- [序列回放](sequence.test.mjs)经 `runAssistant` 交给脚本模型和内存设备，核对部分执行、续做、取消、
  现场变化、断线、同值重录、未知打印、截断和错误申报。每次回放必须有独立的本机会话与任务许可。
- [模拟回放器](replay.mjs)只保留实际提交与接收的按键、工具调用、故障和核验状态。
  如果回执丢失，接收量留空，后续现场不能改写当时的回执。
- [隔离清栈](../clear.smoke.mjs)与[跨轮序列](../plan.smoke.mjs)另用本机 ROM 验证，
  运行方法见[评测说明](../README.md#跨轮恢复与故障复测)。

## 历史材料

[原声明和任务题卡](historical-cases.jsonl)保留 C01–C12 的答复与观测、T01–T08 的题目、初栈、
建议按键及结果。`expected` 是原口径下是否应当通过，初栈按底至顶存放。
[原故障题卡](../faults.jsonl)保留 fault-01 到 fault-14。历史基线见[实验记录](../BASELINES.md)。
现行检查验证这些题卡的编号完整性。历史 34 题的分数仅适用于当时的执行器，
不能与当前脚本的断言数量、真实模型成功率或隔离 ROM 成绩互换。
