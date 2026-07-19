# HP48Emu macOS 发布打包

本文档说明如何把 SwiftPM 的 `HP48Emu` Release 可执行文件组装成标准 macOS 应用，
并生成可拖入“应用程序”目录的 DMG。开发期启动仍使用 `script/build_and_run.sh`；
发布打包使用独立脚本，不会结束或启动正在运行的应用。

## 本地验证制品

运行：

```sh
./script/package_dmg.sh 0.1.0
```

默认分别构建 `arm64` 和 `x86_64` Release，再合并为 Universal 2 应用。脚本会：

1. 从 `Packaging/Info.plist` 生成带版本号、构建号、最低系统版本和应用类别的 bundle。
2. 在 `Contents/Resources/Licenses` 中收录 `COPYING` 和 `NOTICE.md`，不收录 ROM、
   皮肤、状态文件或开发日志。
3. 对完整 `.app` 做 ad-hoc 签名并启用 Hardened Runtime，验证签名、架构和 plist。
4. 创建只含 `HP48Emu.app` 和 `Applications -> /Applications` 的压缩 DMG。
5. 只读挂载 DMG，复查布局和其中的应用签名，并输出 SHA-256。

制品位于 `dist/HP48Emu-<版本>.dmg`。默认 ad-hoc 签名仅用于本地验证，不能视为
通过 Gatekeeper 的公开发行版。

可用环境变量：

- `BUILD_NUMBER`：`CFBundleVersion`，默认为 `1`。
- `BUNDLE_IDENTIFIER`：默认为 `com.sunyongqiang.HP48Emu`。
- `ARCHS`：默认为 `arm64 x86_64`；只构建当前切片时可设为单一架构。
- `CODE_SIGN_IDENTITY`：正式发布使用的 Developer ID Application 证书名称。
- `NOTARYTOOL_PROFILE`：`notarytool` 保存到钥匙串中的凭据配置名称；设置后会执行
  公证、staple 和 `spctl` 评估。

## Developer ID 签名与公证

先在本机或 CI 钥匙串中安装 Developer ID Application 证书，并一次性保存公证凭据：

```sh
xcrun notarytool store-credentials hp48emu-notary
```

正式构建示例：

```sh
CODE_SIGN_IDENTITY="Developer ID Application: Example (TEAMID)" \
NOTARYTOOL_PROFILE="hp48emu-notary" \
BUILD_NUMBER=42 \
./script/package_dmg.sh 1.0.0
```

正式路径会使用安全时间戳和 Hardened Runtime 签名应用及 DMG，等待 Apple 公证完成，
随后把票据 staple 到 DMG 并验证。凭据只通过钥匙串配置读取，不应写入仓库或脚本。
当前应用没有 helper、私有 framework 或需要额外授权的能力，因此不提供空的
entitlements 文件，也不启用 Mac App Store 的 App Sandbox。

脚本只在系统报告 Gatekeeper assessment 已启用时，才对 DMG 执行 `open` 评估并对
其中的应用执行 `execute` 评估；如果本机关闭了该策略，脚本会明确警告并跳过，不能
把本机的 assessment override 当作 Gatekeeper 放行证据。

## 发布检查边界

本地无 Developer ID 时只能验证 Release 构建、bundle、Universal 2、ad-hoc 签名、
DMG 布局和磁盘映像完整性；不能证明 Developer ID 信任链或 Apple 公证成功。

项目包含 GPL-2.0-or-later 代码。DMG 内置许可证与第三方说明只是发布义务的一部分；
公开发布时还必须同时提供与该二进制精确对应的完整源码或合规的书面源码提供方式。
HP 计算器 ROM 不属于项目，任何发布制品都不得包含 ROM。
