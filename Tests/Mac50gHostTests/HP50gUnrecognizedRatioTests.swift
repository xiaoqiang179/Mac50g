import Mac50gHost
import Testing

/// Isolate the unreadable-body check that enables deterministic stack fallback when rotated
/// large-font RPN values cannot match regular glyphs. Only the pure decision logic runs here.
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
    // No body glyph fills a solid 6×8 block, so this ink cannot match.
    drawSolid(&frame, width: HP50gGlyphMatcher.lcdWidth, y0: 20, y1: 60, x0: 0, x1: 10)
    let ratio = HP50gGlyphMatcher.mainRegionUnrecognizedRatio(pixels: frame)
    #expect(ratio > 0.9)
}

@Test func unrecognizedRatioExcludesBottomMenu() {
    var frame = makeFrame()
    // The inverted menu fills the bottom rows. Excluding its background should leave no body ink and a ratio of 0.
    // Counting the menu as body ink would raise the ratio.
    drawSolid(&frame, width: HP50gGlyphMatcher.lcdWidth,
              y0: 74, y1: 80, x0: 0, x1: HP50gGlyphMatcher.lcdWidth)
    let ratio = HP50gGlyphMatcher.mainRegionUnrecognizedRatio(pixels: frame)
    #expect(ratio == 0)
}

@Test func unrecognizedRatioRecognizedGlyphIsLow() {
    var frame = makeFrame()
    // Ink from a real FONT8 '7' should match and keep the ratio low.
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
