import Mac50gHost
import Testing

/// 主区“读不出”判定：用于上层在大字库 RPN 栈数值旋转绘制、正文字形匹配不到时，
/// 回退读确定性栈值。这里只覆盖该判定函数的纯逻辑。
private func makeFrame(width: Int = HP50gGlyphMatcher.lcdWidth,
                      height: Int = HP50gGlyphMatcher.lcdHeight) -> [UInt8] {
    [UInt8](repeating: 0, count: width * height)
}

private func drawSolid(_ frame: inout [UInt8], width: Int,
                       y0: Int, y1: Int, x0: Int, x1: Int) {
    for y in y0..<y1 {
        for x in x0..<x1 {
            frame[y * width + x] = 1
        }
    }
}

@Test func unrecognizedRatioBlankFrameIsZero() {
    let frame = makeFrame()
    #expect(HP50gGlyphMatcher.mainRegionUnrecognizedRatio(pixels: frame) == 0)
}

@Test func unrecognizedRatioIsHighForUndecodableMainInk() {
    var frame = makeFrame()
    // 主显示区放一块无法被任何正文字形匹配的实心块（没有字形是 6×8 全实心）。
    drawSolid(&frame, width: HP50gGlyphMatcher.lcdWidth, y0: 20, y1: 60, x0: 0, x1: 10)
    let ratio = HP50gGlyphMatcher.mainRegionUnrecognizedRatio(pixels: frame)
    #expect(ratio > 0.9)
}

@Test func unrecognizedRatioExcludesBottomMenu() {
    var frame = makeFrame()
    // 底部菜单：最后几行全黑（反相）。菜单黑底被排除后主区无墨迹 → 比例应为 0；
    // 若菜单被误计为主区墨迹，比例会升高。
    drawSolid(&frame, width: HP50gGlyphMatcher.lcdWidth,
              y0: 74, y1: 80, x0: 0, x1: HP50gGlyphMatcher.lcdWidth)
    let ratio = HP50gGlyphMatcher.mainRegionUnrecognizedRatio(pixels: frame)
    #expect(ratio == 0)
}

@Test func unrecognizedRatioRecognizedGlyphIsLow() {
    var frame = makeFrame()
    // 放一个真实 FONT8 '7'，主区墨迹应被识别 → 比例低。
    let glyph = HP50gSystemFontData.glyphs[8]![0x37]
    for row in 0..<8 {
        let byte = glyph[row]
        for column in 0..<6 where (byte >> column) & 1 == 1 {
            frame[(16 + row) * HP50gGlyphMatcher.lcdWidth + column] = 1
        }
    }
    let ratio = HP50gGlyphMatcher.mainRegionUnrecognizedRatio(pixels: frame)
    #expect(ratio < 0.5)
}
