# 快捷键使用说明

打开 **Mac50g → Preferences…（⌘,）→ Keyboard**。

## 配置按键

1. 在 Keyboard Mode 中选择 **Custom**，阅读并确认模式说明。
2. 搜索 HP 按键名称，例如 `ALPHA`、`Left Shift`、`ENTER` 或数字。
3. 选择目标，点击 **Add…**；按下希望使用的实体键或组合键。
4. 检查候选，点击 **Save**。冲突时显示原目标，只有明确选择 **Replace** 才替换。
5. 回到计算器输入区域使用。设置即时生效，正常退出后保留。

一个 HP 按键可以有多个快捷键。通过该行下方的下拉框选择某个绑定，再 **Edit…**
或 **Remove**。删除后该组合不再生效，不会自动回退默认键。
**Restore Key Defaults** 恢复当前 HP 按键，**Restore All Defaults…** 恢复全部；
涉及其他目标的冲突须确认。

录制期间 Esc、Tab、Return、Delete 都是候选按键；请使用 **Save / Cancel** 按钮。
关闭设置、失焦或取消不会保存候选。使用 **Record Again** 可重新获取录制焦点。

## 两种模式

| 模式 | 行为 |
| --- | --- |
| Follow Current Interface（默认） | 原生界面使用原有固定映射；KML 使用皮肤自身键盘脚本。保留已保存的自定义配置。 |
| Custom | 两种界面共用用户绑定；停止向 KML 发送物理键与修饰键，鼠标按钮和外观继续使用皮肤。 |

KML 鼠标脚本若依赖实体键 `IfPressed` 状态，在 Custom 下无法再读取这些状态；
需要原行为时切回 Follow Current Interface。本功能不修改 KML 文件。

快捷键只作用于活动计算器窗口的输入区域，不影响设置搜索框、文件面板或其他应用。
每个绑定只对应一个 HP 按键，包括 ON、ALPHA 和两种 Shift；不执行宏或按键序列。

## 键位与限制

- 按实体 `keyCode` 保存，精确匹配 Shift、Control、Option、Command；左右修饰键
  不单独作为组合条件。小键盘与主键区可以分别配置。
- 切换输入源只刷新显示名称，不改变实体位置；不支持只按一个修饰键作为绑定。
- 菜单和已知系统保留组合不能录制保存；无法完整枚举用户系统快捷键。Fn、媒体键、
  部分功能键可能先被系统拦截，录制成功不代表所有环境都能使用。
- 损坏或未来版本配置会保留原数据并回退跟随模式，设置页显示警告；显式保存时才覆盖。
- 配置属于应用偏好，不进入 ROM、KML 或机器状态。

## 开发验证入口

`--debug-host-keyboard <JSON路径>` 注入规范化实体按下/松开/修饰变化，复用实际
`ShortcutInputRouter → EmulatorSession worker`；它绕过窗口焦点，不替代 AppKit 测试。
可选 `configuration` 只覆盖本次运行，不保存偏好；省略时要求已保存模式为 Custom。

下面把 F7 临时映射为数字 1，并确保有足够的按住与处理时间：

```json
{
  "configuration": {
    "schemaVersion": 1,
    "modelID": "hp50g",
    "mode": "custom",
    "defaultRevision": 1,
    "bindings": [
      {"id": "qa-one", "stroke": {"keyCode": 98, "modifiers": 0}, "target": "one"}
    ]
  },
  "events": [
    {"kind": "down", "keyCode": 98},
    {"kind": "wait", "milliseconds": 80},
    {"kind": "up", "keyCode": 98},
    {"kind": "wait", "milliseconds": 160}
  ]
}
```

修饰位为 Shift=1、Control=2、Option=4、Command=8；支持 `modifiers` 和 `cancel`
事件。脚本限制 1MB、1000 事件、累计等待 60 秒，另受现有 debug timeout 限制。
结合 `--debug-dump-lcd /tmp/result.pbm --debug-exit` 从应用 bundle 运行。
默认 debug 不读写机器快照；需要恢复真实状态时，只在临时用户目录复制测试状态后
使用 `--debug-use-state`，不得把正式状态当作可重置测试夹具。

验收覆盖与未测范围见 [实现计划](KEYBOARD_SHORTCUTS_PLAN.md) 和
[开发日志](DEVELOPMENT_LOG.md) 记录 0154～0163。
