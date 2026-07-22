# 核心差分跟踪格式

最后更新：2026-07-23

`CoreDifferentialTests` 使用版本化 JSON 记录 `Emu48LegacyCore` 与冻结历史对照
`HPEmuCore` 的逐指令共同可观察状态。它的目的，是让差分失败能定位到第一条指令和第
一个状态字段，并保留可复制到文件再分析的完整轨迹；它不允许为追平差分而向
`HPEmuCore` 增加新 CPU、MMU、IO、Flash 或设备实现。

## 1. 顶层结构

格式由 `Tests/CoreDifferentialTests/CoreDifferentialTrace.swift` 定义，当前
`schemaVersion` 为 `1`：

```json
{
  "scenario": "synthetic-rom-control-flow-v1",
  "schemaVersion": 1,
  "steps": []
}
```

编码使用 `JSONEncoder.sortedKeys`、不转义斜杠，并固定以一个换行结束。同一输入和
状态应生成逐字节相同的 UTF-8 JSON；字段变更必须提升 schema 版本或保持向后兼容，
不能静默复用旧字段表示新语义。解码器拒绝非当前版本，避免把未知 schema 当作 v1。

## 2. 每步字段

每个 `steps[]` 元素包含：

- `index`：从 0 开始的执行序号。
- `instructionWindow`：执行前从 PC 读取的 21 个 nibble；两边窗口在建立记录前已
  比较一致。
- `frozenComparatorInstructionNibbleCount`：冻结对照公开的指令长度。LegacyCore 尚未
  暴露通用长度字段，因此该字段只作诊断，不参与双方状态相等判断。
- `legacy` 与 `frozenComparator`：双方执行后的共同观察结构。

共同观察结构包含执行 PC、opcode 前缀、下一 PC、单步/累计周期、D0/D1、P、carry、
十进制模式、返回栈指针和完整 8 槽返回栈、A/B/C/D/R0–R4 全部 nibble、硬件状态、
shutdown，以及当前共同可比的 IO/P0 配置。

## 3. 首个分歧

`firstMismatch` 按 `Step.index` 升序扫描，并按固定字段顺序列出第一条不一致记录的
全部差异字段；即使外部 JSON 中的数组顺序变化，也不会改变“第一步”的定义。例如：

```text
first mismatch step 3: cycles
```

测试失败消息随后附带完整 canonical JSON，可以从 XCTest 输出直接保存为 `.json`。
轨迹相同、但双方都错的情况仍由独立硬编码预期、上游参考轨迹和真实 ROM 回归约束，
不得用“双方一致”代替正确性证明。

## 4. 扩展规则

1. 新字段优先来自 `Emu48LegacyCore` 观察 ABI、上游参考轨迹或测试层转换，不扩展冻结
   对照的功能实现。
2. RAM/MMU、IO、Timer、Flash、键盘、LCD 或外设状态只有在双方有同语义观察值时才
   放入共同结构；单边诊断字段必须明确命名且不参与相等判断。
3. 每个新场景使用稳定 `scenario` 名称，输入 ROM/事件序列固定，并继续保留独立预期。
4. 若格式用于文件工件，必须保留结尾换行、UTF-8、sorted keys 和 schema 版本。
