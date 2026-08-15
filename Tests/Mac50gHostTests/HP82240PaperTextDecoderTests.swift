import Foundation
import XCTest
@testable import Mac50gHost

final class HP82240PaperTextDecoderTests: XCTestCase {
    func testEmptyInputProducesNoLines() {
        XCTAssertEqual(HP82240PaperTextDecoder.decode(Data()), [])
    }

    func testPlainAsciiProducesSingleLine() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data("ABC 123".utf8)),
            ["ABC 123"]
        )
    }

    func testLineFeedBytesBreakLines() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x04, 0x42])),
            ["A", "B"]
        )
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x0A, 0x42])),
            ["A", "B"]
        )
    }

    func testTrailingLineFeedDoesNotAddEmptyLine() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x04])),
            ["A"]
        )
    }

    func testInteriorBlankLinesArePreserved() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x04, 0x04, 0x42])),
            ["A", "", "B"]
        )
    }

    func testUnprintableControlBytesAreSkipped() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0x01, 0x02, 0x42])),
            ["AB"]
        )
    }

    func testRoman8HighBytesMapToUnicode() {
        // 0xA1 is À in the HP82240B Roman-8 table.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([0x41, 0xA1])),
            ["A\u{00C0}"]
        )
    }

    func testEcma94SwitchChangesCharacterMapping() {
        // ESC 249 selects ECMA-94; 0xA1 then maps to ¡ (Latin-1) instead of À.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 249, 0xA1])),
            ["\u{00A1}"]
        )
        // ESC 248 switches back to Roman-8.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 249, 27, 248, 0xA1])),
            ["\u{00C0}"]
        )
    }

    func testEcma94XBarAppendsCombiningMacron() {
        // 0x81 in ECMA-94 is x with an overbar: "x" + U+0304.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 249, 0x81])),
            ["x\u{0304}"]
        )
    }

    func testGraphicColumnsAreConsumedWithoutProducingText() {
        // ESC 3 starts a 3-column graphic run, then "A" prints normally.
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(
                Data([27, 3, 0xFF, 0xAA, 0xBB, 0x41])
            ),
            ["A"]
        )
    }

    func testResetCommandClearsEcma94Selection() {
        XCTAssertEqual(
            HP82240PaperTextDecoder.decode(Data([27, 249, 27, 255, 0xA1])),
            ["\u{00C0}"]
        )
    }
}
