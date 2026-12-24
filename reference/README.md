# HP 50g 与 Saturn 参考资料

本目录区分两类资料：

- `reference/satrun/` 保存可直接支撑 CPU、BUSCC、MMU、IO 和外设迁移的 Saturn
  编程资料，由 Git 跟踪并进入项目源码归档，但不进入应用或 DMG。
- 根目录下的 HP 50g 官方 PDF 版权属于 Hewlett-Packard，正文明确禁止未经书面许可
  的复制，因此只作为本地开发输入，由 Git 忽略且不进入发布制品。

## 本地 HP 50g 官方说明书

| 本地文件 | 文档 | 版本与页数 | SHA-256 |
| --- | --- | --- | --- |
| `hp50g-users-manual-en.pdf` | HP 50g User's Manual | 英文，第 1 版，184 页 | `fbab42f5c2235ecf159734dfc0a7c17c03b9142b5dc10c43852c9af96d35ff08` |
| `hp50g-users-guide-en.pdf` | HP 50g User's Guide | 英文，第 1 版，887 页 | `890af4bcce8974bab3867c7783c77e9b63f08f3d2e53e13bc7adeddda8b04122` |
| `hp50g-advanced-users-reference-en.pdf` | HP 50g/49g+/48gII Advanced User's Reference Manual | 英文，第 2 版，693 页 | `d7f15f3c06ba674f4ecf3a4b35dccdab7c098a3a7b46e1892f86f9751616e333` |

下载来源为 hpcalc 的 Hewlett-Packard 官方文献归档：

- [HP 50g User's Manual](https://literature.hpcalc.org/official/hp50g-um-en.pdf)
- [HP 50g User's Guide](https://literature.hpcalc.org/official/hp50g-ug-en.pdf)
- [HP 50g/49g+/48gII Advanced User's Reference Manual](https://literature.hpcalc.org/official/hp50g-aur-en.pdf)

重新下载后应使用 `pdfinfo` 核对页数，并用 `shasum -a 256 reference/*.pdf` 核对文件
身份。

## 本地 HP 50g 光盘教程

从卷标为 `50GCDUSERGUIDE` 的光盘复制 `LearningModules/` 到本目录。
原包 `LearningModules/50g.zip` 含 56 份 PDF 教程，SHA-256 为
`bf16a35129e27c9d862ce95bf5aa2a1850adbfd4ef0ee517faf8e0b65b51b64d`。
教程与说明书一样仅供本地查阅，Git 忽略整个教程目录。

## 版本控制中的 Saturn 资料

| 文件 | 文档与来源 | 版本/规模 | SHA-256 | 分发依据 |
| --- | --- | --- | --- | --- |
| `satrun/asmtut.pdf` | Gilbert Fernandes、Eric Rechlin，《Introduction to Saturn Assembly Language》 | 第 3 版，2005-07-16，189 页 | `c91efae69b0e8e0ac088ae7582e913c025306a1c308391443c6a53ff0176d4e0` | 正文允许在不修改作者署名的前提下传播和复制 |
| `satrun/newopcodes.txt` | Eric Rechlin，《New Saturn Instructions》 | 1.00，2005-05-22，13,585 字节 | `4fb65a326db5bb0e10c2cefe53c64d974ceee8f205d763a9d94d99a013701aa9` | 保留原始作者、版本、联系方式和 CRLF 字节；hpcalc 原始归档公开提供该文件 |
| `satrun/saturn.pdf` | Matthew Mastracci，《Guide to the Saturn Processor (With HP48 Applications)》 | Rev. 1.0b，36 页 | `cd2c66a926fd33cd7fe60f01d7290fa89ad44098f9bdfbcb4c933c2094bdfdb8` | 正文允许不增删文本地自由复制和分发；封面仍保留预发布联系作者提示 |

来源入口：

- [Introduction to Saturn Assembly Language](https://www.hpcalc.org/details/1693)
- [New Saturn Opcodes](https://www.hpcalc.org/details/6259)
- `Guide to the Saturn Processor` 的历史来源为 Matthew Mastracci 发布的
  `saturn.doc`；当前 PDF 原样保留正文中的作者、版权、分发条件和联系方式。

这些资料只提供事实参考。机械移植或行为重写仍必须在项目源码、测试、来源矩阵和开发
日志中分别记录，不得用“仓库包含参考文档”替代逐文件来源说明。
