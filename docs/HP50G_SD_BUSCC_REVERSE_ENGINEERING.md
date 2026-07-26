# HP50g SD BUSCC 黑盒指令逆向

## 1. 结论

ROM 2.15 中存在一张完整的 256 项 BUSCC handler 指针表。SD 相关 selector
`0x60`～`0x66` 不是原始扇区读写接口，而是 Saturnator 调用 ARM 固件文件系统、
卡初始化和格式化服务的高层 ABI：

| selector | ARM handler | 已确认行为 |
|---|---:|---|
| `0x60` | `0x000309B8` | `ACCESSSD`；按 P 选择读取对象、取文件长度、取剩余空间、写对象、删除 |
| `0x61` | `0x00030E08` | `PORTTAG?`；解析 D1 指向的端口标签 |
| `0x62` | `0x00030EE4` | 把 D1 指向的 RPL 名称/路径对象解析到固定 SD 路径缓冲区并探测对象 |
| `0x63` | `0x000316B8` | 枚举目录和文件，并把条目序列化回 Saturn 内存 |
| `0x64` | `0x0003182C` | 初始化/探测 SD；仅卡可用时置 carry |
| `0x65` | `0x0003185C` | 查询写保护；底层初始化返回 `-4` 时置 carry |
| `0x66` | `0x0003188C` | 格式化 SD；C 返回状态码，非零状态同时置 carry |

作为对照，`0x57` 指向 `0x0002EF58`，其函数体只有返回，不是容量查询。容量/
剩余空间查询位于 `ACCESSSD` 的 `P=8`。

这些结论来自 ARM handler 本身、两级服务分发表和实际文件系统调用链，不依赖在
Saturn ROM 字节流中搜索偶然出现的 `80Bxx` 序列。

## 2. 样本与装载方式

本次样本：

| 文件 | 大小 | SHA-256 |
|---|---:|---|
| `emu48/hp4950v215/4950_215.bin` | `0x13C000` | `b08235fbf7d6ab3c5ad64b82d3ffe7004f942fafe90d0449ab3b0e5c3b0bc8a0` |
| `emu48/hp4950v215/2MB FIX/2MB_215f.bin` | `0x1FC000` | `3b363ccfeb78e72ad5c71cfbbca26a97c699eecb466d133eb4505acb3df0a5f6` |
| `emu48/x49gp-master/boot-50g.bin` | `0x4000` | `dfa544617039e1bff0f62b9f51a943e57ff756d12bb81478de7aec41a5b73a28` |

`4950_215.bin` 应按以下配置导入 Ghidra：

```text
Language     ARM:LE:32:v4t
Base address 0x00004000
```

文件头 `KINPOUPDATEIMAGE` 占 24 字节，因此首段 ARM 代码位于 `0x00004018`。
Bootloader 单独从 `0x00000000` 装载；其 SVC 向量通过 SRAM `0x08000008` 间接跳到
主固件安装的 handler。

## 3. 可复现命令

当前机器的 Ghidra 位于
`/Users/sunyongqiang/Downloads/ghidra_12.1.2_PUBLIC`。JDK 21 和临时工程可按下例
配置：

```bash
TASK_GHIDRA_DIR=/Users/sunyongqiang/Downloads/ghidra_12.1.2_PUBLIC
TASK_JDK_HOME=/Users/sunyongqiang/Library/Java/JavaVirtualMachines/temurin-21.0.9/Contents/Home
TASK_GHIDRA_USER_DIR=/private/tmp/mac50g-ghidra-user
TASK_GHIDRA_PROJECT_DIR=/private/tmp/mac50g-ghidra-proj

mkdir -p "$TASK_GHIDRA_PROJECT_DIR"
env JAVA_HOME="$TASK_JDK_HOME" \
  JAVA_TOOL_OPTIONS="-Duser.home=$TASK_GHIDRA_USER_DIR" \
  "$TASK_GHIDRA_DIR/support/analyzeHeadless" \
  "$TASK_GHIDRA_PROJECT_DIR" hp50g_215 \
  -import emu48/hp4950v215/4950_215.bin \
  -loader BinaryLoader \
  -loader-baseAddr 0x00004000 \
  -processor ARM:LE:32:v4t \
  -cspec default \
  -overwrite
```

导出 SD selector 表及 handler 伪 C：

```bash
env JAVA_HOME="$TASK_JDK_HOME" \
  JAVA_TOOL_OPTIONS="-Duser.home=$TASK_GHIDRA_USER_DIR" \
  "$TASK_GHIDRA_DIR/support/analyzeHeadless" \
  "$TASK_GHIDRA_PROJECT_DIR" hp50g_215 \
  -process 4950_215.bin \
  -scriptPath script/ghidra \
  -postScript HP50gSDSelectorReport.java \
  -noanalysis -readOnly
```

查询任意函数、调用者、被调函数和关键 MMIO 常量：

```bash
env JAVA_HOME="$TASK_JDK_HOME" \
  JAVA_TOOL_OPTIONS="-Duser.home=$TASK_GHIDRA_USER_DIR" \
  "$TASK_GHIDRA_DIR/support/analyzeHeadless" \
  "$TASK_GHIDRA_PROJECT_DIR" hp50g_215 \
  -process 4950_215.bin \
  -scriptPath script/ghidra \
  -postScript HP50gFunctionReport.java \
  0x309b8,0x30e08,0x30ee4,0x316b8,0x3182c,0x3185c,0x3188c \
  2 compact \
  -noanalysis -readOnly
```

## 4. BUSCC 分发表

ARM 地址 `0x00041440` 是 256 个小端 32 位函数指针组成的 selector 表：

```text
handler = *(uint32_t *)(0x00041440 + selector * 4)
```

表中其他已知 selector 与公开的 Saturn+ 名称相符，例如 `0x00 -> 0x2EF5C`、
`0x50 -> 0x2FE48`、`0x7F -> 0x3025C`。这为 `0x60`～`0x66` 的映射提供了独立
交叉验证，而不是只按函数相邻关系猜测。

## 5. Saturn 状态布局

x49gp 的 `saturn_cpu_t` 在 ARM32 ABI 下按 4 字节对齐。handler 使用的偏移如下：

| 字段 | 相对状态指针偏移 |
|---|---:|
| A | `0x90C` |
| B | `0x914` |
| C | `0x91C` |
| D | `0x924` |
| R0 | `0x92C` |
| R1 | `0x934` |
| R2 | `0x93C` |
| R3 | `0x944` |
| R4 | `0x94C` |
| D0 | `0x954` |
| D1 | `0x958` |
| P | `0x95C` |
| P4 | `0x960` |
| P4_32 | `0x964` |
| ST | `0x968` |
| HST | `0x96C` |
| carry | `0x970` |

ROM 2.15 的状态基址为 SRAM `0x08003340`；例如 A 位于 `0x08003C4C`，carry 位于
`0x08003CB0`。

## 6. `0x60 ACCESSSD`

handler 进入时先把 carry 设为 1，按 P 分派，结束前统一调用 `0x2466C` 把 P
复位为 0。固定 Saturn 路径缓冲区为 `0x80100`。

| P | 输入 | 输出与副作用 |
|---:|---|---|
| 3 | `0x80100` 中的路径 | 打开文件，分配 `file_bytes * 2 + 10` nibble 的临时对象；写入 `0x2A2C` String prologue 和长度；每次读 512 字节；`R0.A` 返回对象地址；成功 carry=0 |
| 5 | `0x80100` 中的路径 | stat 文件；成功把字节长度写入 A 的低 32 位；本分支不清进入时设置的 carry |
| 8 | 无 | 返回 `cluster_size * free_cluster_count` 到 A 的低 32 位；初始化失败返回 `-200`；本分支不清 carry |
| 9 | `R0.A` 名称对象、`R1.A` 数据地址、`B.A` nibble 长度 | 构造目标路径，先写 8 字节 `HPHP49-X`，再按 512 字节写对象；B 返回状态 |
| 12 | `0x80100` 中的路径 | 删除文件；B 返回 0 或文件系统错误 |

`P=9` 已确认的 B 返回值包括：

- `0`：成功；
- `3`：用户中断；
- `7`：可用空间不足；
- `-9`：路径解析的特定失败；
- `-1`：其他路径解析失败；
- 其他负值：底层文件系统错误。

`P=0/1/2/4/6/7/10/11/13/14/15` 在 ROM 2.15 handler 中没有操作，只保留
carry=1 并复位 P。

因此 `ACCESSSD` 不能实现成“P 选择原始扇区读写”。尤其 P=3 和 P=9 明确生成/
消费 HP 对象文件，并处理 `HPHP49-X` 文件头。

## 7. `0x61 PORTTAG?`

输入是 D1 指向的长度前缀标签。handler 读取长度和首字符，并使用下表映射：

| 首字符 | A.A | 含义 |
|---|---:|---|
| `H` | 0 | HOME |
| `0` 或 `R` | 1 | RAM / Port 0 |
| `1` 或 `E` | 2 | ERAM / Port 1 |
| `2` 或 `F` | 3 | FLASH / Port 2 |
| `3` 或 `S` | 4 | SD / Port 3 |

识别成功时：

```text
A.A   = 上表值
D1   += (length + 1) * 2 nibbles
carry = 0
```

未知标签只设置 carry=1，不修改 A 和 D1。该操作不读取 SD 扇区。

## 8. `0x62` 与 `0x63`

`0x62` 把 D1 指向的 RPL 路径表达式传给 `0x306A0`，目标缓冲区固定为
`0x80100`。helper 可识别至少以下 prologue：

```text
0x2A2C String
0x2A74 List
0x2E48 Global Name
0x2E6D Local Name
0x312B 终止类对象
```

handler 将 helper 返回值原样写入 carry，并按 helper 返回的已消费 nibble 数推进
D1；返回 0 表示成功，非零表示失败或特殊条件。公开助记符仍未知，但“路径解析+
文件探测”已由调用链确认。

进一步单独反编译 `0x306A0` 可确认消费与探测细节：

- Global Name 先消费 5 nibble prologue，再读取 2 nibble 字符数并消费字符；
- String 的 5 nibble size 包含 size 字段本身，字符数为 `(size - 5) / 2`，最多
  复制 256 字节；
- List 先消费 5 nibble prologue，各名称组件逐级 `stat`，目录组件进入下一级，
  最后必须是普通文件；
- 成功 List 的 D1 停在 `0x312B` 终止对象开头，不消费该终止 prologue；
- 无卡时 helper 返回 2 且不消费 D1；路径/对象不存在通常返回 1，但已经读出的名称
  仍计入 D1 消费。

`0x63` 通过两组文件系统枚举函数遍历目录和文件，把名称、对象类型等条目写回 D.A
指定的 Saturn 输出区：

```text
B.A  最大条目数
D.A  输出区基址
R3.A 实际写入条目数
carry=0 完整结束
carry=1 失败或 B.A 上限耗尽
```

序列化 helper 会把已知 RPL prologue 映射为 `DIR`、`REAL`、`STRING`、`GROB`
等类型文本。

## 9. `0x64`、`0x65` 与 `0x66`

`0x64` 和 `0x65` 先通过 KOS syscall `218` 取得文件系统服务表的第 `0x11` 和
`0x12` 项：

```text
0x64 -> service[0x11] -> 0x0001132C
0x65 -> service[0x12] -> 0x00011424
```

两者都会在需要时读引导扇区、校验 FAT 并初始化卷：

- `0x64`：卡初始化成功返回正值，handler 据此置 carry；未插卡和初始化失败均清
  carry。
- `0x65`：底层探测返回 `-4` 时设置卷状态字节，服务最终在该字节为 0 时返回 1；
  结合其与 `-3`“未插卡”的相邻分支，确认这是写保护查询，carry=1 表示写保护。

`0x66` 的调用链为：

```text
BUSCC 0x66 handler 0x3188C
  -> syscall wrapper 0x1E974，syscall 220
  -> syscall[220] 0x24184
  -> 卡初始化检查
  -> 0x23DFC(buffer, 1024)
  -> 0x23C44(3)
```

它在 ARM 栈上提供 1024 字节工作区。格式化服务要求缓冲区至少 512 字节，成功返回
0，失败返回负错误码。handler 将完整 32 位返回值写入 C 的低 32 位，并设置：

```text
carry = (C.low32 != 0)
```

所以 `0x66` 的 carry=0 表示格式化成功，carry=1 表示失败。

## 10. 对 Mac50g 实现的约束

第一版兼容实现应按以下顺序推进：

1. `0x64` 卡存在/卷可用、`0x65` 写保护、`0x66` 格式化状态；
2. `0x61` 标签解析与 `0x62` 路径构造；
3. `0x60` 的 P=3/5/8/9/12；
4. `0x63` Filer 枚举与条目序列化；
5. 用 x49gp/ROM 2.15 做寄存器、carry、文件字节和错误码差分。

宿主目录映射或 FAT 块设备都可以作为后端，但 Saturn 可见 ABI 必须保持上述对象头、
固定路径缓冲区、寄存器和错误返回语义。当前工作树中把 `0x60` 当作原始扇区 I/O、
把 `0x61/0x62` 当作 sector 0 tag 的实验实现没有 ROM 2.15 证据，不应作为后续
兼容基线。
