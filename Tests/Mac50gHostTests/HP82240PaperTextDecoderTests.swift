import Foundation
import XCTest
@testable import Mac50gHost

final class HP82240PaperTextDecoderTests: XCTestCase {
    private func line(
        _ text: String,
        graphics: Bool = false
    ) -> HP82240PaperLine {
        HP82240PaperLine(text: text, containsGraphics: graphics)
    }

    func testEmptyInputProducesNoLines() {
        XCTAssertEqual(HP82240PaperTextDecoder.decode(Data()), [])
    }

    func testPlainAsciiProducesSingleTextLine() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data("ABC 123".utf8)),
            [line("ABC 123")]
        )
    }

    func testLineFeedBytesBreakLines() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x04, 0x42])),
            [line("A"), line("B")]
        )
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x0A, 0x42])),
            [line("A"), line("B")]
        )
    }

    func testTrailingLineFeedDoesNotAddEmptyLine() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x04])),
            [line("A")]
        )
    }

    func testInteriorBlankLinesArePreserved() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x04, 0x04, 0x42])),
            [line("A"), line(""), line("B")]
        )
    }

    func testUnprintableControlBytesAreSkipped() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x01, 0x02, 0x42])),
            [line("AB")]
        )
    }

    func testRoman8HighBytesMapToUnicode() {
        // 0xA1 is À in the HP82240B Roman-8 table.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0xA1])),
            [line("A\u{00C0}")]
        )
    }

    func testEcma94SwitchChangesCharacterMapping() {
        // ESC 249 selects ECMA-94; 0xA1 then maps to ¡ (Latin-1) instead of À.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 249, 0xA1])),
            [line("\u{00A1}")]
        )
        // ESC 248 switches back to Roman-8.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 249, 27, 248, 0xA1])),
            [line("\u{00C0}")]
        )
    }

    func testEcma94XBarAppendsCombiningMacron() {
        // 0x81 in ECMA-94 is x with an overbar: "x" + U+0304.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 249, 0x81])),
            [line("x\u{0304}")]
        )
    }

    func testResetCommandClearsEcma94Selection() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 249, 27, 255, 0xA1])),
            [line("\u{00C0}")]
        )
    }

    func testGraphicsRunMarksLineAsGraphic() {
        // ESC 3 starts a 3-column graphic run; the line is graphic-only.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 3, 0x11, 0x22, 0x33])),
            [line("", graphics: true)]
        )
    }

    func testMixedTextAndGraphicsKeepsBothTextAndFlag() {
        // Graphic columns then text on the same line: text is preserved and the
        // line is still flagged as graphic.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(
                Data([27, 3, 0xFF, 0xAA, 0xBB, 0x41])
            ),
            [line("A", graphics: true)]
        )
    }

    func testColumnOverflowWrapsLongTextLines() {
        // 24 characters exactly fill one 166-column line; the 25th wraps onto a
        // second line, matching the raster core's column-advance wrap.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(
                Data(repeating: 0x41, count: 24)
            ).count,
            1
        )
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(
                Data(repeating: 0x41, count: 25)
            ).count,
            2
        )
    }

    func testGraphicsLineCountMatchesFullWidthRun() {
        // A full-width graphic run (ESC 166 + 166 columns) fills exactly one
        // paper line; a trailing line feed advances the cursor without
        // materialising an extra blank line, matching the raster core.
        var data = Data([27, 166])
        data.append(Data(repeating: 0x55, count: 166))
        data.append(0x04)
        let decoded = HP82240PaperTextDecoder.decode(data)
        XCTAssertEqual(decoded, [line("", graphics: true)])
    }
}
