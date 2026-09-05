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

    private func placeMiniFont(
        code: Int,
        at x: Int,
        _ y: Int,
        in frame: inout [UInt8]
    ) {
        let glyph = HP50gSystemFontData.miniGlyphs[code]
        for row in 0..<6 {
            for column in 0..<4 where (glyph[row] >> column) & 1 == 1 {
                frame[(y + row) * width + x + column] = 1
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

    func testRecognizesType27MiniFontInHeaderRegion() {
        var frame = blankFrame()
        for (index, code) in Array("RAD".utf8).enumerated() {
            placeMiniFont(code: Int(code), at: index * 4, 2, in: &frame)
        }
        XCTAssertEqual(
            HP50gGlyphMatcher.renderText(from: HP50gGlyphMatcher.headerMatches(
                pixels: frame)),
            "RAD"
        )
    }

    func testRealROMHeaderPixelsMatchMiniFontBitForBit() {
        // 来自真实 2.15 ROM 的 hpemu48_legacy_copy_lcd_frame；只保留 header 的 72 列。
        let observedRows = [
            "##...#..##......#.#.#.#.###.....#.#.###.#.#....###...........#..#.#..#..",
            "#.#.#.#.#.#.....#.#.#.#...#.....#.#.#...#.#....##.#.###......#..#.#..#..",
            "##..###.#.#......#...#...#......###.##...#.....###...............#......",
            "#.#.#.#.#.#.....#.#..#..#.......#.#.#...#.#....##.#.###.........#.#.....",
            "#.#.#.#.##......#.#..#..###.....#.#.###.#.#....##.#.............#.#.....",
            "........................................................................",
            ".##.#.#..#..#.#.###.##..................................................",
            ".#..#.#.#.#.###.#....#..................................................",
            "#...###.#.#.###.##....#.................................................",
            ".#..#.#.#.#.#.#.#....#..................................................",
            ".##.#.#..#..#.#.###.##.................................................."
        ]
        var frame = blankFrame()
        for (row, pixels) in observedRows.enumerated() {
            for (column, pixel) in pixels.enumerated() where pixel == "#" {
                frame[(2 + row) * width + column] = 1
            }
        }
        XCTAssertEqual(
            HP50gGlyphMatcher.recognizeDisplay(pixels: frame),
            "RAD XYZ HEX R= 'X'\n{HOME}"
        )
    }

    func testDisplayRecognitionCombinesHeaderAndMainArea() {
        var frame = blankFrame()
        placeMiniFont(code: 0x41, at: 0, 2, in: &frame)
        place(code: 0x37, at: 0, 16, in: &frame)
        XCTAssertEqual(
            HP50gGlyphMatcher.recognizeDisplay(pixels: frame),
            "A\n7"
        )
    }

    func testRealROMInvertedMenuPixelsMatchMiniFontBitForBit() {
        // 同一真实 2.15 ROM LCD dump 的完整 y=73...79 菜单区。
        let observedRows = [
            "#####################.#####################.#####################.#####################.#####################.#####################",
            "###...#..##...#...###.###.#.#...#...#.#.###.#####..###..#.#######.####..#...##.##.#####.#..##.#.#..###..#...#.##..#.###...##.##..##",
            "###.###.#.##.###.####.###.#.##.##.###.#.###.#####.#.#.###.#######.###.####.##.#.#..####.#.#.#.#.#.#.#.###.###.#.###.###.###.#.#.#.#",
            "###..##.#.##.###.####.###.#.##.##..##...###.#####..##.###.#######.####.###.##.#.#...###.#..##.#.#..##.#.#..##.#.###.###..##...#..##",
            "###.###.#.##.###.####.####.###.##.###...###.#####.#.#.###.#######.#####.##.##.#.#..####.#.###.#.#.#.#.#.#.###.#.###.###.###.#.#.#.#",
            "###...#..##...##.####.####.##...#...#.#.###.#####.#.##..#...#####.###..###.###.##.#####.#.###...#.#.##..#...#.##..#...#...#.#.#.#.#",
            "#####################.#####################.#####################.#####################.#####################.#####################"
        ]
        var frame = blankFrame()
        for (row, pixels) in observedRows.enumerated() {
            for (column, pixel) in pixels.enumerated() where pixel == "#" {
                frame[(73 + row) * width + column] = 1
            }
        }
        XCTAssertEqual(
            HP50gGlyphMatcher.renderText(from: HP50gGlyphMatcher.menuMatches(
                pixels: frame)),
            "EDIT VIEW RCL STO► PURGE CLEAR"
        )
        XCTAssertEqual(
            HP50gGlyphMatcher.recognizeDisplay(pixels: frame),
            "F1: EDIT | F2: VIEW | F3: RCL | F4: STO► | F5: PURGE | F6: CLEAR"
        )
    }

    func testSoftKeysPreserveEmptySlots() {
        for occupied in [[], [1], [0, 2, 5]] as [[Int]] {
            var frame = blankFrame()
            for row in 73..<80 {
                for slot in 0..<6 {
                    for column in (slot * 22)..<(slot * 22 + 21) {
                        frame[row * width + column] = 1
                    }
                }
            }
            for slot in occupied {
                let glyph = HP50gSystemFontData.miniGlyphs[0x41]
                for row in 0..<6 {
                    for column in 0..<4 where (glyph[row] >> column) & 1 == 1 {
                        frame[(74 + row) * width + slot * 22 + 3 + column] = 0
                    }
                }
            }
            let expected = (0..<6).map {
                "F\($0 + 1): \(occupied.contains($0) ? "A" : "[空]")"
            }.joined(separator: " | ")
            XCTAssertEqual(HP50gGlyphMatcher.recognizeDisplay(pixels: frame), expected)
        }
        XCTAssertEqual(HP50gGlyphMatcher.recognizeDisplay(pixels: blankFrame()), "")
    }

    func testMenuMatcherRequiresCompleteSoftKeyFrame() {
        var frame = blankFrame()
        for row in 74...79 {
            for column in 0..<21 {
                frame[row * width + column] = 1
            }
        }
        let glyph = HP50gSystemFontData.miniGlyphs[0x45]
        for row in 0..<6 {
            for column in 0..<4 where (glyph[row] >> column) & 1 == 1 {
                frame[(74 + row) * width + 3 + column] = 0
            }
        }
        XCTAssertTrue(HP50gGlyphMatcher.menuMatches(pixels: frame).isEmpty)
    }

    func testRecognizesInvertedSelectedMenuItemInMainArea() {
        // 反色选中项：主显示区 y=20..<26 整行黑底、白字 MiniFont "EDIT"，
        // 模拟列表菜单中被高亮选中的条目（正色匹配会漏掉）。
        var frame = blankFrame()
        let bandTop = 20
        for row in 0..<6 {
            for column in 0..<width {
                frame[(bandTop + row) * width + column] = 1
            }
        }
        for (index, code) in Array("EDIT".utf8).enumerated() {
            let glyph = HP50gSystemFontData.miniGlyphs[Int(code)]
            for row in 0..<6 {
                for column in 0..<4 where (glyph[row] >> column) & 1 == 1 {
                    frame[(bandTop + row) * width + index * 4 + column] = 0
                }
            }
        }
        XCTAssertEqual(
            HP50gGlyphMatcher.recognizeDisplay(pixels: frame),
            "EDIT"
        )
    }

    func testInvertedMatchingDoesNotFakeNormalTextAsInverted() {
        // 普通黑字白底正文不应被反相匹配误读；反相匹配只应作用于黑底行段。
        var frame = blankFrame()
        place(code: 0x37, at: 0, 16, in: &frame)  // '7'（正常黑字）
        XCTAssertEqual(
            HP50gGlyphMatcher.recognizeDisplay(pixels: frame),
            "7"
        )
    }
}
