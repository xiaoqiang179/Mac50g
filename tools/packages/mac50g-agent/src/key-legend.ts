// HP 50g 实体键盘速查（依据 docs/reference/HP50G_KEY_FUNCTIONS.md 与真实键盘照片）。
// 系统提示直接注入这些键位和常用菜单入口，避免模型在每次任务里反复搜索键位。

export const KEY_LEGEND_LINES: readonly string[] = [
  "键位速查（key=键面主功能｜L:左Shift｜R:右Shift｜A:ALPHA 字母）：",
  "soft1..soft6=F1..F6（主功能随屏幕软键变化；L:Y=/WIN/GRAPH/2D-3D/TBLSET/TABLE；A:A..F）",
  "apps=APPS L:FILES R:BEGIN A:G；mode=MODE L:CUSTOM R:END A:H；toolbox=TOOL L:i R:| A:I",
  "variables=VAR L:UPDIR R:COPY A:J；store=STO▶ L:RCL R:CUT A:K；next=NXT L:PREV R:PASTE A:L",
  "history=HIST L:CMD R:UNDO A:M；evaluate=EVAL L:PRG R:CHARS A:N；quote=' L:MTRW R:EQW A:O",
  "symbolic=SYMB L:MTH R:CAT A:P；backspace=⌫ L:DEL R:CLEAR（清栈）",
  "power=Y^X L:e^x R:LN A:Q；squareRoot=√X L:X² R:X√Y A:R；sine=SIN L:ASIN R:Σ A:S",
  "cosine=COS L:ACOS R:∂ A:T；tangent=TAN L:ATAN R:∫ A:U；exponent=EEX L:10^x R:LOG A:V",
  "negate=+/− L:≠ R:= A:W；variable=X L:≤ R:< A:X；reciprocal=1/X L:≥ R:> A:Y；divide=÷ L:ABS R:ARG A:Z",
  "alpha=ALPHA L:USER R:ENTRY；leftShift/rightShift=左右 Shift（瞬时修饰键）",
  "zero=0 L:∞ R:→；one=1 L:ARITH R:CMPLX；two=2 L:DEF R:LIB；three=3 L:# R:BASE；four=4 L:CALC R:ALG",
  "five=5 L:MATRICES R:STAT；six=6 L:CONVERT R:UNITS；seven=7 L:S.SLV R:NUM.SLV；eight=8 L:EXP&LN R:TRIG；nine=9 L:FINANCE R:TIME",
  "decimal=. L::: R:换行；space=空格 L:π R:,；enter=ENTER L:ANS R:→NUM；add=+ L:{} R:<< >>；subtract=− L:() R:_；multiply=× L:[] R:\"\"",
  "方向键 up/down/left/right；on=ON/CANCEL L:CONT R:OFF",
  "",
  "常用菜单入口：MTRW（矩阵书写器）=leftShift+quote；EQW（方程书写器）=rightShift+quote；",
  "MTH（数学菜单）=leftShift+symbolic；CAT（命令目录）=rightShift+symbolic；",
  "CALC=leftShift+four；ALG=rightShift+four（不是命令目录）；MATRICES=leftShift+five；STAT=rightShift+five；",
  "ARITH=leftShift+one；CMPLX=rightShift+one；BASE=rightShift+three；",
  "S.SLV=leftShift+seven；NUM.SLV=rightShift+seven；FILES=leftShift+apps；VAR=variables；TOOL=toolbox；MODE=mode。",
];

export function keyLegendText(): string {
  return KEY_LEGEND_LINES.join("\n");
}
