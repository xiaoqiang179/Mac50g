import XCTest
@testable import Mac50gHost

final class HP50gLCDRecognitionTests: XCTestCase {
    private var pixels = [UInt8](repeating: 0, count: 131 * 80)

    private func fill(_ xs: Range<Int>, _ ys: Range<Int>) {
        for y in ys { for x in xs { pixels[y * 131 + x] = 1 } }
    }

    private func draw(_ text: String, x: Int, y: Int, mini: Bool = false, inverted: Bool = false) {
        let step = mini ? 4 : 6
        for (index, code) in text.utf8.enumerated() {
            let rows = mini ? HP50gSystemFontData.miniGlyphs[Int(code)] : HP50gSystemFontData.glyphs[8]![Int(code)]
            for (dy, row) in rows.enumerated() {
                for dx in 0..<step where x + index * step + dx < 131 {
                    pixels[(y + dy) * 131 + x + index * step + dx] = ((row >> dx) & 1) ^ (inverted ? 1 : 0)
                }
            }
        }
    }

    func testEveryRightAlignedDigitAndFirstRowOfMixedSizeForm() {
        for i in 0...9 {
            let text = "102\(i)"
            draw(text, x: 108, y: 9)
            draw("A:", x: 78, y: 10, mini: true)
            let result = HP50gLCDRecognition.recognize(pixels: pixels)
            XCTAssertEqual(result.text, "A: " + text)
            XCTAssertEqual(result.elements.first { $0.text == text }?.bounds,
                           .init(x: 108, y: 9, width: 23, height: 8))
        }
    }

    func testRealMixedSizeNegativeField() throws {
        // Cropped real ROM glyphs retain the comma descender, minus sign, and highlight edge.
        let rows = [
            "...................#######################################################",
            "...................########...##########..###...##.....#########.#####..##",
            ".##..#.#.###.......#######.###.########.####.###.#####.########..####.####",
            ".#.#.###..#...#....###########.#######.#########.####.##########.###.#####",
            ".##..###..#........#.....##...########....###...####.###########.###....##",
            ".#...#.#..#...#....###########.##..###.###.#####.##.############.###.###.#",
            ".#...#.#..#........#######.###.##..###.###.#.###.##.#####..#####.###.###.#",
            "...................########...####.####...###...###.#####..####...###...##",
            "...................##############.########################################"
        ]
        for (y, row) in rows.enumerated() {
            for (x, dot) in row.enumerated() where dot == "#" { pixels[(26 + y) * 131 + x] = 1 }
        }
        let result = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertEqual(result.text, "PMT: -3,637.16")
        let value = try XCTUnwrap(result.elements.first { $0.selected == true })
        XCTAssertEqual(value.text, "-3,637.16")
        XCTAssertTrue(value.inverted)
        XCTAssertEqual(value.bounds, .init(x: 20, y: 27, width: 54, height: 8))
        XCTAssertEqual(value.selectionBounds, .init(x: 19, y: 26, width: 55, height: 9))
        XCTAssertTrue(result.unrecognizedRegions.isEmpty)
    }

    func testNarrowParenthesesAroundRightAlignedNegativeNumber() {
        // The lower half of the two-column left parenthesis can match a lowercase l. The right one ends at the screen edge.
        draw("X:", x: 90, y: 48)
        draw("-125", x: 105, y: 48)
        for (dy, dx) in [1, 0, 0, 0, 0, 0, 1].enumerated() {
            pixels[(48 + dy) * 131 + 102 + dx] = 1
            pixels[(48 + dy) * 131 + 130 - dx] = 1
        }
        let screen = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertEqual(screen.text, "X:(-125)")
        XCTAssertTrue(screen.unrecognizedRegions.isEmpty)
    }

    func testSparseSoftKeysKeepTheirPositionsAndPolarity() {
        // Only the outer two slots have dark backgrounds in the ROM boot prompt.
        let rows = [
            "#####################.........................................................................................#####################",
            "#####.#.#...##..#####.........................................................................................#######.##.#...######",
            "#####.#.#.###.#######.........................................................................................#######..#.#.#.######",
            "######.##...##.######.........................................................................................#######....#.#.######",
            "######.##.#####.#####.........................................................................................#######.#..#.#.######",
            "######.##...#..######.........................................................................................#######.##.#...######",
            "#####################.........................................................................................#####################"
        ]
        for (y, row) in rows.enumerated() {
            for (x, dot) in row.enumerated() where dot == "#" { pixels[(73 + y) * 131 + x] = 1 }
        }
        let screen = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertEqual(screen.text, "F1: YES | F2: [空] | F3: [空] | F4: [空] | F5: [空] | F6: NO")
        XCTAssertEqual(screen.elements.map(\.inverted), [true, false, false, false, false, true])
        XCTAssertFalse(screen.elements.contains { $0.selected == true })
        XCTAssertEqual(screen.elements.last?.bounds, .init(x: 110, y: 73, width: 21, height: 7))
    }

    func testFullWidthReverseVideoAndCursorAreDistinct() {
        fill(0..<131, 22..<28)
        draw("ONE TWO", x: 4, y: 22, mini: true, inverted: true)
        draw("B", x: 4, y: 29, mini: true)
        let list = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertEqual(list.elements.filter { $0.selected == true }.map(\.text), ["ONE TWO"])
        pixels = [UInt8](repeating: 0, count: 131 * 80)
        draw("XY", x: 4, y: 64)
        draw("Z", x: 16, y: 64, inverted: true)
        let edit = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertFalse(edit.elements.contains { $0.selected == true })
    }

    func testSelectionMovesWithPixelsAndMenuIsNotSelection() {
        for slot in 0..<6 { fill((slot * 22)..<(slot * 22 + 21), 73..<80) }
        draw("OK", x: 116, y: 74, mini: true, inverted: true)
        for choice in [18, 31] {
            for y in [18, 31] {
                let selected = y == choice
                if selected { fill(33..<72, (y - 1)..<(y + 8)) }
                else { for row in (y - 1)..<(y + 8) { for x in 33..<72 { pixels[row * 131 + x] = 0 } } }
                draw("Z:", x: 7, y: y + 1, mini: true)
                draw("-27.5", x: 34, y: y, inverted: selected)
            }
            let result = HP50gLCDRecognition.recognize(pixels: pixels)
            XCTAssertEqual(result.elements.filter { $0.selected == true }.map(\.bounds.y), [choice])
            XCTAssertEqual(result.elements.compactMap(\.key), (1...6).map { "soft\($0)" })
            XCTAssertEqual(result.elements.last?.text, "OK")
            XCTAssertEqual(result.elements.last?.inverted, true)
            XCTAssertEqual(result.elements.last?.selected, false)
            XCTAssertEqual(result.mainRegionUnrecognizedRatio, 0)
        }
    }

    func testPanelTakesPrecedenceOverInvertedBackground() {
        fill(6..<55, 8..<15)
        draw("VALUE", x: 7, y: 9, mini: true, inverted: true)
        fill(22..<93, 31..<38)
        draw("NEXT", x: 23, y: 32, mini: true, inverted: true)
        draw("LAST", x: 23, y: 39, mini: true)
        let ambiguous = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertEqual(ambiguous.elements.filter { $0.inverted && $0.selected == nil }.count, 2)
        fill(20..<95, 29..<30)
        fill(20..<95, 46..<47)
        fill(20..<21, 29..<47)
        fill(94..<95, 29..<47)
        let popup = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertEqual(popup.elements.filter { $0.selected == true }.map(\.text), ["NEXT"])
    }

    func testNoInventedTextForUnmatchedInkAndInvalidFrames() {
        fill(12..<22, 20..<60)
        let screen = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertTrue(screen.elements.isEmpty)
        XCTAssertEqual(screen.unrecognizedRegions, [.init(x: 12, y: 20, width: 10, height: 40)])
        XCTAssertEqual(screen.mainRegionUnrecognizedRatio, 1)
        XCTAssertTrue(HP50gLCDRecognition.recognize(pixels: [1]).elements.isEmpty)
        XCTAssertTrue(HP50gGlyphMatcher.recognizeDisplay(pixels: [1]).isEmpty)
    }
}
