<p align="center">
  <img src="Packaging/AppIcon-legacy.png" width="96" height="96" alt="Mac50g 应用图标">
</p>
<h1 align="center">Mac50g</h1>
<p align="center"><strong>原生 macOS HP 50g 和 48GX 图形计算器模拟器</strong></p>
<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>
<p align="center">
  <a href="https://github.com/xiaoqiang179/Mac50g/releases">发布版本</a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="#原生键盘">原生键盘</a> ·
  <a href="#开发与测试">开发与测试</a> ·
  <a href="COPYING">GPL-2.0-or-later</a>
</p>

Mac50g 在 **macOS 13 及以上版本**运行 HP 50g 和 HP 48GX ROM，界面采用原生 AppKit 构建。
两款机型都保留了真机的按键布局，由 HP 原版固件显示菜单、执行 RPL 程序。
每台计算器都可以存成一份文档。即使换一台 Mac 打开，计算栈也会恢复到保存时的状态。

![Mac50g 工作区，左侧为 HP 82240B 打印机，中间为 HP 50g，右侧为 AI 助手](website/src/media/workspace-zh.jpg)

*HP 50g 在弧度制下绘制 `SIN(3*X)*COS(X/2)`，左侧纸带上印有公式和对应的曲线。*

## 快速上手

1. 首次使用时，选择 **文件 → 新建计算器…**（⌘N），提供自己的 HP 50g 或 48GX 模拟器 ROM。
   有存档时直接按 **⌘O** 打开 `.mac50g` 文件。应用随存档恢复机型、屏幕和键盘。
2. 待计算器就绪，检查 LCD 顶部的模式。下列 50g 示例使用 **ALG** 代数模式和 **RAD** 弧度制。
3. 按表中顺序逐键输入。输入 π 时，先按蓝色左换挡键，再按 **SPC**。

| 算式 | 计算器按键 | 结果 |
| --- | --- | ---: |
| 2¹⁰ | `2` → `Yˣ` → `1` → `0` → `ENTER` | 1024 |
| sin(π/2) | `SIN` → `左换挡` → `SPC` → `÷` → `2` → `ENTER` | 1 |

### 保存与恢复

按 **⌘S** 将计算器存成一个 `.mac50g` 文件。它包含初始 ROM、当前内存和运行状态，
拷贝到另一台装有 Mac50g 的 Mac 也能打开。**分享存档会同时分享固件和计算器中的数据。**
打印机纸卷和外部存储卡单独管理。Mac50g 的安装包不含固件。

- **另存为…**（⇧⌘S）会创建一份独立副本。也可用同一 ROM 新建多台计算器。
- 常规启动会尝试恢复上次存档。用 **文件 → 最近打开** 切换存档，清除列表会保留文件。
- 关闭或切换时，未命名的计算器会询问是否保存。已命名的默认自动保存，可在 **设置 → 通用**
  关闭。取消保存面板或写入失败时会保留当前计算器。
- 从旧版升级时，使用原来那份 ROM 新建，按提示导入匹配的自动存档，再按 **⌘S**。旧文件会保留。
- 意外退出后，若有周期性恢复副本，下次启动可将进度恢复为未命名副本。

### 从源码构建

要使用截图中的界面，请从当前分支构建。需要 Swift 6 工具链、Node.js 20 或更新版本、
pnpm 和 Python 3。构建脚本用 Python 3 检查应用包。
如果 Mac50g 正在运行，请先正常退出。启动脚本会检查已有进程，避免中断保存。

```sh
git clone https://github.com/xiaoqiang179/Mac50g.git
cd Mac50g
pnpm --dir tools install
./script/build_and_run.sh
```

脚本会构建配套工具并启动 `dist/Mac50g.app`。只构建可用 `./script/build_and_run.sh --build`。

### 试用 HP 48GX

用 48GX 修订版 R 的 `gxrom-r` 新建计算器。要继续之前的 50g 计算，直接打开对应的存档。
开发脚本支持 `./script/build_and_run.sh 50g` 和 `./script/build_and_run.sh 48gx`。后者会传入
`HP48GX_ROM` 或默认路径 `emu48/roms/HP48GX-R/gxrom-r` 下的 ROM。

首次用空白内存启动修订版 R，看到 `Try To Recover Memory?` 可按最右侧的 **F6** 选择 **NO**。
等到 HOME 出现后，按 `2 ENTER 3 +`，栈顶应显示 `5`。原生面板采用 48GX 的 49 键布局。
键盘上的 `[` 和 `]` 对应左右换挡，Tab 对应 α，Esc 对应 ON。更多键位及限制见
[48GX 移植进度](docs/emulator/MODEL_EXPANSION_PLAN.md#第一个里程碑)。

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

## 原生键盘

50g 默认键盘使用可缩放的 SVG 图例。数学公式采用 Latin Modern Math，数字和功能名采用
Fira Sans。可在 50g 的设置中[自定义快捷键](docs/emulator/KEYBOARD_SHORTCUTS.md)。
48GX 使用自己的 49 键布局、双宽 ENTER 和 131×64 LCD。

已验证的镜像包括 HP 50g 模拟器版 2.15 和 HP 48GX 修订版 R。使用多机型共用的 2.10 镜像时，
新建时需确认按 50g 运行。机型随[计算器存档](docs/emulator/MODEL_EXPANSION_PLAN.md#计算器存档)保存。

## 开发与测试

运行 `swift test` 测试原生模块，运行 `pnpm --dir tools test` 测试配套工具。
按任务查阅[文档目录](docs/README.md)，实现进度见 [Emu48 迁移盘点](docs/emulator/EMU48_MIGRATION_AUDIT.md)
和[最新开发记录](docs/DEVELOPMENT_LOG.md)。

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
- 调试会话默认关闭音频，不读写用户文档。用 `--debug-use-state` 可恢复并保存旧版按 ROM 匹配的进度。
  **`--debug-reset-memory` 会删除当前 ROM 的旧版快照**，清空内存并重新载入 ROM。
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
签名与公证步骤见[发布说明](docs/release/RELEASING.md)。

</details>

## 许可证

在 **Mac50g → 关于 Mac50g → 开源许可** 中可离线查阅署名、GPL、键帽字体和助手依赖许可，
按 ⌘F 查找组件。发布包还提供对应源码的提交号、文件名和校验值。点击 **项目源码** 可访问仓库。

Mac50g 沿用 Emu48+ 的执行模型，采用 [GPL-2.0-or-later](COPYING) 发布。
代码、字体与皮肤来源见[第三方声明](NOTICE.md)。本地 `emu48/` 参考目录由 Git 忽略，
不进入发布制品。
