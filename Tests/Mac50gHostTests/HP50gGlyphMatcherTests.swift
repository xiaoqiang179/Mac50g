import XCTest
@testable import Mac50gHost

final class HP50gGlyphMatcherTests: XCTestCase {
    private let width = HP50gGlyphMatcher.lcdWidth
    private let height = HP50gGlyphMatcher.lcdHeight

    private func blankFrame() -> [UInt8] {
        [UInt8](repeating: 0, count: width * height)
    }

    private func place(
        code: Int,
        fontHeight: Int = 8,
        at x: Int,
        _ y: Int,
        in frame: inout [UInt8]
    ) {
        let glyph = HP50gSystemFontData.glyphs[fontHeight]![code]
        for row in 0..<fontHeight {
            let byte = glyph[row]
            for column in 0..<6 {
                if (byte >> column) & 1 == 1 {
                    frame[(y + row) * width + x + column] = 1
                }
            }
        }
    }

    func testRecognizesSingleGlyph() {
        var frame = blankFrame()
        place(code: 0x37, at: 0, 16, in: &frame)  // '7'
        XCTAssertEqual(
            HP50gGlyphMatcher.recognize(pixels: frame), "7")
    }

    func testRecognizesHorizontalLineInOrder() {
        var frame = blankFrame()
        for (index, code) in [0x31, 0x32, 0x33].enumerated() {  // "123"
            place(code: code, at: index * 6, 16, in: &frame)
        }
        XCTAssertEqual(
            HP50gGlyphMatcher.recognize(pixels: frame), "123")
    }

    func testRecognizesMultipleLines() {
        var frame = blankFrame()
        place(code: 0x41, at: 0, 8, in: &frame)   // 'A'
        place(code: 0x42, at: 0, 16, in: &frame)  // 'B'
        XCTAssertEqual(
            HP50gGlyphMatcher.recognize(pixels: frame), "A\nB")
    }

    func testInsertsSpaceAcrossColumnGap() {
        var frame = blankFrame()
        place(code: 0x31, at: 0, 16, in: &frame)   // '1'
        place(code: 0x32, at: 24, 16, in: &frame)  // '2' 隔了几列
        XCTAssertEqual(
            HP50gGlyphMatcher.recognize(pixels: frame), "1 2")
    }

    func testBlankFrameReturnsEmpty() {
        XCTAssertEqual(
            HP50gGlyphMatcher.recognize(pixels: blankFrame()), "")
    }

    func testRejectsMismatchedDimensions() {
        XCTAssertTrue(
            HP50gGlyphMatcher.matches(pixels: [0, 1], width: 1, height: 2).isEmpty)
    }

    func testMatchReportsSingleCellForOneGlyph() {
        var frame = blankFrame()
        place(code: 0x37, at: 0, 16, in: &frame)
        let matches = HP50gGlyphMatcher.matches(pixels: frame)
        XCTAssertEqual(matches.count, 1)
        XCTAssertEqual(matches.first?.column, 0)
        XCTAssertEqual(matches.first?.row, 16)
        XCTAssertEqual(matches.first?.symbol, "7")
    }
}
