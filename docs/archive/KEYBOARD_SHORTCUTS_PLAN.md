# 可自定义快捷键实现计划

> **历史方案。** 下文保留实现前调查和 K1～K9 验收记录。各机型的支持范围见[现行快捷键说明](../KEYBOARD_SHORTCUTS.md)。

最后更新：2026-08-30

状态：首版 K1～K9 已实现并完成分层验收；真实硬件布局/系统拦截的未测范围见末节。
操作入口与规则见 [快捷键使用说明](../KEYBOARD_SHORTCUTS.md)。下述基线保留实现前调查，
具体落地与证据以末节及开发日志 0154～0163 为准。

## 1. 目标与首版范围

让用户在原生 AppKit 设置窗口中，把 Mac 实体按键或组合键绑定到 HP 50g 的全部
51 个逻辑按键，支持多个快捷键指向同一按键、修改、删除、恢复默认和重启后保留。
同一份自定义配置在默认界面与 KML 皮肤中使用；仅在计算器输入区域获得焦点时生效。

首版以“宿主快捷键 → 一个 HP 按键”的按下/释放为单位，包含 ON、ALPHA、左右
Shift 等目标。绑定到 HP Shift 不等于自动执行“Shift 再按另一个键”的序列；后者
属于阶段 5E 的宏。本功能归入阶段 3 的输入补全，可先于阶段 5A 实施；其来源聚合
边界供后续宏复用，不依赖计算器文档或对象导入完成。

首版不做系统全局热键、菜单命令重绑定、任意脚本执行、按键序列、多配置管理及
配置导入导出。应用菜单重绑定与宏触发可后续独立扩展，不把菜单 action 与计算器
矩阵事件混入同一种目标。

## 2. 实现前确认的代码基线

| 位置 | 已有能力 | 本次缺口或限制 |
| --- | --- | --- |
| `Sources/Mac50g/CalculatorKeyboardView.swift`，`key(for:)` | 固定 keyCode 映射；数字、小键盘、四则、F1–F6、方向、Enter、Tab→NXT、Esc→ON；保存按下时目标；默认视图内多来源聚合 | 无可编辑配置；聚合属于视图私有状态；大部分修饰键不参与匹配 |
| `Sources/Mac50g/HP50gKey.swift` | 51 键稳定名称及矩阵位置，ON 为特殊输入 | 定义仍在应用 target，纯宿主映射测试不能直接复用 |
| `Sources/Mac50g/Emu48KMLSkinView.swift` | Mac keyCode/字符转换成 Windows VK，处理 keyDown/keyUp/flagsChanged 与失焦释放 | 与默认键盘分开处理，没有统一自定义入口 |
| `Sources/Mac50gHost/Emu48KML.swift`，`Emu48KMLRuntime` | Scancode、Map、Press/Release、条件和按钮脚本 | 是状态解释器，不能把脚本简单摊平为一张按键表 |
| `Sources/Mac50g/EmulatorSession.swift` | worker keyboard mailbox、串行矩阵输入、50ms 最短保持 | `.hp50g` 与 `.matrix` 身份分开；跨路径同一矩阵需要统一来源处理 |
| `Sources/Mac50g/Settings/PreferencesWindowController.swift` | General/Audio 两页原生设置 | 缺 Keyboard 页和快捷键录制控件 |
| `Sources/Mac50g/Settings/AppSettings.swift` | UserDefaults、默认值注册、主线程变更通知 | 缺版本化快捷键数据及独立校验 |

参考以 `emu48/e48sp67plus/emu 48 plus source/KML.C` 的 `RunKey`、`RunLine`、
`PressButton`、`ReleaseButton` 及 `EMU48.C` 的键盘消息路由为准；矩阵语义继续复用
现有 Legacy C ABI。不得修改参考目录或另写一套键盘核心。

调查还发现需要单独裁定的既有差异：原版 `RunKey` 只对存在 Scancode 块的 VK 更新
虚拟键表，当前 `runScancode` 会先更新虚拟键表。应建立差分用例确认影响，必要时
独立修复，不能在本计划中宣称所有 KML 边界已经对齐。

## 3. 明确区分两种键盘模式

| 模式 | 默认界面 | KML 皮肤 |
| --- | --- | --- |
| 跟随当前界面（升级后的默认） | 保留现有固定映射 | 保留当前 KML Scancode/修饰键解释路径 |
| 自定义 | 使用内置原生默认表加用户修改 | 使用同一份自定义表，不再向 KML 发送物理键及修饰键事件 |

不采用“自定义未命中就继续走 KML”的隐式叠加：例如用户绑定 Shift+K 时，前导
Shift 可能已经执行 KML 的 Press 或条件脚本，拦截 K 无法撤销这些副作用。

首次选择自定义时，以现有原生映射整理出的默认表起步，明确提示“将替代皮肤键盘
脚本；皮肤外观与鼠标按钮继续使用”。KML 中依赖物理 `IfPressed` 状态的鼠标脚本
在此模式不会再获得这些状态；这属于显式兼容取舍。需要该行为时切回跟随模式。
不修改用户 KML，不自动导入复杂 Scancode，不丢弃此前保存的自定义配置。

自定义目标直接表示 HP 按键，不通过 `runtime.playKey` 模拟皮肤按钮点击，避免额外
执行按钮脚本。KML 按下高亮保留原 `runtime.isButtonPressed`，再叠加与 OutIn 对应
的自定义矩阵占用，不能为了高亮改变解释器的按钮/标志状态。无对应矩阵的 Virtual
或脚本按钮只保留原鼠标反馈，不伪造来自自定义键的高亮。

## 4. 匹配、冲突与数据结构

### 4.1 宿主输入规则

- 首版绑定实体位置：`keyCode + modifiers`，不以输入法提交文字为身份。主键区与
  小键盘、Return 与小键盘 Enter 分别可配置；切换布局不偷偷重写绑定。
- 修饰键精确匹配 Shift、Control、Option、Command。Caps Lock、numericPad 及
  功能键附带的 function 标志不作为组合条件；小键盘通过 keyCode 区分。
- 首版不录制“只有修饰键”的快捷键，也不区分组合中的左右修饰键；可把普通键或
  F 键绑定到 HP 的 ALPHA/左右 Shift。Fn/媒体键与系统截获的组合不保证能录制。
- 默认表明确列出 Shift+8→乘和主键区等号/加号等兼容别名，保留常用无修饰键行为。
  自定义模式不继承旧 switch 对任意修饰键的宽松匹配；跟随模式保持原路径。
- 一个组合只能对应一个 HP 目标；一个目标允许多个组合。新增与已有组合冲突时
  显示旧目标，用户可以取消或明确替换，绝不静默覆盖。
- 删除默认绑定必须真正禁用该组合，不能因查不到自定义项又落回默认。恢复单个
  目标或全部默认时也要检查与其他用户绑定的冲突。

### 4.2 纯值模型设计

以下名称为建议，最终可按仓库命名调整；模型和解析器放入 `Mac50gHost`，不依赖
AppKit。将 `HP50gKey` 及必要矩阵元数据迁入该 target，保留来源声明，原应用导入
复用；不在两处复制 51 键表。

| 模型 | 主要字段/职责 |
| --- | --- |
| `HostKeyStroke` | `keyCode: UInt16`、规范化修饰位集合；稳定相等与哈希 |
| `ShortcutBinding` | 稳定记录 ID、宿主组合、HP 按键名称 |
| `KeyboardShortcutConfiguration` | `schemaVersion`、`modelID`、`mode`、`defaultRevision`、完整 bindings 列表 |
| `ShortcutResolver` | 校验重复/非法目标/保留组合，生成不可变查询表 |
| `ActiveKeyPress` | 物理 keyCode、按下时目标、路由/配置 generation、来源 token |
| `KeyboardInputAggregator` | 按规范化矩阵位及 ON 管理来源集合，只输出实际状态边沿 |

首版保存完整有效绑定列表，而非只有覆盖项；删除就是从列表移除，空列表合法。
`defaultRevision` 用于解释来源，升级不得自动补回用户删掉的键。HP 目标存稳定名称，
不保存 Swift 枚举 ordinal、`NSEvent` 或平台原始 modifierFlags。未知版本/机型、重复
组合、非法 keyCode/修饰位或不存在的 HP 键必须在应用前整体拒绝。

### 4.3 持久化边界

由独立、可注入 UserDefaults suite 的 `KeyboardShortcutStore` 编解码版本化 JSON
Data，`AppSettings` 负责接线与通知。一次保存一个完整配置值，不拆成多组容易不一致
的偏好键。设置保存成功后发布配置快照和 generation，主线程统一换表。

不存在配置时使用跟随模式。损坏或更高版本配置保留原数据，运行时回退到跟随模式并
在 Keyboard 页提示；只有用户明确保存/恢复默认时才替换。此处 UserDefaults 是偏好
存储，不宣称具有文档原子文件的断电持久性；正常重启恢复必须实测。

配置属于用户应用偏好，不进入 ROM、KML、CPU 状态或未来 `.mac50g` 文档。

## 5. 输入路由与生命周期

```text
计算器区域的 AppKit 键盘事件
    → 作用域/菜单保留检查
    → 按模式选择旧路径或 ShortcutResolver
    → 按下时锁定目标和来源，松开时按记录释放
    → 与默认屏幕按钮 / KML runtime 输出做矩阵来源聚合
    → 现有 worker mailbox 与最短保持
    → Emu48LegacyCore C ABI
```

### 5.1 不粘键的必要约束

1. 只在首次 keyDown 匹配；重复事件不重复 press，不用 macOS 自动重复模拟多次点击。
   keyUp 根据物理 keyCode 取回按下记录，不能用松开时的修饰键或新配置重新解析。
2. 普通组合在主键松开时释放。提前松开 Shift/Option/Control 不改绑、不触发另一键；
   针对 Command 路由可能遗漏主键 keyUp 的情况，Command 释放时清理仍活动的
   Command 组合，迟到的 keyUp 幂等消费，不再次触发旧路径。
3. 修饰键按压跟踪不能只用合并 flags 推断左右各键状态；两侧同时按住、先松开一侧
   必须有回归用例。自定义模式只把 flags 用作条件，不向 KML 注入 modifier VK。
4. 两个实体键、实体键与鼠标、HP 逻辑键与 KML 矩阵落到同一位置时，最后一个来源
   释放后才能清除矩阵位。聚合必须在两种视图之外共享；多位 mask 按位规范化，ON
   单独规范化，不能只比较 `.hp50g` / `.matrix` 枚举身份。
5. KML 矩阵回调目前不带来源，接线时应附加稳定按钮 ID，以区别同矩阵或重叠 mask
   的不同按钮；不能把所有按钮当作一个 runtime token。解释器仍负责脚本状态，
   聚合只合并输出边沿与外部来源；参考中不同按钮别名的矩阵释放差异应明确记录，
   单独取得差分证据。不声称这能修复同一 KML 按钮内部的全部并发问题。
6. 失去 key window、应用失活、输入区域失去 first responder、开始录制、视图移除、
   配置/模式/ROM/皮肤切换、停止与退出都应先取消旧输入，再接入新 generation。
   切模式须释放旧 KML 路由并清空 VK/按下表；仅调用 `releaseAllButtons` 不够。
7. 取消须清理已送出和仍在 mailbox/最短保持中的输入，保证旧 generation 不会注入
   新 ROM。可取消的最短保持与 worker 串行屏障需要定向测试，不能只清空 UI 字典。
   旧来源的迟到释放不能移除新来源；焦点返回时不自动重放仍按住的键。
8. 现有 worker `activeTap` 会直接调用 `applyKey`，须改为独立来源进入同一聚合边界；
   tap 完成/取消只释放自身，不能把用户仍按住的同一键松开。后续宏沿用该约束。

### 5.2 AppKit 响应链与菜单

计算器输入只在本应用活动、计算器窗口为 key window、无 sheet 且 first responder
属于允许的计算器输入区域时生效；设置搜索框、录制控件、打印机文字区和文件面板
继续使用各自的键盘行为。不得用全局事件 tap 截获其他应用输入。

AppKit 的普通按键、修饰键与 key equivalent 有不同分派路径，因此不能只改
`keyDown`。适配器须统一 keyDown/keyUp/flagsChanged，并为允许的 Command 组合
处理 `performKeyEquivalent`；一次事件只可分派一次，未消费事件继续交给响应链。
如需应用内 local monitor 补齐释放，仅清理已跟踪的本应用输入，按生命周期移除。
KML 视图实际嵌在 `CalculatorKeyboardView` 内，必须防止未绑定事件经 `super.keyDown`
冒泡后触发父视图旧映射。父子视图共享唯一计算器路由，明确区分“已分派”“已在
计算器范围处理但未绑定”和“交还标准响应链”；删除绑定不能从另一计算器路径复活。
以上平台依据见 Apple 的
[键盘事件处理说明](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/EventOverview/HandlingKeyEvents/HandlingKeyEvents.html)
和 [NSEvent.keyCode](https://developer.apple.com/documentation/appkit/nsevent/keycode)。

菜单优先是本功能主动实施的规则：从当前菜单 key equivalent 建立保留集合，并额外
保留标准编辑/窗口命令；禁用的菜单项也保留，防止其启用后改义。⌘Q、⌘W、⌘,、
⌘O、⌘C/V/X/A/Z、打印及现有窗口快捷键不能绑定为计算器键；其他 Command 组合只有
通过冲突校验和实际路由验证后才能启用。系统快捷键不能完整枚举：对已知冲突明确
拒绝，其余说明可能被系统拦截，不保证仅凭录制成功就能长期使用。

## 6. 设置界面与用户操作

在现有 Preferences 的 NSToolbar 增加 Keyboard 页，使用 NSViewController、
NSTableView、NSSearchField、NSButton 和原生约束，不引入 SwiftUI 或新 UI 框架。
为该页适配可用尺寸，避免把 51 键表挤进现有 500×320 内容区；切回其他页保持可用。

- 顶部：模式选择及当前生效来源；KML 下切自定义时显示脚本替代说明。
- 表格：HP 按键/用途、全部绑定、默认/自定义/未绑定状态；支持按名称和快捷键搜索。
- 行操作：添加、编辑、移除和恢复该目标默认；底部提供恢复全部默认。
- 录制：选择目标后点击“录制”，获得专用 first responder；按组合显示候选，点击
  “保存”前不修改运行配置；冲突需明确替换。关闭、失焦或取消丢弃候选。
- Esc、Tab、Enter、Delete 本身可绑定：录制期间作为候选键，不隐式承担取消、提交
  或清空；这些动作使用可访问的按钮。非录制状态恢复正常焦点导航。
- 标签显示实际键名与修饰符，并注明采用实体位置；未知布局键显示可诊断的 keyCode。
  输入源变化只刷新标签，不改变持久化身份。全部操作需有辅助功能名称和键盘路径。

典型验收操作：为 ALPHA 添加一个未占用组合 → 保存 → 回到计算器验证按下/释放 →
改成另一组合 → 旧组合失效 → 重启后仍生效 → 恢复默认。录制过程不允许数字进入
计算器，也不能触发现有菜单。

## 7. 实施切片与依赖

按下面顺序推进；每项完成后独立提交并追加开发日志。较大的接线项继续拆分，不能
把整张表合成一个提交。前置数据切片可暂不暴露 UI，但每个提交都须保持应用可运行。

| 顺序 | 交付与主要位置 | 直接验收 |
| --- | --- | --- |
| K1 模型与默认表 | 迁移 HP 键元数据到 Host；新增组合、配置、解析器和显式默认别名 | 51 目标、主键区/小键盘、精确修饰键、冲突、删除、恢复默认的无界面测试 |
| K2 共享来源聚合 | Host 聚合器；统一逻辑键/矩阵及 ON；区分 KML 按钮来源并纳入 debug tap | 同目标多来源、重叠 mask、实体键与 tap 并发不提前释放；正常 50ms 保持不变 |
| K3 活动输入与取消 | 按下目标锁定、generation、取消屏障及 mailbox 清理 | 修饰键先松开、换表/ROM、停止、迟到 keyUp、重复输入均不粘键 |
| K4 配置持久化 | 独立 Store、AppSettings 通知和启动读取 | 注入 suite 测试正常往返、空配置、缺失/损坏/未知版本安全回退 |
| K5 默认界面接线 | AppKit 事件适配、作用域、菜单保留与默认键盘接线 | 无用户配置时原路径保持；自定义配置生效；Command/文本框/窗口路由验证 |
| K6 KML 模式接线 | 明确两种模式、旧 runtime 状态清理、矩阵输出聚合及只读高亮 | 跟随模式参考事件轨迹一致；自定义无物理 Scancode 双触发；皮肤鼠标仍可用 |
| K7 录制控件 | 专用 AppKit recorder、候选/取消/保存、冲突展示 | Esc/Tab/Enter/Delete 可录制，录制不输入计算器、不执行菜单 |
| K8 Keyboard 设置页 | 表格、搜索、模式、增删改、恢复默认和错误提示 | 全部 51 键可编辑，多绑定、冲突替换、重启恢复、辅助功能导航 |
| K9 集成验收 | 确定性宿主事件入口、LCD dump、最终 AppKit 验证与使用说明 | 两种界面完成端到端用例，全量测试、构建和启动通过 |

K1～K4 提供基础，K5/K6 共用这些基础，K7/K8 暴露完整用户工作流。参考差异若确认
需要修复，放入独立小提交并附差分测试，不与 UI 编辑器提交混合。

## 8. 测试与完成标准

- 纯逻辑测试进入 `Tests/Mac50gHostTests`：覆盖匹配、冲突/恢复、持久化、来源聚合、
  活动输入状态机与 generation；核心矩阵/ON 回归复用 `Emu48LegacyCoreTests`。
- 当前 worker 是应用 target 内私有实现，现有测试不能直接覆盖；为时钟、最短保持、
  tap 与取消屏障提取可测试边界或提供受控入口。只测试 Host 聚合器不算 worker
  清理验收，固定矩阵测试表也不能代替对迁移后真实 `HP50gKey` 的映射验证。
- KML 回归扩展 `Emu48KMLTests`，以原版事件顺序对比 Scancode/Map、IfPressed、
  Press/Release、NoHold/Virtual 和释放行为。不得把自定义模式有意停用 Scancode
  判成兼容模式修复，也不以自定义绕过参考差异代替差分验证。
- 现有 `--debug-key` 绕过实体键解析，不能单独证明快捷键正确。补充接收规范化宿主
  keyDown/keyUp/modifier 事件的测试入口，驱动与 UI 相同的路由/worker，检查有序
  矩阵事件；通过隔离状态的真实 ROM 运行导出 LCD dump。
- 代表性端到端用例：数字和四则输入、ON 唤醒、ALPHA/左右 Shift 目标、自定义多
  绑定与鼠标并发、切换原生/KML、按住换配置、取消录制、重启恢复。计算结果、模式
  文字必须由真实 LCD dump、可识别截图/OCR 或用户观察确认，不由 hash/PC 推断。
- 最后验证真实 AppKit 路由：⌘ 菜单、Command keyUp、输入法切换、ANSI/ISO/JIS
  可用键、Fn/F 键、双侧修饰键、设置/打印机焦点、sheet 和应用失活。未覆盖的硬件
  布局记录限制，不宣称已验证；自动化需要系统辅助功能权限时再按规约请求批准。
- 源码修改后运行 `codegraph sync .`、相关定向测试、`swift test --disable-sandbox`
  和 `./script/build_and_run.sh --verify`。所有 K1～K9 验收通过后才标记本功能完成；
  不据此把阶段 3 或整个项目的其他兼容目标标为完成。

## 9. 实施结果与验收记录（2026-08-30）

- K1/K4：51 键元数据已迁至 Host；版本化完整映射、精确修饰位、显式冲突替换、
  删除/恢复、损坏回退与独立 UserDefaults 持久化已实现。
- K2/K3：`KeyboardInputState`/`KeyboardInputPipeline` 逐位合并来源，worker 直接
  使用同一已测管线；取消丢弃未执行前缀、释放活动键和 tap，实体路由锁定按下目标。
- K5/K6：唯一 `CalculatorKeyboardCoordinator` 在菜单前通过本地事件 monitor
  接管 Custom，包括 Command 组合；原生和 KML 不再有未绑定后备，KML 高亮不执行
  脚本。左右物理修饰键由 `KMLModifierKeyTracker` 合成为 VK 首按/末放。
- K7/K8：可访问的专用录制控件、51 键表、搜索、增删改、两级恢复、冲突确认与模式
  说明已接入原生 Preferences；输入源变化刷新名称。设置事务与录制有 AppKit 回归。
- K9：全量 308 项 XCTest、15 项 Swift Testing 通过，应用构建与启动成功。
  在隔离真实状态上，F7→1、F8→ENTER、F9→2、F10→加的宿主脚本在默认/Calypso
  KML 两界面均导出结果为 3 的真实 LCD dump；正式机器状态未被该验收修改。
- 真实 AppKit 操作验证了 ⌘,、设置搜索、录制保存、退出重启保留 F7→ALPHA、
  编辑为 ⌥⌘K 后旧键失效与新键生效；两界面截图直接确认 α 指示。Custom 下
  KML 鼠标按钮逐键运算显示 3。最终检查工具栏选中与录制候选辅助功能可见性。

未测/保留边界：实体 ANSI/ISO/JIS 的完整键盘矩阵、所有输入法/用户系统快捷键、
所有第三方皮肤鼠标脚本未穷举；双侧修饰键与取消并发由确定性测试覆盖，未宣称
全部硬件均已实测。原版缺失 Scancode 时的 VK 更新差异仍保留，未夹带兼容修复。
本次仅完成快捷键首版，不代表阶段 3 的其他兼容目标或阶段 5 宏已经完成。
