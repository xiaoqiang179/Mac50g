# 第三方代码、数据与来源矩阵

最后更新：2026-12-22

本文档记录 Mac50g 当前仓库中可追溯到外部项目的代码、行为、数据和图像来源，供迁移
审计、发布打包和源码提供检查使用。它描述工程事实，不替代法律意见。对于“参考行为
重写”一类文件，文中不据此判断著作权意义上的派生关系；项目发布时仍按保守边界统一
遵守 GPL-2.0-or-later。

## 1. 分发边界

- 应用编译 `Mac50g`、`Mac50gHost`、`Emu48LegacyCore`、`HP82240Core`、
  `Mac50gL10n` 和 `Mac50gAIAssistant`。
  `HPEmuCore` 是源码冻结、仅供测试 target 使用的历史对照，不进入应用二进制。
- DMG 包含应用、`COPYING`、`NOTICE.md`、依赖许可和源码身份
  清单，不包含 `emu48/` 参考快照、ROM、皮肤、状态文件、测试或文档图像。
- 与公开二进制绑定的完整对应源码归档包含该版本的项目源码、构建脚本、接口定义、
  `COPYING`、`NOTICE.md` 和本矩阵。生成与校验流程见[发布说明](RELEASING.md)；发布者仍须把
  源码归档与 DMG 放在同一发布位置，不能把“DMG 内有许可证”视为已完成源码提供。
- 整个 `emu48/`、`skins/`、`reference/` 根目录的 HP 官方 PDF 和本地 KML 包均被
  Git 忽略，只属于开发参考输入。`reference/satrun/` 例外，由 Git 跟踪并进入源码
  归档。未来从这些资料迁移代码、字体、图像或数据时，必须在同一小功能提交中更新
  文件头、测试、本矩阵和 `NOTICE.md`。

## 2. 编译进应用的 Emu48LegacyCore

当前运行核心的主要迁移基线为本地只读参考目录
`emu48/e48sp67plus/emu 48 plus source/`。上游 Emu48/Emu48 Plus 由 Sebastien
Carlier、Christoph Gießelink 及其他贡献者开发，并以 GPL 第 2 版或任何后续版本
发布；该目录不由 Git 跟踪。`emu48/e48sp68/` 作为更新的 Emu48 1.68 本地差分参考，
也不属于当前机械导入基线。

| 本地文件 | 主要上游文件 | 实现来源/迁移方式 | 分发边界 |
| --- | --- | --- | --- |
| `Sources/Emu48LegacyCore/Legacy/Apple.c` | `APPLE.C` | 选择性机械改写；保留并逐步恢复 `o80B00`、`o80B50`、`o80B90`、`o80BExt` 和 BUSCC selector，不是整文件复制 | 编译进应用；保留上游版权头和 GPL SPDX |
| `Sources/Emu48LegacyCore/Legacy/Apple.h` | `APPLE.H` | 机械复制；除编码、行尾和 SPDX 外与上游一致 | 编译进应用；GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Fetch.c` | `FETCH.C` | 机械复制加最小 ABI 包装；保留 `EvalOpcode` 与跳表，替换 PCH 并增加公开包装入口 | 编译进应用；GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/IO.h` | `IO.H` | 机械复制；保留上游 I/O 地址与位定义 | 编译进应用；GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Opcodes.c` | `OPCODES.C` | 机械复制加 Clang 编译适配；移除 MSVC/PCH 依赖并规范文件名大小写 | 编译进应用；GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Opcodes.h` | `OPCODES.H` | 机械复制 | 编译进应用；GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Ops.h` | `OPS.H` | 机械复制；保留 nibble 和字段操作宏 | 编译进应用；GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/Legacy/Types.h` | `TYPES.H` | 机械复制；`CHIPSET` 布局来自上游 | 编译进应用；GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/LegacyFlash.c` | `I28F160.C`、`I28F160.H` | 按上游状态机机械派生并重新组织 API；迁移命令、状态寄存器、锁、写缓冲、ID 与 CFI 语义 | 编译进应用；文件头已标 GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/LegacyFlash.h` | `I28F160.H` | 为上述 Flash 状态机设计的项目接口，不是上游头文件逐字复制 | 编译进应用；文件头已标 GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/LegacyRPL.c` | `RPL.C`、`MOPS.C` | 选择性机械派生 Q 型 no-GC 临时对象分配、五 nibble 系统指针读写和重叠返回栈上移；不包含 Win32 GC 执行循环 | 编译进应用；保留上游版权和 GPL SPDX |
| `Sources/Emu48LegacyCore/LegacyRPL.h` | 无单一对应文件；接口语义来自 `RPL.C` | 项目内部 RPL helper 接口，不是上游头文件复制，也不扩展公开 C ABI | 编译进应用；文件头已标 GPL-2.0-or-later |
| `Sources/Emu48LegacyCore/LegacyMemoryBus.c` | 主要为 `MOPS.C`，辅助参考 `FILES.C`、`DISPLAY.C` | 按上游 MMU、I/O、ROM bank、配置和 LCD 寄存器行为重写；ROM 导入、存储快照、事务恢复、probe 和 step ABI 为项目实现 | 编译进应用；混合文件，不能描述为单个上游文件的机械复制 |
| `Sources/Emu48LegacyCore/LegacyTimerIO.c` | `TIMER.C`、`MOPS.C`，时序参考 `ENGINE.C` | 按上游 Timer/SRQ/WKE 和 I/O 副作用确定性重写；以 cycle delta 取代 Win32 timer/thread | 编译进应用；含项目快照与 probe 接口 |
| `Sources/Emu48LegacyCore/LegacyRedeye.c`、`LegacyRedeye.h` | Christoph Gießelink 的 `REDEYE.C`，I/O 副作用另见 `MOPS.C` | 机械迁移 Redeye 起始模式、半比特解码、纠错掩码和错误字符；把静态局部状态改为显式可复位状态，并增加有界队列、cycle/纠错诊断和 drain C ABI | 编译进应用；保留上游作者、来源和 GPL-2.0-or-later 标识 |
| `Sources/HP82240Core/HP82240Core.cpp` | Christoph Gießelink 的 HP82240B 1.18 `Data.cpp`、`Graph.cpp` | 机械迁移 `Write82240`、有限自检、字符/图形列、分隔列、换行和纸尽语义；改为无界面、分块纸带和稳定 C ABI，不含 MFC/GDI/线程/网络/文件 API | 通过 Mac50gHost 链接进应用。保留上游作者和 GPL-2.0-or-later 许可头 |
| `Sources/HP82240Core/HP82240FontData.cpp` | Christoph Gießelink 的 HP82240B 1.14 `GraphFont.cpp` | 逐项机械复制 HP82240B Roman-8 与 ECMA-94 两张 224 字符、每字符 5 列字模；未复制 HP82240A/HP82143A 表 | 通过 Mac50gHost 链接进应用。保留上游版权和 GPL-2.0-or-later 许可头 |
| `Sources/HP82240Core/HP82240Internal.hpp`、`include/HP82240Core.h` | 无单一上游头文件；数据结构和状态语义来自上述 HP82240B 文件 | 项目内部字模声明和公开 C ABI，提供所有权、电源、重置、走纸、清除、批量输入、原始流重放、状态及纸带列快照边界 | 项目接口；不复制 MFC 类或 Windows 公开接口 |
| `Sources/Emu48LegacyCore/LegacyPlatformProbe.c` | `ENGINE.C`、`KEYBOARD.C`、`SOUND.C`，全局声明另见 `FILES.C`、`MOPS.C` | 项目宿主适配；键盘扫描、KDN 和部分音调入口沿用上游行为，事件队列、pthread 保护、状态快照和 drain ABI 为项目实现 | 编译进应用；按混合来源保守记录 |
| `Sources/Emu48LegacyCore/Emu48LegacyCompat.h` | 主要参考 `EMU48.H` | 项目编译兼容层；替代 Win32 类型/PCH，汇总上游全局和函数声明 | 编译进应用；不是单一上游文件复制 |
| `Sources/Emu48LegacyCore/include/Emu48LegacyCore.h` | 无单一对应文件；状态字段参考 `Types.h`、`IO.h` 和设备状态 | 项目公开 C ABI；定义所有权、状态码、ROM、step、键盘、音频、打印传输、LCD、存储和观察边界 | 编译进应用；项目接口 |

48GX 扩展沿用上表许可和来源。机型配置来自 `FILES.C::NewDocument` 和
`ENGINE.C::SetT2Cycles`。G 型无外卡映射、DA19、CRC、SRQ、Timer 及显示尺寸按
`MOPS.C`、`TIMER.C`、`DISPLAY.C`、`EMU48.H` 适配。普通栈读回按 `RPL.C`
选择 G 型系统指针和对象长度规则。机型查询 ABI、存档隔离和确定性 CLI 为项目实现。

## 3. 其他已跟踪的来源

| 本地路径 | 来源与方式 | 是否进入应用/DMG | 处理状态 |
| --- | --- | --- | --- |
| `Sources/Mac50g/KeyLegends.svg` | `script/draw_key_legends.swift` 使用 Latin Modern Math 1.959 和 Fira Sans 4.301 排版，另绘方向、退格并复用换挡指示灯图形 | 仅 SVG 图例嵌入应用，不打包字体 | 字体来源、署名、GUST Font License 与 SIL OFL 1.1 见 `NOTICE.md` |
| `Sources/Mac50gHost/Emu48KML.swift` | 参考上游 `KML.C`、`KML.H` 的 token、参数和解释语义，以 Swift 实现 KML 解析与运行时 | 编译进应用 | 按 Emu48 KML 子系统保守纳入 GPL 发布边界；已补来源和 SPDX 标识 |
| `Sources/Mac50g/Emu48KMLSkinView.swift` | 按 Emu48 KML 的坐标、命中、缩放、按下态和输入语义进行 AppKit 重写；未发现逐字复制 | 编译进应用 | 与 KML 子系统一起记录，AppKit-only 平台实现 |
| `Sources/HPEmuCore/HPEmuCore.c`、`HPEmuNibble.c`、`HPEmuSaturnField.c`、`include/HPEmuCore.h` | 早期按 Emu48 CPU、ROM/MMU、nibble 与字段行为实现的历史目标；`HPEmuSaturnField.c` 自身明确追溯 `OPCODES.C/H` | 不进入应用或 DMG，仅测试 target 编译 | 源码冻结；只可读取既有对照行为，后续删除或收敛为不重复实现的门面；已补冻结边界、来源和 SPDX 标识 |
| `Sources/Mac50gHost/HP50gKey.swift` | 历史记录来自 Real Calcs 3.0；当前 50 个普通 row/mask 已逐项复核 Carl Reinke 的 GPL-2.0-or-later Calypso 2K KML，ON 使用独立 wake 路径 | 通过宿主模块编译进应用 | 署名和参考版本见 [NOTICE](../../NOTICE.md#键盘)。`KeyboardShortcutsTests` 逐键核对矩阵和独立唤醒线 |
| `Sources/Mac50gHost/HP48GXKey.swift`、`Sources/Mac50g/HP48GXKeyboardPanel.swift` | 用 Eric Rechlin 的 Real 48GX 核对布局、图例和矩阵，另以 x48 的 `buttons_gx` 核对 49 个接点 | 原生 AppKit 绘制、逻辑键和矩阵数据编译进应用 | 不复制上游界面、图片、皮肤及脚本。核对方法见下文 |
| `docs/archive/images/calypso2k-de-50g-skin.jpg` | 展示 Carl Reinke 的 Calypso 2K HP 50g 皮肤；本地 KML 声明 GPL 第 2 版或后续版本 | 不进入应用或 DMG；进入完整仓库源码归档时会包含 | 文档中保留来源和署名；发布前复核截图内固件输出、商标与美术再现边界 |
| `website/src/media/workspace-en.jpg`、`website/src/media/workspace-zh.jpg` | 官网与中英文 README 共用的 Mac50g 三栏工作区截图 | 用于官网，随仓库源码归档，不进入应用或 DMG | 发布前复核 LCD 与纸带内容 |
| `Packaging/AppIcon-legacy.png` | 系统渲染的 Mac50g 完整应用图标，中英文 README 直接引用 1024×1024 原图 | 旧工具链用它生成应用图标 | 支持 Icon Composer 的工具链使用 `Packaging/AppIcon.icon` |
| `docs/archive/images/mac50g-ai-assistant.jpg` | 旧版三栏工作区截图 | 仅进入源码归档 | 发布前复核 LCD 与纸带内容 |
| `docs/archive/images/default_skin.jpg` | 项目自有 AppKit 外观截图，LCD 区域包含 ROM 运行输出 | 不进入应用或 DMG；进入完整仓库源码归档时会包含 | 不列为第三方组件；公开发布前仍复核固件输出和商标，必要时换用合成显示内容 |
| `reference/satrun/` | Gilbert Fernandes、Eric Rechlin、Matthew Mastracci 的 Saturn 汇编、处理器和 Saturn+ opcode 资料；文件身份、来源与分发条件见 `reference/README.md` | 不进入应用或 DMG；进入 Git 源码归档 | 保留原始 PDF/TXT 字节、作者署名和文件内分发条件；只作事实参考，不替代迁移文件的逐项来源记录 |

### 离线许可

- `Packaging/FontLicenses.txt` 汇总与绘制脚本相同的 TeX Live 2024 发行包中
  `doc/fonts/fira/LICENSE`、`doc/fonts/lm-math/GUST-FONT-LICENSE.txt` 和
  `doc/latex/base/lppl.txt` 的条款。只收录文本。
- 前端与后端按 pnpm 生产依赖清单分别收集，另含编译进界面的 Tailwind CSS。
  `@ai-sdk/provider-utils` 的内嵌 ISC 仅针对转换器，主包依据同仓库的 AI SDK 声明和
  Apache 2.0 全文提供许可。该清单覆盖构建依赖关系中列出的包，部分代码会被打包器裁剪。

### 48GX 按键核对

- [Real Calcs 3.0](https://www.hpcalc.org/details/3684) 的 ZIP SHA-256 为
  `10d64353d116b6210a3de8ad32227df5ac65447c72a8a9691abf239df7165c3d`。
  用物理排号和列号从 1 开始组成十进制 Button ID，逐项比较 `real48gx-l`、
  `real48gx-lc`、`real48gx-m`、`real48gx-mc` 的 OutIn。49 键全部一致。
  运行验证用的 `real48gx-m.kml` 摘要为
  `9259623c31d2120d483f120ae0eae54f8c01b1f663ca1142236b34e606b659fc`，
  `keyb48.kmi` 摘要为 `377129bf22d56e5a2ee66a3b3cd1d93cfc93d1c1765496850cbdd68152959a4f`。
- [x48 的 src/x48_x11.c](https://github.com/czodroid/x48/blob/main/src/x48_x11.c#L455-L577)
  署名 Eddie C. Dost，GPL-2.0-or-later。按 `buttons_gx` 顺序取键码，高半字节为
  Out 行，低半字节为 In 位序，独立 ON 为 `0x8000`。与原生矩阵逐键相符。

## 4. 本地只读上游参考目录

HP 50g 的 `calypso2k.kml` SHA-256 为 `c54e11178d319c09b3030a0cdd4ff169850534ce626922231181113630ddf09f`。
核对时比较普通键的 OutIn 行号和掩码，单独检查 ON 的 `(0, 32768)`。

`emu48/e48sp67plus/` 是 Emu48 Plus 迁移基线，`emu48/e48sp68/` 是 Emu48
1.68/Service Pack 68 差分参考；`emu48/hp4950emurom/` 保存用户本地提供的 ROM
及说明。整个 `emu48/` 目录由 Git 忽略，不参与 SwiftPM 编译、DMG 或从 Git 跟踪集
生成的源码归档。项目格式化工具不得改写这些只读参考输入。

两份快照主体均声明 GPL 第 2 版或后续版本；完整文本位于
`emu48/e48sp67plus/emu 48 plus source/gpl.txt` 和项目根 `COPYING`，`e48sp68` 的
`EMU48.C` 也内置相同许可声明。两份快照各自包含相同版本的 `LODEPNG.C/H`：LodePNG
20250506，Copyright 2005–2025 Lode Vandevenne，使用文件头所载的 zlib 风格许可证；
其声明必须保持原样，不能只用 Emu48 GPL 概括。

## 5. 不纳入当前制品的本地输入

以下路径被 Git 忽略且不由打包脚本复制，因此不属于当前应用、DMG 或 Git 源码归档：

- `emu48/`：包括 Emu48/Emu48 Plus、HP82240B、x49gp、ROM、升级包、逆向输入、
  存储镜像及其他本地工具。阶段开发只在本地读取，迁移时必须建立新的逐文件记录。
- `skins/` 和其他本地 KML/皮肤包：只用于兼容测试，不得误入提交或制品。
- `reference/` 根目录的 HP 官方说明书：只作本地开发参考，身份和哈希见
  `reference/README.md`；`reference/satrun/` 不属于本项。
- ROM、含固件的 `.mac50g` 存档、旧版状态文件、下载的 ZIP/EXE/DLL 和构建产物均不随项目分发。

## 6. 发布阻断项

公开发布前必须同时满足：

1. 在发布页同时提供打包脚本生成的同版本源码归档及 SHA-256；不得只发布 DMG 内的
   `COPYING`、`NOTICE.md` 和源码身份清单。
2. 若 HP82240B 集成迁移任何参考代码、协议表、字体或图像，同步补充逐文件来源、
   上游版权、许可证和二进制/源码归档边界。
3. 对公开文档截图中的第三方皮肤、HP 商标和 ROM 输出完成最终内容审查。
