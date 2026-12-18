# Mac50g

[English](README_EN.md)

Mac50g 是一个原生 macOS AppKit 模拟器项目，目标是支持 HP 48/49/50
系列计算器，并完整复刻 Emu48+ 的功能。开发从兼容 HP 50g 的 Emu48+
执行模型开始，按可测试的小功能逐步推进。

应用界面严格使用 AppKit，不采用 SwiftUI。

![Mac50g 运行截图：AI 助手、显示正弦曲线的 HP 50g 和 HP 82240B 打印机](docs/images/mac50g-ai-assistant.jpg)

## 当前功能

主窗口左侧是打印机，右侧是 AI 助手。点击工具栏两端的按钮分别收放，拖动分隔线调宽。
点击面板右上角的弹出按钮可在独立窗口使用，点击独立窗口的 `Dock` 可重新停靠。
应用会记住布局。屏幕空间不足以容纳三栏时，新打开的工具会独立显示。

- **AI 计算助手**。载入 HP 50g ROM 后，从 `View → Show AI Assistant`（`⌘⇧A`）打开，
  点击输入框下方的齿轮，在设置中选择 DeepSeek、OpenAI 或 Claude，填写 API Key 并选择模型。试试输入
  “绘制正弦曲线”。助手通过按键操作 HP 50g，由 ROM 执行计算，并读回屏幕和 RPL 栈供你核对。
  使用支持图像输入的模型时，可开启“截图”，让助手读取 LCD 图像。
  收起面板会保留本次会话和草稿，仍可从 `View → Stop AI Task` 停止正在执行的任务。
  [AI 助手使用说明](tools/ai-assistant/README.md)
- **HP 82240B 打印机**。从 `View → Show HP 82240B Printer`（`⌘⇧P`）打开，查看 HP 50g 的
  打印输出，可在纸带和文本视图之间切换。每次打印换行或按下“进纸”，纸带向上走一行。
  关闭“自动滚动”可回看长纸卷。底栏可打印、导出 PNG、PDF 或原始数据，也可共享纸带图像。
  从 `File` 菜单可导入原始数据。点击切纸口或“清除”并确认后，纸带和原始数据会一起清除，
  无法撤销。如需保留请先导出。打开 macOS 的“减少动态效果”会跳过走纸和撕纸动画。
- **自定义键盘快捷键**。在 `Mac50g → Preferences… → Keyboard`（`⌘,` 打开设置）选择
  `Custom`，为 HP 50g 的 51 个按键录制一个或多个快捷键。默认界面和 KML 皮肤共用这套配置。
  [快捷键使用说明](docs/KEYBOARD_SHORTCUTS.md)
- **目录型 SD 卡**。通过 `File → New SD Card Folder…` 新建，或通过
  `File → Insert SD Card Folder…` 将现有 Mac 文件夹挂载到 HP 50g 的 Port 3，
  用 `File → Eject SD Card` 弹出。
- **MCP 接入**。外部 MCP 客户端可通过 `mac50g-mcp` 连接正在运行的 Mac50g，发送按键并读取
  计算器屏幕和栈。[MCP 构建和接入说明](tools/packages/mac50g-mcp/README.md)

## 开发入口

- 项目计划：[`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md)
- 项目规约：[`docs/PROJECT_CONVENTIONS.md`](docs/PROJECT_CONVENTIONS.md)
- Emu48 功能迁移盘点：[`docs/EMU48_MIGRATION_AUDIT.md`](docs/EMU48_MIGRATION_AUDIT.md)
- HP82240B 内置打印机方案：[`docs/HP82240B_INTEGRATION_PLAN.md`](docs/HP82240B_INTEGRATION_PLAN.md)
- 强制变更日志：[`docs/DEVELOPMENT_LOG.md`](docs/DEVELOPMENT_LOG.md)
- 构建并启动：准备 Node.js 和 pnpm，先执行 `pnpm --dir tools install`，
  再执行 `./script/build_and_run.sh`。
- 生成 Release DMG：`./script/package_dmg.sh 0.1.0`
- 发布签名与公证说明：[`docs/RELEASING.md`](docs/RELEASING.md)
- 运行测试：`swift test`
- 同步代码索引：`codegraph sync .`

## Saturn 寄存器查看器

应用运行后可使用“窗口 → Saturn Registers”（`⌘⇧R`）打开只读实时窗口。窗口按
Emu48 调试器口径展示 A～D、R0～R4、D0/D1、P、PC、OUT、IN、ST、CY、Mode 和
HST 四个状态位共 22 项，并另外展示 8 槽返回栈与栈顶位置。数据沿应用现有状态通道
以 20 Hz 更新，发生变化的值显示为橙色；窗口不会暂停模拟器，也不直接访问内核全局
状态。窗口顶部的绿色 `Beeper active` 指示器同时跟踪 OUT 方波边沿和 `BEEP2` 显式
音调，短促蜂鸣会至少保持 120 ms，便于肉眼观察。

## Emu48 KML 皮肤

| 默认皮肤 | Calypso KML 皮肤 |
|:---:|:---:|
| ![默认皮肤](docs/images/default_skin.jpg) | ![Calypso 皮肤](docs/images/calypso2k-de-50g-skin.jpg) |

应用已支持 Emu48 的 KML 皮肤包。使用菜单”文件 → 打开 Emu48 KML 皮肤…”
（`⌘⇧O`）选择主 `.kml` 文件；也可以从命令行启动：

```text
Mac50g --kml /path/to/skin.kml
```

KML 引用的 ROM、位图、补丁和 `.kmi` include 文件应保留原皮肤包中的相对目录
关系。解析器兼容 Emu48 的大小写敏感 token、Windows-1252 文本、Locale、Include、
按钮脚本、Scancode、LCD、annunciator、透明色和缩放规则。当前模拟器执行内核仍只
支持 HP 50g 的 `Q` 机型，因此其他机型的 KML 可以解析，但应用会拒绝运行。

## 确定性按键与 LCD dump

调试计算器行为时，可以通过命令行把按键送入与 AppKit 键盘相同的 worker mailbox，
并从最近一次内核发布的 LCD 快照生成文本或 PBM，不需要先靠坐标点击或截图猜测：

```text
Mac50g --rom /path/to/rom.bin \
  --debug-wait-ms 1500 \
  --debug-key on --debug-key one --debug-key enter \
  --debug-settle-ms 500 \
  --debug-timeout-ms 15000 \
  --debug-dump-lcd /tmp/mac50g-lcd.txt \
  --debug-dump-lcd /tmp/mac50g-lcd.pbm \
  --debug-dump-printer /tmp/mac50g-printer.bin \
  --debug-dump-printer /tmp/mac50g-printer.png \
  --debug-exit
```

`--debug-key` 可重复，名称使用 `HP50gKey` case（例如 `leftShift`，也接受
`left-shift`）；worker 会依次完成每次至少 60 ms 的按下与释放，连续相同按键不会合并。
`--debug-dump-lcd` 可重复，`.pbm` 输出可直接查看的 PBM，`.txt` 输出包含宽高、
display-on、对比度、annunciator 位、发布序号和 `#`/`.` 像素行；其他扩展名会报错。
启动和最后一次释放后的静置时间分别由 `--debug-wait-ms`、`--debug-settle-ms` 控制，
总超时由 `--debug-timeout-ms` 控制，范围均为 0～60000 ms。工具等待静置截止点后新发布
的 LCD 帧，再让所有 dump 使用同一快照。普通调试会话不恢复或保存正式状态且禁用音频；
`--debug-use-state` 可显式恢复并保存正式机器状态，便于把多次确定性 CLI 操作串成同一
真实 ROM 会话。`--debug-clear-printer` 会在按键前清空活动纸卷；
`--debug-dump-printer` 可重复，支持兼容原始流 `.bin`/`.raw`、1:1 灰度 `.png`
和分页 `.pdf`。显式指定 `--debug-reset-memory` 时也会启用正式状态存储；它会删除当前
ROM 的正式机器快照、清空内存并重新装载 ROM。调试器会再次等待
`--debug-wait-ms` 及其后的新 LCD 帧，才开始执行 `--debug-key`，避免按键早于 ROM
恢复提示。应用 File 菜单中的
`Reset Calculator Memory…` 调用同一重置路径，并在执行前显示不可撤销确认。
dump 本身不暂停或改写 CPU、MMU、IO、Timer 与显示状态。

`emu48/` 下的 Emu48 源码、ROM 和工具只作为本地参考输入。macOS target
不会直接编译这些 Windows 源文件，整个目录均由 Git 忽略且不进入发布制品。

## Git 提交规范

项目使用规约式提交，格式为：

```text
<类型>(<可选范围>): <简短中文说明>
```

常用类型：`feat`、`fix`、`test`、`refactor`、`docs`、`build`、`chore`。
每完成一个可独立验证的小功能立即提交；测试和对应变更日志应与该功能放在
同一提交中，禁止把多个无关功能合并成大型提交。

仓库已经启用 CodeGraph。理解或定位代码时应优先使用 `codegraph explore` 和
`codegraph node`；源码修改后使用 `codegraph sync .` 增量更新本地索引。
