# Mac50g macOS 发布打包

本文档说明如何把 SwiftPM 的 `Mac50g` Release 可执行文件组装成标准 macOS 应用，
并生成可拖入“应用程序”目录的 DMG。开发期启动仍使用 `script/build_and_run.sh`；
发布打包使用独立脚本，不会结束或启动正在运行的应用。

## 本地验证制品

打包需要 Node.js、pnpm 和 Python 3。DMG 内含 AI 助手的网页、后端、MCP 服务和仓库中的
`hp50g.sqlite` 手册知识库。安装后使用 AI 助手需要 Node.js 20 或更高版本，手册查询在同一进程完成。
应用可以通过 `MAC50G_PDF_KNOWLEDGE_DB` 读取离线生成的逐页手册库。Python 建库工具不随应用分发。

调试包与发布包通过 `script/install_licenses.py` 统一收集署名、GPL、键帽字体条款和前后端依赖许可。
调试包使用当前工作区，发布包使用同版本源码归档的锁定依赖。发布包另附 `SOURCE_MANIFEST.txt`。
升级依赖时检查新增包的许可和嵌套声明，缺少包级许可时需复核上游来源。

运行：

```sh
./script/package_dmg.sh 0.1.0
```

默认分别构建 `arm64` 和 `x86_64` Release，再合并为 Universal 2 应用。脚本会：

1. 从 `Packaging/Info.plist` 生成带版本号、构建号、最低系统版本和应用类别的 bundle。
2. 要求工作区干净，先从同一 HEAD 生成确定性的完整源码归档和 SHA-256，再在
   `Contents/Resources/Licenses` 中收录 `COPYING`、`NOTICE.md`、依赖许可和源码身份清单。制品不收录 ROM、皮肤、计算器存档、
   旧版状态文件或本地说明书。
3. 从对应源码归档的锁文件安装依赖，构建 AI 助手并把运行文件与第三方许可放入应用包。
4. 用 `script/verify_package.py` 检查应用的 `.mac50g` 文档关联，按文件名和文件头检查
   应用和源码归档中是否夹带个人存档或 ROM。对完整 `.app` 做 ad-hoc 签名并启用
   Hardened Runtime，验证签名、架构和 plist。
5. 创建只含 `Mac50g.app` 和 `Applications -> /Applications` 的压缩 DMG。
6. 只读挂载 DMG，复查布局、应用签名和 AI 助手资源，用 Node.js 验证后端入口，在空 PATH 下
   离线查询内置手册，最后输出 SHA-256。

制品位于 `dist/Mac50g-<版本>.dmg`，对应源码位于
`dist/Mac50g-<版本>-source.tar.gz`，两者必须成对发布；源码校验文件使用同名
`.sha256` 后缀。默认 ad-hoc 签名仅用于本地验证，不能视为通过 Gatekeeper 的公开
发行版。

只生成源码归档时可运行：

```sh
./script/package_source.sh 0.1.0
```

该脚本通过 `git archive` 从当前 HEAD 取 Git 跟踪集（含开发文档，无固定文档路径要求），使用无时间戳 gzip 封装，并
检查许可证、构建脚本、公开 C ABI、应用资源和三份 Saturn 资料是否齐全。它拒绝未提交改动，且不会把忽略的 ROM、HP82240B 本地参考工程、皮肤、PDF、
状态或构建产物带入归档。同一提交和版本重复生成时，归档内容及 SHA-256 应保持一致。

DMG 打包先在临时目录完成源码归档、应用、签名、磁盘映像和只读挂载验证，只有全部
成功后才把 DMG、源码归档及其校验文件一并发布到 `dist/`。中途构建失败不会先覆盖
旧版本源码归档并留下同名但不匹配的旧 DMG。

可用环境变量：

- `BUILD_NUMBER`：`CFBundleVersion`，默认为 `1`。
- `BUNDLE_IDENTIFIER`：默认为 `com.sunyongqiang.Mac50g`。
- `ARCHS`：默认为 `arm64 x86_64`；只构建当前切片时可设为单一架构。
- `CODE_SIGN_IDENTITY`：正式发布使用的 Developer ID Application 证书名称。
- `NOTARYTOOL_PROFILE`：`notarytool` 保存到钥匙串中的凭据配置名称；设置后会执行
  公证、staple 和 `spctl` 评估。

## Developer ID 签名与公证

先在本机或 CI 钥匙串中安装 Developer ID Application 证书，并一次性保存公证凭据：

```sh
xcrun notarytool store-credentials mac50g-notary
```

正式构建示例：

```sh
CODE_SIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
NOTARYTOOL_PROFILE="mac50g-notary" \
BUILD_NUMBER=42 \
./script/package_dmg.sh 1.0.0
```

正式路径会使用安全时间戳和 Hardened Runtime 签名应用及 DMG，等待 Apple 公证完成，
随后把票据 staple 到 DMG 并验证。凭据只通过钥匙串配置读取，不应写入仓库或脚本。
AI 助手后端通过用户安装的 Node.js 运行，应用包使用 Hardened Runtime 默认权限。

脚本只在系统报告 Gatekeeper assessment 已启用时，才对 DMG 执行 `open` 评估并对
其中的应用执行 `execute` 评估；如果本机关闭了该策略，脚本会明确警告并跳过，不能
把本机的 assessment override 当作 Gatekeeper 放行证据。

## 发布检查边界

本地无 Developer ID 时只能验证 Release 构建、bundle、Universal 2、ad-hoc 签名、
DMG 布局和磁盘映像完整性；不能证明 Developer ID 信任链或 Apple 公证成功。

项目包含 GPL-2.0-or-later 代码。打包脚本把源码提交、归档名和 SHA-256 写入已签名的
应用资源，并在只读挂载 DMG 后复核；公开发布时仍必须把该源码归档与 DMG 放在同一
发布位置并保持等价访问，不能只发布应用内的身份清单。HP 计算器 ROM 不属于项目，
任何发布制品都不得包含 ROM。
