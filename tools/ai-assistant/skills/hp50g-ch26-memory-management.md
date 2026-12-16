---
name: hp50g-ch26-memory-management
description: "内存管理：变量/目录/主目录、查看与清理、内存状态、备份与恢复。"
whenToUse: "模型做内存清理、目录管理、变量备份恢复时"
---
# Managing memory

本章讲计算器**内存管理**：先看清 2.5 MB 内存如何划分，再学会查看内存里存了哪些对象，最后把 HOME 目录或单个对象**备份**到内存端口、以及日后**恢复**回来。还涵盖 SD 卡（即端口 3）的使用，与备份电池、库（library）的安装/删除。适合在需要保数据、清理内存、迁移变量或换电池前做安全备份时查阅。变量与目录本身的基本操作（创建、复制、删除）请先看第 2 章，本章补齐「内存端口」与备份/恢复命令。

## 内存划分速览

- 总内存 2.5 MB：1 MB 给操作系统（系统内存，用户不可见），1.5 MB 给用户运算与数据（用户内存）。
- **HOME 目录 + 端口 0（IRAM）**共用同一块区，合计 241 KB。HOME 里存得越多，端口 0 可用就越少。
- **端口 1（ERAM）**：最多 128 KB，与端口 0、HOME 一起构成**RAM**段——需要电池供电，掉电会丢，故配有 CR2032 备份电池。
- **端口 2（FLASH）**：Flash ROM 段，最多 1085 KB，**不需要供电**，拔主电池也不丢。
- **端口 3**：SD 卡，仅在插入 SD 卡时出现在文件管理器里。

## 查看内存里的对象（FILES）

- 打开文件管理器：按 `leftShift`+`apps`（`„¡`，FILES）。屏幕显示内存端口（0:IRAM、1:ERAM、2:FLASH）与 HOME 目录树。
- 在目录树里用方向键（`up`/`down`）上下移动；选中某个目录、子目录或端口后按确认软键（`@@OK@@`，软键名以屏幕为准）查看其内容。
- 端口内存（0/1/2）**不能再分子目录**，只能存放**备份对象（backup object）**或**库（library）**；HOME 及其子目录才能放普通变量。
- 另一条进端口内存的路径：按 `rightShift`+`two`（`‚á`，LIB 菜单）。若装了库，LIB 菜单会列出库名及其软键；按对应端口软键可打开该端口。

## 备份对象（backup object）

- 备份对象**只能放在端口内存**，不能放回 HOME；但可复制它（在 HOME 里改完再重新备份）。
- 备份对象**内容不可改**；想改就先把它拷回 HOME 的子目录、改完再备份回去。
- 每次备份时计算器会算一个 **CRC 校验值**随对象一起存；恢复时重算并比对，不一致就提示数据可能损坏。
- 它能存**单个对象或整个目录**为一个备份对象；**不能**把目录里选中的若干对象拼成一个备份对象。

## 备份 / 恢复命令（ARCHIVE / RESTORE / STO / PURGE / RCL / EVAL）

这些命令名多可经 `alpha` 打字输入；端口与名字用 `::` 容器（`leftShift`+`decimal`，`„ê`）括起来，如 `:1:HOME1`。

- **备份 HOME 目录**：ALG `ARCHIVE(:1:HOME1)`；RPN `:1:HOME1 ARCHIVE`（即 `leftShift`+`decimal` 出 `::`，填 `1` 与 `HOME1`，再打 `ARCHIVE`）。端口号用 0/1/2（有 SD 卡可用 3）。
- **恢复 HOME 目录**：ALG `RESTORE(:1:HOME1)`；RPN `:1:HOME1 RESTORE`。恢复会**覆盖当前 HOME** 并**重启计算器**，历史/栈内容丢失——先确保要留的数据都已备份。
- **备份单个变量到端口**：ALG 例（把变量 A 备份成端口 1 的 AA）：`A STO(:1:AA)`；RPN 例：`A :1:AA STO`。源文给的 ALG 按键序列为 `@@@A@@@ K „ê1™~a~a`（召回 A → `store` → `::` → 端口 `1` → 下一字段 → 打 `aa` → 求值）。
- **删除端口对象**：ALG `PURGE(:1:AA)`；RPN `:1:AA PURGE`；也可用文件管理器像删 HOME 变量那样删。
- **使用端口里的数据（只读）**：ALG `EVAL(参数, :1:AA)`、`RCL(:1:AA)`；RPN `参数 :1:AA EVAL`、`:1:AA RCL`。`RCL` 把数据取回命令行，`EVAL` 直接运行备份的程序对象。

## 库（library）

- 库是用户创建、用二进制编写的**程序**，装进端口后可被 HOME 任何子目录使用；机器自带两个库（端口 2，编号 226 与 227）共同构成 Equation Library。
- **安装**：把库变量放到栈（用 `leftShift`+`store`（`„©`，RCL）或变量软键），再存到端口 0 或 1（ALG `STO(Library_variable, port_number)`；RPN `Library_variable port_number STO`）。装完需**重启**（关机再开机）或同时按 `$C`（具体组合需在菜单确认）使其挂到 HOME。
- **查看**：LIB 菜单（`rightShift`+`two`）列出库名与端口（0/1/2）软键；每个库有一个三或四位**编号**（Equation Library 为 226、227），由库作者指定。
- **删除**：ALG `PURGE(:port:lib_number)`；RPN `:port:lib_number PURGE`。**警告**：226/227 即 Equation Library，删除前如日后还要用，先用 HP 48/50 Connectivity Kit 拷到 PC。

## SD 卡（端口 3）

- **插拔**：SD 插槽在机身底部、数字键下方，**正面朝下**插入；大部分长度无阻力、末端略用力按到底，完全插入几乎与外壳齐平。**取出**需先关机，轻按露出边缘朝里推，卡片弹出小段即可抽出。
- **格式化**：只认 FAT16/FAT32。可用 PC 或计算器；用计算器：按住 `on`+`D` 键，松开 D 再松开 `on` 进入系统菜单，按 `0` 选 FORMAT，结束后按住 `on`+`C` 键退出系统菜单。**格式化会清空整卡**，且需电量较新。另一法：插入 SD 卡后文件管理器出现 `FORMA`（或 `!FORMA!`）菜单项，选它即整卡重格式化删光所有对象；菜单/软键名需在屏幕上确认。
- **存取/求值/删除**：SD 对象与端口 0/1/2 类似，但**只能**用文件管理器管理，不会出现在 LIB 菜单。STO/RCL/PURGE 可存取删（支持长名或 DOS 8.3 短名）：ALG 存储 `对象 store :3:VR1`；ALG 取回 `RCL(:3:VR1)`；RPN `:3:VR1 store`/`:3:VR1 RCL`；求值 `::` 后填 `3` 与名字再 `evaluate`；删除 `PURGE(:3:VR1)` 或 RPN `:3:VR1 PURGE`。
- **指定子目录**：根级对象名用 `next`（`™`）键进入；子目录中的对象名要把路径用 `…Õ` 括起来，如把 PROG1 存到 PROGS 目录：`::3:“PROGS/PROG1”`（`~…/` 会打出斜杠）。目录不存在会自动创建；`::3:“DIR1/DIR2/DIR3/NAME”` 表示三层子目录。确切按键以 `get_capabilities().keys` 为准。

## 备份电池

机身背面顶部仓内有一枚 **CR2032** 备份电池，为易失内存供电（换主电池时防丢数据）。建议**每 5 年更换**；屏幕会在需要更换时提示。

## 实操示例（RPN）：查看内存结构并用 LIB 确认库

1. 先 `on`（若 `get_status().shutdown=true` 先按 `on` 开机，再按 `on` 回主界面；确认在 RPN 模式）。
2. `press_keys(["leftShift","apps"])` 打开**文件管理器（FILES）**；`read_display_text()` 核对：应看到 HOME 目录树与内存端口 0:IRAM、1:ERAM、2:FLASH。
3. 再按 `on` 回主界面，`press_keys(["rightShift","two"])` 打开 **LIB 菜单**；`read_display_text()` 核对是否列出已装库（如 HP49D demo，或 Equation Library 的 226/227）及端口软键。
4. 结果以计算器读回为准，不要心算冒充。

```text
press_keys(["on"])                        # 开机/回主界面
press_keys(["leftShift", "apps"])         # FILES 打开文件管理器
read_display_text()                       # 核对 HOME 目录树与端口 0/1/2 标签
press_keys(["on"])                        # 退出文件管理器回主界面
press_keys(["rightShift", "two"])         # LIB 菜单
read_display_text()                       # 核对库列表与端口软键
```

## 注意事项 / 常见坑

- 键名**区分大小写**，以 `get_capabilities().keys` 为准；每次 `press_keys` 后都要 `read_display_text()` 核对屏幕再走下一步；结果以计算器读回为准；出错用 `cancel`；开始新计算先按一次 `on` 回主界面；关机态（`get_status().shutdown=true`）先按 `on` 开机。
- **RESTORE 会覆盖 HOME 并重启**，未备份的数据永久丢失，是本章最危险的一条命令；执行前确认要留的数据都已备份。ARCHIVE 同理要对端口空间心里有数。
- 备份对象**不可直接改**、**不可放回 HOME**；`::` 容器（`leftShift`+`decimal`）用于端口与名字，别与普通引用混淆。
- 端口 0/1/2 **不能**分成子目录，只能放备份对象或库；普通变量只能放 HOME 及其子目录。
- SD 卡格式化会**清空整卡**，只认 FAT16/FAT32；SD 对象**只**用文件管理器管理，不进 LIB 菜单。
- 库的**编号**由作者指定，删除库用编号而非名字；226/227 是 Equation Library，删除前先拷到 PC。
- 文件管理器的确认软键、`FORMA` 菜单项、库端口软键等菜单名在不同固件下可能不同；不确定时进菜单确认，别假定有固定快捷键。
