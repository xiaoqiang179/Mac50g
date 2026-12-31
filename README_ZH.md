<p align="center">
  <img src="Packaging/AppIcon-legacy.png" width="96" height="96" alt="Mac50g 应用图标">
</p>
<h1 align="center">Mac50g</h1>
<p align="center">
  <a href="https://github.com/xiaoqiang179/Mac50g/releases">发布版本</a> ·
  <a href="#机型兼容性">机型兼容性</a> ·
  <a href="#路线图">路线图</a> ·
  <a href="#从源码构建">从源码构建</a> ·
  <a href="docs/README.md">工程文档（英文）</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a> ·
  <a href="README.md">English</a>
</p>

Mac50g 是一款基于 AppKit 的图形计算器模拟器，可在 **macOS 13 及以上版本**运行 HP 50g 和 HP 48GX ROM。
[Saturn 内核](Sources/Emu48LegacyCore/)移植自 Emu48+。Mac50g 内置 HP 82240B 打印机模拟器，
支持实时查看 CPU 寄存器。外部工具可读取 HP 50g 的 LCD 和 RPL 栈。

[**下载 Mac50g v0.4.0**](https://github.com/xiaoqiang179/Mac50g/releases/tag/v0.4.0)，
兼容 Apple Silicon 和 Intel。应用采用临时签名（ad hoc），未经 Apple 公证。

![HP 50g 绘制 sin(3x) × cos(x/2)，左侧 HP 82240B 纸带印有公式和曲线，右侧为 AI 助手](website/src/media/workspace-zh.jpg)

## 机型兼容性

新建计算器需自备 ROM。Mac50g 已验证以下两款 ROM 的打包格式（packed）和展开格式（unpacked）。

| 机型 | 已验证 ROM | LCD | 键盘 | 外部存储 |
| --- | --- | --- | --- | --- |
| HP 50g | 模拟器版 2.15（`rom.49g`） | 131×80 | 51 键，[快捷键可自定义](docs/emulator/KEYBOARD_SHORTCUTS.md) | Mac 目录挂载为 Port 3 SD 卡 |
| HP 48GX | 修订版 R（`gxrom-r`） | 131×64 | 49 键，固定映射 | 暂不支持外部 RAM 卡 |

用 **文件 → 新建计算器…**（⌘N）载入 ROM，用 **打开…**（⌘O）恢复存档。镜像识别与共用版 2.10 的机型选择见
[ROM 说明](docs/emulator/MODEL_EXPANSION_PLAN.md#opening-a-rom)。

**从 v0.2.0 升级时**，按 ⌘N 选择原来的 ROM，看到提示后选择 **导入旧存档**，
再按 ⌘S 保存为 `.mac50g` 文件。旧版自动存档会保留。

每份 [`.mac50g` 存档](docs/emulator/CALCULATOR_DOCUMENT_FORMAT.md)包含机型、原始 ROM、内存和运行状态。
打印纸卷和外部存储单独管理。**分享存档会同时分享固件和用户数据。**

## 工作区

**HP 50g 全键盘**　从「显示 → 显示QWERTY 键盘」打开右侧面板，可与原机键盘交替输入字母、数字和符号。
键盘上方的 RPL 速查表列出了字符串、向量、矩阵和程序等对象的写法。

![HP 50g 右侧展开的 QWERTY 全键盘和 RPL 对象速查表](website/src/media/qwerty-zh.png)

- **HP 82240B 打印机**（⌘⇧P）从打印字节流还原文字和图形，支持导入和导出原始 `.bin` 数据，
  也可将纸带导出为 PNG 或分页 PDF。
- **Saturn 寄存器**（⌘⇧R）以 20 Hz 采样寄存器、标志位和 8 槽返回栈，读取时无需暂停 CPU。
- **[AI 助手](tools/ai-assistant/README.md)**（⌘⇧A）通过按键操作 HP 50g，读回 LCD 和 RPL 栈核对结果。
  需要 Node.js 20 及以上版本和模型服务的 API 密钥。
- **[MCP 桥接进程](tools/packages/mac50g-mcp/README.md)** 通过 Unix 套接字将 stdio 客户端接入 HP 50g 会话。
  客户端可用 `get_capabilities` 查询可用操作，发送按键并读取屏幕、栈和打印输出。

**设置 → 通用 → 语言** 默认跟随系统。切换简体中文和英文时，计算器屏幕和键帽保持不变。

## 路线图

1. **基础模拟器**（已完成）　运行 HP 50g 和 HP 48GX ROM，模拟键盘和 LCD，支持保存和恢复计算器状态。
2. **AI 扩展**（进行中）　改进 HP 50g 助手的手册检索和多步任务执行能力，结合 LCD 和 RPL 栈核验结果。
3. **RPL 调试器**（计划中）　在独立的编辑窗口编写 RPL 程序，交给模拟计算器运行。
   在源码中设置断点，单步执行并查看 RPL 栈的变化。
4. **暂定**

## 从源码构建

需要 Swift 6 工具链、macOS SDK、Node.js 20 及以上版本、pnpm 和 Python 3。

```sh
pnpm --dir tools install
./script/build_and_run.sh --build
```

脚本生成 `dist/Mac50g.app`。Mac50g 正在运行时，脚本会停止构建。省略 `--build` 可在构建后启动。
`50g` 和 `48gx` 两种启动模式分别从 `HP50G_ROM` 和 `HP48GX_ROM` 读取 ROM 路径。

## 开发与测试

首次参与开发，可以先看[英文贡献指南](CONTRIBUTING.md)，了解代码结构、构建流程和验证方法。
`swift test --no-parallel` 运行原生模块测试，`pnpm --dir tools test` 运行配套工具测试。
[调试命令行](docs/emulator/DEBUG_CLI.md)与 AppKit 共用按键输入队列，可回放按键、采集 LCD 帧和打印字节流，用于回归测试。

[报告问题](https://github.com/xiaoqiang179/Mac50g/issues)时请提供构建版本、机型、ROM 修订号和复现按键序列。
请勿上传 ROM 或 `.mac50g` 存档。

[Emu48+ 兼容性](docs/emulator/EMU48_MIGRATION_AUDIT.md) ·
[贡献规约](docs/PROJECT_CONVENTIONS.md) · [发布打包](docs/release/RELEASING.md) ·
[开发日志](docs/DEVELOPMENT_LOG.md)

## 许可证

[GPL-2.0-or-later](COPYING)。Emu48+、HP82240B、键盘布局和字体的来源见[第三方声明](NOTICE.md)。
