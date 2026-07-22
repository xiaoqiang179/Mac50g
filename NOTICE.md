# 第三方代码与许可说明

本项目包含并改编 Emu48 Plus 的源代码。Emu48 由 Sebastien Carlier、
Christoph Gießelink 及其他贡献者开发，相关源文件保留原始版权声明。

Emu48 以 GNU General Public License 第 2 版或任何后续版本发布。本项目按相同
许可条件发布，完整许可证见 `COPYING`。

`Sources/Emu48LegacyCore/Legacy` 中的 `Apple`、`Fetch`、`Opcodes`、`Ops`、`IO`
和 `Types` 文件来自仓库内 `emu48/e48sp67plus/emu 48 plus source`。最初机械导入时
进行了 UTF-8 编码转换、文件名大小写规范化和 macOS/Clang 兼容 include 调整；随后
`Apple.c` 又按开发日志机械迁移 BUSCC 等行为，整组文件通过兼容层接入项目 C ABI。
相关文件继续保留原版权声明和 GPL-2.0-or-later 标识，后续实质修改也必须保留来源
记录。

HP 计算器 ROM 不属于本项目，也不会随应用分发。使用者应自行提供具有合法使用
权的 ROM 镜像。
