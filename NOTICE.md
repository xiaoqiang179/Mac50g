# 第三方代码与许可说明

本项目包含并改编 Emu48 Plus 的源代码。Emu48 由 Sebastien Carlier、
Christoph Gießelink 及其他贡献者开发，相关源文件保留原始版权声明。

Emu48 以 GNU General Public License 第 2 版或任何后续版本发布。本项目按相同
许可条件发布，完整许可证见 `COPYING`。

`Sources/Emu48LegacyCore/Legacy` 中的 `Apple`、`Fetch`、`Opcodes`、`Ops`、`IO`
和 `Types` 文件来源为本地只读参考目录
`emu48/e48sp67plus/emu 48 plus source`，该目录不由 Git 跟踪。其中 7 个文件是机械
复制加最小编译适配，`Apple.c` 是选择性机械改写；整组文件通过项目兼容层接入 C ABI。
相关文件继续保留原版权声明和 GPL-2.0-or-later 标识。

`LegacyFlash` 按 Emu48 `I28F160` 状态机迁移；`LegacyRPL` 按 Emu48 `RPL.C` 与
`MOPS.C` 选择性迁移 Q 型 no-GC 临时对象分配；`LegacyRedeye` 按 Christoph
Gießelink 的 Emu48 `REDEYE.C` 迁移红外打印帧解码和纠错，并增加项目队列 ABI；
`HP82240Core` 按 Christoph Gießelink 的 HP82240B `Data.cpp`、`Graph.cpp` 和
`GraphFont.cpp` 机械迁移 HP82240B 字节协议、166 列纸带行为及 Roman-8/ECMA-94
字模，移除 MFC、GDI、线程、网络和文件系统依赖；
`LegacyMemoryBus`、`LegacyTimerIO`、`LegacyRTC` 和 `LegacyPlatformProbe` 按
Emu48 的 MMU、Timer（含 `TIMER.C` 的 `SetHP48Time` 实时时钟种入与 10 分钟自动
关机目标）、键盘、声音及设备行为重写并加入项目宿主 ABI。Swift KML 解析、运行时
和 AppKit 皮肤视图复用 Emu48 KML 语义。
源码冻结、只供测试 target 使用的 `HPEmuCore` 是早期 Emu48 行为对照实现，不进入
应用二进制，也不得继续增加 CPU、MMU 或设备功能。

HP 50g 的 50 个普通矩阵键已逐项复核 Carl Reinke 的 Calypso 2K KML；该 KML 声明
Copyright 2019 Carl Reinke，并以 GPL 第 2 版或任何后续版本发布。ON 键在 Mac50g
中使用独立 wake 路径。原始包身份、哈希和历史 Real Calcs 输入边界见
源码树中的 `docs/HP50G_KEY_MATRIX_PROVENANCE.md`；随应用分发时该文档位于本文件
同一许可证目录。皮肤包和 ROM 不随项目分发。

HP 48GX 的经典 Saturn 内存映射、计时、显示和普通栈读取依据 Emu48 Plus SP67
的 `FILES.C`、`ENGINE.C`、`MOPS.C`、`TIMER.C`、`DISPLAY.C` 和 `RPL.C` 适配。
49 个键的位置及矩阵接点逐项核对了 Eric Rechlin 的
[Real Calcs 3.0](https://www.hpcalc.org/details/3684) 与
[x48 的 buttons_gx](https://github.com/czodroid/x48/blob/main/src/x48_x11.c#L455-L577)
（Copyright © 1994 Eddie C. Dost，GPL 第 2 版或任何后续版本）。
原生键盘由 AppKit 绘制。未内嵌 x48 界面代码、Real Calcs 位图、KML、KMI 或固件。

默认键盘的 `KeyLegends.svg` 使用以下字体排版，应用只嵌入键帽图例的 SVG 轮廓，
不分发字体文件。

- [Latin Modern Math](https://ctan.org/pkg/lm-math) 1.959，© 2012–2014 B. Jackowski、
  P. Strzelczyk 和 P. Pianowski（代表 TeX 用户组），采用
  [GUST Font License](https://tug.org/fonts/licenses/GUST-FONT-LICENSE.txt)。
- [Fira Sans](https://github.com/bBoxType/FiraSans) 4.301，© 2012–2018 The Mozilla
  Foundation、Telefonica S.A.、bBox Type GmbH 和 Carrois Corporate GbR，保留字体名
  Fira，采用 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)。

本地只读 `emu48/e48sp67plus` 和 `emu48/e48sp68` 参考目录不由 Git 跟踪，也不参与
应用编译或源码归档；两者包含的 LodePNG 20250506 由 Lode Vandevenne 开发，使用
其文件头所载的 zlib 风格许可证。文档中的 Calypso 2K 皮肤截图展示 Carl Reinke 的
GPL-2.0-or-later 皮肤作品，不进入应用或 DMG。

`reference/satrun/` 跟踪 Gilbert Fernandes、Eric Rechlin 和 Matthew Mastracci
编写的 Saturn 编程参考资料，只进入 Git 源码归档，不进入应用或 DMG。原文件及
`reference/README.md` 保留作者、版本、哈希和文件内分发条件。

逐文件来源、实现方式、分发范围、未关闭证据和发布阻断项见源码树中的
`docs/THIRD_PARTY_SOURCE_MATRIX.md`；随应用分发时该矩阵也位于本文件同一许可证
目录。后续实质修改和 HP82240B 迁移必须同步保留并更新这些记录。

HP 计算器 ROM 不属于本项目，也不会随应用分发。使用者应自行提供具有合法使用
权的 ROM 镜像。个人创建的 `.mac50g` 存档和恢复副本包含完整固件及计算器数据，
分享前请核对文件内容和固件的分发权限。
