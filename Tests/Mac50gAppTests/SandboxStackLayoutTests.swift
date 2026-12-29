import XCTest
@testable import Mac50g
import Mac50gHost

final class SandboxStackLayoutTests: XCTestCase {
    private var pixels = [UInt8](repeating: 0, count: 131 * 80)

    private func fill(_ xs: Range<Int>, _ ys: Range<Int>) {
        for y in ys {
            for x in xs { pixels[y * 131 + x] = 1 }
        }
    }

    private func draw(_ text: String, _ x: Int, _ y: Int, mini: Bool = false) {
        let step = mini ? 4 : 6
        for (i, code) in text.utf8.enumerated() {
            let glyph = mini ? HP50gSystemFontData.miniGlyphs[Int(code)] : HP50gSystemFontData.glyphs[8]![Int(code)]
            for (dy, row) in glyph.enumerated() {
                for dx in 0..<step where x + i * step + dx < 131 {
                    pixels[(y + dy) * 131 + x + i * step + dx] = (row >> dx) & 1
                }
            }
        }
    }

    private func stack(_ rows: [Int]) {
        pixels = .init(repeating: 0, count: 131 * 80)
        draw("RAD XYZ DEC", 0, 2, mini: true)
        draw("{HOME}", 0, 8, mini: true)
        fill(0..<131, 14..<15)
        for i in 0..<6 { fill((i * 22)..<(i * 22 + 21), 73..<80) }
        for (i, y) in rows.reversed().enumerated() {
            draw("\(i + 1):", 0, y)
            draw("12", 120, y)
        }
    }

    private func read() throws -> SandboxDisplay {
        try SandboxDisplay.read(pixels: pixels, displayOn: true, modifiers: 0)
    }

    func testMultilineValuesUseTheSpaceBetweenNumberedLevels() throws {
        for (rows, start, end) in [
            ([16, 32, 40, 48, 56, 64], 16, 32),
            ([16, 40, 48, 56, 64], 16, 40),
            ([21, 29, 64], 29, 64),
            ([21, 29, 37], 37, 72)
        ] {
            stack(rows)
            draw("34", 120, end - 8)
            fill(16..<18, start..<(end - 1))
            fill(18..<19, (end - 2)..<(end - 1))
            let result = try read()
            XCTAssertEqual(result.kind, .mainStack, result.text)
            XCTAssertGreaterThan(result.unrecognizedInkRatio, 0)
            XCTAssertEqual(result.softKeys.count, 6)
        }
    }

    func testAnObstructionAcrossLevelsKeepsTheStackHidden() throws {
        stack([16, 24, 32, 40, 48, 56, 64])
        fill(16..<18, 16..<31)
        XCTAssertNotEqual(try read().kind, .mainStack)
    }

    func testUnexplainedInkInAnOtherwiseBlankLevelCannotProveAValue() throws {
        stack([16, 24, 32, 40, 48, 56, 64])
        for y in 32..<40 {
            for x in 12..<131 { pixels[y * 131 + x] = 0 }
        }
        XCTAssertEqual(try read().kind, .mainStack)
        fill(32..<92, 34..<36)
        XCTAssertEqual(try read().kind, .unknown)
    }

    func testBlinkingInputLineDoesNotBecomeAContinuationOfLevelOne() throws {
        stack([16, 24, 32, 40, 48, 56])
        XCTAssertEqual(try read().kind, .entry)
        draw("4", 0, 64)
        XCTAssertEqual(try read().kind, .entry)
    }

    func testPopupInsideOneLargeObjectDoesNotExposeTheStack() throws {
        stack([16, 24, 32])
        draw("123", 108, 64)
        fill(18..<59, 40..<41)
        fill(18..<19, 41..<56)
        fill(58..<59, 41..<56)
        fill(18..<59, 56..<57)
        XCTAssertNotEqual(try read().kind, .mainStack)
    }
}
