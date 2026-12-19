# HP 50g 固定按键回放

本目录接入 Mac50g Agent v1.1 主集的 100 道题。回放用于验证已知按键路径的设备行为。
脚本不调用模型，不连接正在运行的 Mac50g，也不访问用户文档、自动保存或打印机纸卷。
评估 Agent 是否理解用户意图、遵守授权及正确回复时，另按[判题指南](../GUIDE.md)评审。

## 离线核对

已有 Node.js 20 以上、pnpm 和 tools 依赖时，在仓库根目录运行以下命令。无需 ROM。

```sh
pnpm --dir tools --filter @mac50g/shared build
node tools/evals/rom/check.mjs
```

脚本核对起点的栈和空纸带、各段记录、零键段不变及按键总数。另用共享包解码原始对象，
逐项检查 calc-01 至 calc-04 的原式、趋近条件、结果和原有栈层。对 matrix-02 的当次
10 × 10 矩阵用整数消元复算秩，对 multi-09 的 3 × 3 矩阵按第一行展开行列式并检查原件。
这六题的检查范围不覆盖主集其余题目的完整语义。

## 真实 ROM 回放

需要 Python 3.9 以上、Clang、当前源码的 SwiftPM 调试构建和本机合法取得的 HP 50g
2.15 packed ROM。默认从仓库的 `emu48/hp4950emurom/rom.49g` 读取，也可设置
`HP50G_ROM` 指向与基线相同的文件。脚本在启动前校验 SHA-256。缺少输入、依赖、
未知题号、读回不稳或数据不一致时均以非零状态退出。以下命令从仓库根目录运行。

```sh
swift build
python3 -B tools/evals/rom/replay.py --quick
python3 -B tools/evals/rom/replay.py --show calc-01 calc-02
python3 -B tools/evals/rom/replay.py
python3 -B tools/evals/rom/replay.py --trim basic-05 exact-07
```

在 `tools/` 中执行 Python 或 Node.js 命令时，去掉脚本路径开头的 `tools/`。
快测每类取第 01、02 题，共 20 题 57 个检查点。全量共 100 题 281 个检查点。
`--jobs` 控制并发题数，默认 3。每题都在新的进程中独立冷启动和初始化打印机。
编译探针使用临时目录，ROM 只通过标准输入传入，退出后不会生成机器状态。

探针通过 C ABI 按固定周期推进 CPU 和设备。冷启动经两次 F6 后设置 RPN、DEC，
再按[路径](../paths.jsonl)中的 `setupKeys` 建场。其中 `>` 表示按住，`<` 表示松开。
默认起点仅有整数 73，ALG 题在建场时切回代数模式，起点栈为空。每个用户轮按
`segments` 顺序操作，段间保留状态。起点和每段末均等待空闲并双读，空段也采样。
比较范围包括全部 LCD 像素、各栈层原始对象和纸带列。差异时打印实际帧，
`--show` 可查看全部双读后的帧。终端宽度建议至少 131 列。

`--trim` 会在所选题原路径通过后，逐次删除一个实际按键并从头重跑，耗时显著增加。
只比较每个用户轮结束时的帧，核对[逐键删除记录](deletions.jsonl)的总数、
终态相同和无法稳定取证的位置。位置按轮、段、键从 1 编号。即使终态相同，
仍需核查操作是否满足原始请求。例如 basic-05 中省略负号会被平方掩盖。

## 基准与 Python 接口

[设备记录](frames.jsonl)沿用 v1.1 的原始记录点。每题首帧为建场结果，后续每段一帧。
`lcdZ` 是逐行、高位在先打包的 131 × 80 LCD，按 zlib 无损压缩后用 Base64 编码。
`rpl` 从栈顶向下保存各层对象的十六进制半字节串。`paper` 为十六进制纸带列，
每行 166 列，每列低位在上。只保存固定评测用例的断言资料。

在仓库根目录使用 Python 也能复用探针。每次调用 `run` 或 `capture` 都重新冷启动，
返回起点及每段的双读结果。`lcd` 为解压后的 1310 字节位图，`rpl` 与 `paper` 同上。

```python
import tempfile
from tools.evals.rom import replay

paths = replay.entries(replay.HERE.parent / "paths.jsonl")
with tempfile.TemporaryDirectory() as tmp:
    probe = replay.build(tmp)
    frames = probe.capture(paths["basic-02"])
    other = probe.run(paths["basic-02"]["setupKeys"], [["two", "enter", "three", "add"]])
    print(replay.screen(other[-1]["lcd"]))
```
