---
name: hp50g-ch29-beep-melody
description: "用 HP 50g 蜂鸣器 BEEP 发声：频率/时长语法、单音操作、RPL 程序编曲与运行。"
whenToUse: "用户让计算器响一声、用蜂鸣器播放旋律或编曲时"
---

# 蜂鸣器 BEEP 编曲：用程序演奏旋律

HP 50g 的 `BEEP` 命令可程序化发声。它从栈里取两个数：**栈层 2 = 频率（Hz，1～15000 的整数）**，**栈层 1 = 持续时间（秒）**。频率不在范围内会被跳过；时长超过 1200 秒按 1200 秒处理。小数秒必须带小数点（如 `.5`）。系统 flag -56（Error Beep）置位或 CALCULATOR MODES 的 `_Beep` 未勾选时，声音会被抑制；默认启用。

## 单音（RPN 实测）

1. 确认处于 RPN 主界面（头栏无 ALG，底栏 EDIT/VIEW/STACK/RCL/PURGE/CLEAR）。
2. 依次按 `four four zero enter zero decimal five enter`：把 440（频率）、0.5（时长）放入栈。读屏栈层 2 应为 440、层 1 应为 .5。
3. 用 ALPHA 输入 `BEEP`：实测按 `alpha soft2 alpha soft5 alpha soft5 alpha symbolic`（A=soft1、B=soft2、E=soft5、P=symbolic；输入行应显示 `BEEP`），然后按 `enter`。
4. 执行后两层参数被消耗、栈清空并回到主界面且无错误提示，即命令执行成功。若提示错误，先读屏；用 `on` 回主界面再重试。

也可以逐个音重复以上步骤：每次重新压入 `频率` `时长`，输入 `BEEP` 并回车。要编排一段旋律，使用下面的程序方式更快、更稳定。

## 用 RPL 程序连续播放旋律

1. 在 RPN 主界面按 `rightShift`+`add`（先用 `hold_key{rightShift,true}`、按 `add`、再 `hold_key{rightShift,false}`），插入成对的 `« »` 程序容器，光标在容器内。
2. 在容器里按 `« 频率 时长 BEEP 频率 时长 BEEP ... »` 的顺序输入：数字之间用 `space` 分隔，BEEP 用上面的 ALPHA 序列输入。每一步读屏确认。
3. 全部输入后按 `enter` 把程序对象（`« ... »`）收入栈层 1。可再用 `read_display_text` 确认屏幕看到完整的 `« ... BEEP ... »`。
4. 按 `evaluate`（EVAL）：程序会依次为每个音取频率/时长并执行 BEEP。程序运行结束后程序对象消失、栈回到执行前状态且无报错。
5. 示例（A4→B4→C5 三个上行音，各 0.5 秒）：
   `« 440 .5 BEEP 494 .5 BEEP 523 .5 BEEP »`。
   要换成更长旋律，只需按 `频率 时长 BEEP` 三元组继续追加。

## 排旋律的注意点

- 先写乐谱再换算：音名到频率的关系是 f = 440 × 2^((n−69)/12)（MIDI 音号 n，A4=69/440 Hz）；可以用计算器先算频率，别把未验证的数字直接写进 BEEP。
- 一次 BEEP 期间 ROM 会等待该时长；不要在长音播放时连续塞很多按键。用程序让计算器自己顺序执行最稳。
- 若 `enter` 后程序没有被执行：确认对象在栈层 1 且按的是 `evaluate`（EVAL），而不是再次 `enter`。
- 若屏幕无报错但完全听不到：检查 macOS 音量、Mac50g 的 Audio 设置（Beeper Audio 默认开启、音量默认 0.25），以及 `mode` 表单底部的 `_Beep` 勾选（`soft3` @CHK）。
- AI 不能仅凭 LCD 证明“听到了声音”；可用栈被消耗、程序对象消失、无错误提示作为执行成功证据，并如实说明实际声音需要确认。
