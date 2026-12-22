# Mac50g 调试命令行

## HP 50g 按键回放和设备输出

从仓库根目录运行[已构建的应用](../../README_ZH.md#从源码构建)。`HP50G_ROM` 指向本地模拟器 ROM。
以下命令在独立调试会话中发送 ON，导出 LCD 和打印机原始流后退出。

```sh
out="$(mktemp -d)"
dist/Mac50g.app/Contents/MacOS/Mac50g --rom "${HP50G_ROM:?}" \
  --debug-wait-ms 1500 --debug-key on \
  --debug-settle-ms 500 --debug-timeout-ms 15000 \
  --debug-dump-lcd "$out/lcd.txt" --debug-dump-lcd "$out/lcd.pbm" \
  --debug-dump-printer "$out/printer.bin" --debug-exit
```

| 参数 | 行为 |
| --- | --- |
| `--debug-key` | 可重复，按参数顺序送入 AppKit 键盘共用的输入队列。每次按住 60 ms 后释放。键名见 [HP50gKey](../../Sources/Mac50gHost/HP50gKey.swift)，支持 `leftShift` 和 `left-shift` |
| `--debug-host-keyboard` | 回放[实体键盘事件脚本](KEYBOARD_SHORTCUTS.md#开发验证入口)，验证快捷键映射 |
| `--debug-wait-ms`、`--debug-settle-ms`、`--debug-timeout-ms` | 启动等待、按键后静置、总超时。各参数范围 0–60000 ms |
| `--debug-dump-lcd` | 静置后等待新帧，无需暂停 CPU。`.pbm` 保存点阵，`.txt` 另含尺寸、显示开关、对比度、指示灯和帧序号 |
| `--debug-dump-printer` | 导出原始流（`.bin` 或 `.raw`）、灰度 PNG 或分页 PDF。可重复指定路径 |
| `--debug-clear-printer` | 发送按键前清空当前调试会话的纸卷 |

首次启动可能停在固件提示界面。核对屏幕内容时直接查看导出的 LCD 帧。按键完成日志仅表示输入已经处理。

### 存档副作用

默认调试会话关闭音频，跳过常规文档恢复和保存。`--debug-use-state` 会读写按 ROM 匹配的旧版快照。
**`--debug-reset-memory` 会删除该 ROM 的旧版快照并清空计算器内存。** 验证重置时使用隔离的测试副本。

## HP 48GX 独立调试

`--debug-model 48gx` 直接运行内核，使用 packed ROM、固定时钟和模拟周期，不打开 AppKit 窗口。
该模式支持按键和 LCD 导出，不支持打印机、实体键盘脚本或存档参数。
示例与按键矩阵格式见[48GX 验证记录](MODEL_EXPANSION_PLAN.md#已验证的路径)。
