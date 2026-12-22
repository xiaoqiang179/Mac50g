# 第三方代码与许可说明

本项目包含并改编 Emu48 Plus 的源代码。Emu48 由 Sebastien Carlier、
Christoph Gießelink 及其他贡献者开发，相关源文件保留原始版权声明。

Emu48 以 GNU General Public License 第 2 版或任何后续版本发布。本项目按相同
许可条件发布，完整许可证见 `COPYING`。

## 模拟器与打印机

Mac50g 移植了 Emu48 Plus 的 Saturn 内核、内存、Flash、RPL、定时器和红外通信相关代码，
适配了 KML 皮肤、键盘和宿主接口。内置打印机的字节协议、纸带和字模移植自
Christoph Gießelink 的 HP82240B。各文件保留原始署名及修改说明。

## 键盘

HP 50g 的 50 个普通按键接点以 Carl Reinke 的 Calypso 2K `calypso2k.kml` 复核
（Copyright 2019 Carl Reinke，GPL-2.0-or-later，提交 `a36b6043ae837ae7d9f105bde17934f22339b4b4`）。
ON 键独立唤醒。早期比对还参考了 Eric Rechlin 的 Real Calcs 3.0。应用不含上述皮肤或 ROM。

HP 48GX 的经典 Saturn 内存映射、计时、显示和普通栈读取依据 Emu48 Plus SP67
的 `FILES.C`、`ENGINE.C`、`MOPS.C`、`TIMER.C`、`DISPLAY.C` 和 `RPL.C` 适配。
49 个键的位置及矩阵接点逐项核对了 Eric Rechlin 的
[Real Calcs 3.0](https://www.hpcalc.org/details/3684) 与
[x48 的 buttons_gx](https://github.com/czodroid/x48/blob/main/src/x48_x11.c#L455-L577)
（Copyright © 1994 Eddie C. Dost，GPL 第 2 版或任何后续版本）。
原生键盘由 AppKit 绘制。未内嵌 x48 界面代码、Real Calcs 位图、KML、KMI 或固件。

## 字体

默认键盘的 `KeyLegends.svg` 使用以下字体排版，应用只嵌入键帽图例的 SVG 轮廓，
不分发字体文件。

- [Latin Modern Math](https://ctan.org/pkg/lm-math) 1.959，© 2012–2014 B. Jackowski、
  P. Strzelczyk 和 P. Pianowski（代表 TeX 用户组），采用
  [GUST Font License](https://tug.org/fonts/licenses/GUST-FONT-LICENSE.txt)。
- [Fira Sans](https://github.com/bBoxType/FiraSans) 4.301，© 2012–2018 The Mozilla
  Foundation、Telefonica S.A.、bBox Type GmbH 和 Carrois Corporate GbR，保留字体名
  Fira，采用 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)。

## 开源许可与源码

随包依赖的许可文件保留各自的署名与条款。正式发布时，同版本的完整对应源码与 DMG
在同一位置提供。随包的 `SOURCE_MANIFEST.txt` 列出源码文件名、提交和校验值。

HP 计算器 ROM 不属于本项目，也不会随应用分发。使用者应自行提供具有合法使用
权的 ROM 镜像。个人创建的 `.mac50g` 存档和恢复副本包含完整固件及计算器数据，
分享前请核对文件内容和固件的分发权限。
