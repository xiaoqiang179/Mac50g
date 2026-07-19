# HP 50g 参考说明书

本目录用于存放本地下载的 HP 50g 官方说明书。PDF 版权属于 Hewlett-Packard，
仅作为开发参考输入，不纳入项目版本控制或发布制品。

## 已下载文件

| 本地文件 | 文档 | 版本与页数 | SHA-256 |
| --- | --- | --- | --- |
| `hp50g-users-manual-en.pdf` | HP 50g User's Manual | 英文，第 1 版，184 页 | `fbab42f5c2235ecf159734dfc0a7c17c03b9142b5dc10c43852c9af96d35ff08` |
| `hp50g-users-guide-en.pdf` | HP 50g User's Guide | 英文，第 1 版，887 页 | `890af4bcce8974bab3867c7783c77e9b63f08f3d2e53e13bc7adeddda8b04122` |
| `hp50g-advanced-users-reference-en.pdf` | HP 50g/49g+/48gII Advanced User's Reference Manual | 英文，第 2 版，693 页 | `d7f15f3c06ba674f4ecf3a4b35dccdab7c098a3a7b46e1892f86f9751616e333` |

## 下载来源

以上文件来自 hpcalc 的 Hewlett-Packard 官方文献归档：

- [HP 50g User's Manual](https://literature.hpcalc.org/official/hp50g-um-en.pdf)
- [HP 50g User's Guide](https://literature.hpcalc.org/official/hp50g-ug-en.pdf)
- [HP 50g/49g+/48gII Advanced User's Reference Manual](https://literature.hpcalc.org/official/hp50g-aur-en.pdf)

重新下载后应使用 `pdfinfo` 核对页数，并用 `shasum -a 256 reference/*.pdf` 核对文件
身份。
