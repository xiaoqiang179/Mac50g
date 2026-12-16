# 打印（HP 82240B）

Mac50g 的 HP 50g 通过 HP 82240B 打印机管线出纸。AI 可用 `read_printer` 工具读回
当前纸带：`text` 是文本行，`lineCount` 是总行数，`graphicsLineCount` 是图形行数，
`bytes` 是原始协议字节数。**屏幕打印通常是图形行，`text` 为空很正常，要看
`graphicsLineCount` 或 `bytes` 是否增加。** `read_printer` 返回整卷历史纸带，不是
只返回本次输出；应比较打印前后的 `bytes`/`lineCount`，再看末尾新增的文本行。

## 打印当前屏幕（Print display）

1. 在主界面按 `apps` 打开 APPS 菜单（CHOOSE 列表）。
2. 按 `two` 选 `2.I/O functions…`，再按 `enter`。
3. 按 `three` 选 `3.Print display`，再按 `enter`。
4. 等 1～2 秒并调用 `read_printer`：`graphicsLineCount > 0`、`bytes` 增加即出纸；
   屏幕图形行的 `text` 是空字符串，这是正常的。

若 flag 117 已设为 soft MENU，APPS 和 I/O 菜单会显示成底部软键，请按屏幕上
对应的 soft 键，并先读屏确认菜单标签。

## 打印整个栈（RPN：PRST）

1. 确认处于 RPN 栈主界面（头栏没有 ALG，底栏为 EDIT/VIEW/STACK/RCL/PURGE/CLEAR）。
2. 用 ALPHA 输入 `PRST`：实测按键序列
   `alpha`, `symbolic`, `alpha`, `squareRoot`, `alpha`, `sine`, `alpha`, `cosine`
   会得到输入行 `PRST`（P=symbolic，R=squareRoot，S=sine，T=cosine）。每次按键后
   读屏确认，若字母大小写不对就按 `alpha` 调整。
3. 按 `enter` 执行，等 1～2 秒后调用 `read_printer`。`text` 会按栈层从高到低列出
   所有对象（如 `2: 12`、`1: 34`），这就是“打印全部栈内容”。空栈时会打印 `Empty Stack`。
4. 若 `bytes` 没有增加，先用 `read_display_text` 检查输入行是否确为 `PRST` 以及报错；
   ALG 模式下若命令不能执行，先用 `mode` → `soft2` → 选 RPN → `soft6` → `soft6` 切换。

## 其它命令与表单

- `PRLCD`：打印当前屏幕（与 I/O 菜单的 Print display 等价）。
- `PR1`：只打印栈第 1 层对象。
- `PRVAR`：打印变量（需要变量名或名字列表参数）。
- I/O 菜单的 `4.Print…` 会打开 **PRINT** 表单（Port、Object、Dbl-Space、Delay、Linefeed），
  需在 Object 栏输入要打印的对象；不确定对象格式时优先用 `Print display` 或 `PRST`。

## 示例：完成一次可验证的屏幕打印

1. `read_printer` 记下打印前 `bytes`。
2. `press_keys`：`apps` → `two` → `enter` → `three` → `enter`（期间按菜单提示读屏）。
3. 等 1～2 秒，`read_printer` 确认 `bytes` 增加且 `graphicsLineCount > 0`。
4. 报告时给出实际读回的 `bytes`、`lineCount`、`graphicsLineCount`；不要根据按过命令就
   声称已经出纸。
