<h1 align="center">Mac50g</h1>
<p align="center"><strong>原生 macOS HP 50g 图形计算器模拟器</strong></p>
<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>
<p align="center">
  <a href="https://github.com/xiaoqiang179/Mac50g/releases">发布版本</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#键盘与皮肤">键盘与皮肤</a> ·
  <a href="#开发与测试">开发与测试</a> ·
  <a href="COPYING">GPL-2.0-or-later</a>
</p>

Mac50g 在 **macOS 13 及以上版本**运行 HP 50g ROM。你可以在原生 AppKit 界面中使用
代数或逆波兰（RPN）模式计算、绘制函数曲线，同时在旁边查看打印输出。
计算器可以离线使用，无需 AI 账户。

![Mac50g 三栏界面，左侧为打印正弦曲线的 HP 82240B，中间为 HP 50g，右侧为 AI 助手](docs/images/mac50g-ai-assistant.jpg)

*图为新增语言选择和紧凑打印机工具栏前的界面。左侧显示导入的示例纸卷，中间的 LCD 显示由 HP 50g ROM 执行的两道计算。*

## 快速上手

1. 打开 Mac50g，选择 **文件 → 打开 ROM…**（⌘O），载入自己提供的 HP 50g ROM。项目不分发计算器固件。
2. 待计算器就绪，检查 LCD 顶部的模式。下列示例使用 **ALG** 代数模式和 **RAD** 弧度制。
3. 按表中顺序逐键输入。输入 π 时，先按蓝色左换挡键，再按 **SPC**。

| 算式 | 计算器按键 | 结果 |
| --- | --- | ---: |
| 2¹⁰ | `2` → `Yˣ` → `1` → `0` → `ENTER` | 1024 |
| sin(π/2) | `SIN` → `左换挡` → `SPC` → `÷` → `2` → `ENTER` | 1 |

### 从源码构建

要使用截图中的界面，请从当前分支构建。需要 Swift 6 工具链、Node.js 20 或更新版本及 pnpm。
启动脚本会结束正在运行的 Mac50g 进程，请先保存当前工作。

```sh
git clone https://github.com/xiaoqiang179/Mac50g.git
cd Mac50g
pnpm --dir tools install
./script/build_and_run.sh
```

脚本会构建配套工具并启动 `dist/Mac50g.app`。

## 工作区

**界面语言**　按 **⌘,** 打开设置，在 **通用 → 语言** 中选择 **跟随系统**、
**简体中文** 或 **English**。英文界面下对应 **General → Language**。选择立即生效，
下次启动沿用。新提问默认按界面语言回答，也可以指定其他回答语言。
切换时计算器键帽、LCD 和纸带内容保持原样。

点击窗口红绿灯旁的 **打印机图标** 或 **AI**，即可收放左侧打印机或右侧助手。开关高亮表示
对应面板已展开。也可以使用 **显示** 菜单或下表中的快捷键。

两个面板都在计算器主窗口内，可以同时展开。拖动分隔线可调整宽度，应用会记住布局。
空间只够一侧时，打开另一侧会自动收起当前面板。

| 工具 | 快捷键 | 用途 |
| --- | --- | --- |
| HP 82240B 打印机 | ⌘⇧P | 查看纸带或文本，进纸、打印或导出结果。 |
| AI 计算助手 | ⌘⇧A | 让助手操作计算器，并读取 LCD 和 RPL 栈核对结果。 |
| Saturn 寄存器 | ⌘⇧R | 在 CPU 运行时查看寄存器、标志位、返回栈和蜂鸣器状态。 |
| 键盘偏好设置 | ⌘, | 选择 **键盘 → 自定义**，为 51 个按键分别录制一个或多个快捷键。 |

**打印机**　通过 **文件 → 打开打印机数据…** 打开原始数据。可导出 PNG、PDF 或原始流，
也可以共享纸带图像。点击切纸口或“清除”并确认后，纸带和原始数据会一起删除，无法撤销。
如需保留请先导出。关闭“自动滚动”可回看长卷，启用 macOS“减少动态效果”可跳过走纸和撕纸动画。

**AI 助手（可选）**　在助手设置中选择 DeepSeek、OpenAI 或 Claude，填入 API 密钥 并选择模型。
试试输入“绘制正弦曲线”。支持图像输入的模型还可以通过“截图”读取 LCD 图像。
收起面板后会保留会话和草稿，选择 **显示 → 停止 AI 任务** 可停止任务。
助手和手册查询使用 Node.js 20 或更新版本，无需安装 Python。
[助手使用说明](tools/ai-assistant/README.md)

**MCP 接入**　外部客户端可通过 [`mac50g-mcp`](tools/packages/mac50g-mcp/README.md)
连接正在运行的应用，发送按键、读取 LCD 和栈，或查看打印输出。

**目录型 SD 卡**　通过 **文件 → 新建 SD 卡文件夹…** 新建文件夹，或通过
**插入 SD 卡文件夹…** 将现有 Mac 文件夹挂载到 Port 3。用 **推出 SD 卡** 弹出。

## 键盘与皮肤

默认键盘使用可缩放的 SVG 图例。数学公式采用 Latin Modern Math，数字和功能名采用
Fira Sans。默认界面和 KML 皮肤共用自定义快捷键。[快捷键使用说明](docs/KEYBOARD_SHORTCUTS.md)

| 原生 AppKit 键盘 | Carl Reinke 的 Calypso 2K 皮肤 |
| :---: | :---: |
| <img src="docs/images/default_skin.jpg" width="380" alt="银灰色功能键和数学公式键帽的默认界面"> | <img src="docs/images/calypso2k-de-50g-skin.jpg" width="380" alt="Calypso 2K 皮肤显示相同的两道计算"> |

选择 **文件 → 打开 Emu48 KML 皮肤…**（⌘⇧O）打开主 `.kml` 文件。保持皮肤包中
ROM、位图、补丁和 `.kmi` 引用文件的相对路径不变。也可在仓库根目录运行
`dist/Mac50g.app/Contents/MacOS/Mac50g --kml /path/to/skin.kml`。

KML 解析器支持 Windows-1252 文本、区分大小写的标记、Locale、Include、按钮脚本、
Scancode、LCD 指示灯、透明色和缩放。当前内核只运行 **HP 50g（Q）** 的 ROM。
其他机型的 KML 可解析，暂时无法运行。
支持更多 HP 48/49/50 机型和完整兼容 Emu48+ 是后续的[项目目标](docs/PROJECT_PLAN.md)。

## 开发与测试

运行 `swift test` 测试原生模块，运行 `pnpm --dir tools test` 测试配套工具。
实现进度见 [Emu48 迁移盘点](docs/EMU48_MIGRATION_AUDIT.md)、
[打印机集成方案](docs/HP82240B_INTEGRATION_PLAN.md)和[开发日志](docs/DEVELOPMENT_LOG.md)。

<details>
<summary>回放按键并导出 LCD 与打印机数据</summary>

命令行与 AppKit 键盘共用 worker 输入队列。下列示例导出调试会话的 LCD 和打印机输出。
首次启动 ROM 时可能出现恢复提示，请先查看导出的 LCD 确认当前画面。

```sh
dist/Mac50g.app/Contents/MacOS/Mac50g --rom /path/to/rom.bin \
  --debug-wait-ms 1500 \
  --debug-key on --debug-key one --debug-key enter \
  --debug-settle-ms 500 --debug-timeout-ms 15000 \
  --debug-dump-lcd /tmp/mac50g-lcd.txt \
  --debug-dump-lcd /tmp/mac50g-lcd.pbm \
  --debug-dump-printer /tmp/mac50g-printer.bin \
  --debug-dump-printer /tmp/mac50g-printer.png \
  --debug-exit
```

- `--debug-key` 可重复，名称见 [HP50gKey](Sources/Mac50gHost/HP50gKey.swift)。
  `leftShift` 和 `left-shift` 均可用。每次按下至少 60 ms，连续同键也分别释放。
- 启动等待、释放后静置和超时参数的范围均为 0～60000 ms。静置结束后等待新帧，
  所有 LCD 导出共用同一快照，不暂停 CPU。`.pbm` 保存像素，`.txt` 还包含宽高、
  显示开关、对比度、指示灯状态和帧序号。
- 打印机支持原始流 `.bin`、`.raw`、灰度 `.png` 和分页 `.pdf`。
  `--debug-clear-printer` 会在按键前清空纸卷。
- 调试会话默认关闭音频，不读写正式状态。用 `--debug-use-state` 可恢复并保存正式会话。
  **`--debug-reset-memory` 会删除当前 ROM 的正式快照**，清空内存并重新载入 ROM。
  应用菜单 **文件 → 重置计算器内存…** 执行前会要求确认。

</details>

<details>
<summary>查看 CPU 状态、参与开发与打包发布</summary>

**Window → Saturn Registers** 以 20 Hz 更新 22 项数值和 8 槽返回栈。
变化的数值显示为橙色。绿色蜂鸣指示灯至少保持 120 ms，方便观察短促蜂鸣。

请遵循[项目规约](docs/PROJECT_CONVENTIONS.md)。每个可独立验证的小功能与相应测试、
开发日志一起提交，使用简短中文提交说明，例如 `fix(keyboard): 校正键帽明暗分区`。
已建索引的工作区优先使用 `codegraph explore` 或 `codegraph node`，源码修改后运行
`codegraph sync .`。

在干净的工作区运行 `./script/package_dmg.sh <版本号>` 生成 DMG 和对应的源码归档。
签名与公证步骤见[发布说明](docs/RELEASING.md)。

</details>

## 许可证

Mac50g 沿用 Emu48+ 的执行模型，采用 [GPL-2.0-or-later](COPYING) 发布。
代码、字体与皮肤来源见[第三方声明](NOTICE.md)。本地 `emu48/` 参考目录由 Git 忽略，
不进入发布制品。
