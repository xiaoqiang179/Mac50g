import HP82240Core
import XCTest

final class HP82240CoreTests: XCTestCase {
    private func makePrinter(
        file: StaticString = #filePath,
        line: UInt = #line
    ) throws -> OpaquePointer {
        try XCTUnwrap(hp82240_printer_create(), file: file, line: line)
    }

    private func write(
        _ bytes: [UInt8],
        to printer: OpaquePointer,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        var accepted = 0
        let status = bytes.withUnsafeBufferPointer {
            hp82240_printer_write_bytes(
                printer,
                $0.baseAddress,
                $0.count,
                &accepted
            )
        }
        XCTAssertEqual(status, HP82240StatusOK, file: file, line: line)
        XCTAssertEqual(accepted, bytes.count, file: file, line: line)
    }

    private func state(
        of printer: OpaquePointer,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> HP82240PrinterState {
        var state = HP82240PrinterState()
        XCTAssertEqual(
            hp82240_printer_copy_state(printer, &state),
            HP82240StatusOK,
            file: file,
            line: line
        )
        return state
    }

    private func paper(
        of printer: OpaquePointer,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> [UInt8] {
        let printerState = state(of: printer, file: file, line: line)
        let count =
            Int(printerState.paperLineCount) * Int(HP82240PaperWidth)
        var columns = [UInt8](repeating: 0, count: count)
        var required = 0
        let status = columns.withUnsafeMutableBufferPointer {
            hp82240_printer_copy_line_columns(
                printer,
                0,
                printerState.paperLineCount,
                $0.baseAddress,
                $0.count,
                &required
            )
        }
        XCTAssertEqual(status, HP82240StatusOK, file: file, line: line)
        XCTAssertEqual(required, count, file: file, line: line)
        return columns
    }

    private func rawData(
        of printer: OpaquePointer,
        file: StaticString = #filePath,
        line: UInt = #line
    ) -> [UInt8] {
        var bytes = [
            UInt8
        ](repeating: 0, count: hp82240_printer_raw_data_size(printer))
        var required = 0
        let status = bytes.withUnsafeMutableBufferPointer {
            hp82240_printer_copy_raw_data(
                printer,
                $0.baseAddress,
                $0.count,
                &required
            )
        }
        XCTAssertEqual(status, HP82240StatusOK, file: file, line: line)
        XCTAssertEqual(required, bytes.count, file: file, line: line)
        return bytes
    }

    func testInitialStateAndABIContract() throws {
        XCTAssertEqual(MemoryLayout<HP82240PrinterState>.size, 48)
        XCTAssertEqual(MemoryLayout<HP82240PrinterState>.stride, 48)

        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        let initial = state(of: printer)
        XCTAssertEqual(initial.generation, 0)
        XCTAssertEqual(initial.rawByteCount, 0)
        XCTAssertEqual(initial.paperLineCount, 0)
        XCTAssertEqual(initial.currentLine, 0)
        XCTAssertEqual(initial.currentColumn, 0)
        XCTAssertEqual(initial.paperWidth, 166)
        XCTAssertEqual(initial.poweredOn, 1)
        XCTAssertEqual(initial.expanded, 0)
        XCTAssertEqual(initial.underlined, 0)
        XCTAssertEqual(initial.ecma94, 0)
        XCTAssertEqual(initial.escapePending, 0)
        XCTAssertEqual(initial.graphicsRemaining, 0)
        XCTAssertEqual(initial.paperOut, 0)

        XCTAssertEqual(
            hp82240_printer_set_power(printer, 2),
            HP82240StatusInvalidArgument
        )
        XCTAssertEqual(
            hp82240_printer_copy_state(nil, nil),
            HP82240StatusInvalidArgument
        )
    }

    func testRoman8CharacterProducesReferenceColumns() throws {
        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        write([0x41], to: printer)

        let printerState = state(of: printer)
        XCTAssertEqual(printerState.currentColumn, 6)
        XCTAssertEqual(printerState.paperLineCount, 1)
        XCTAssertEqual(printerState.dirtyStartLine, 0)
        XCTAssertEqual(printerState.dirtyLineCount, 1)
        XCTAssertEqual(
            Array(paper(of: printer).prefix(7)),
            [0x7C, 0x12, 0x12, 0x12, 0x7C, 0x00, 0x00]
        )
    }

    func testExpandedUnderlineAndResetCommandsMatchReference() throws {
        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        write(
            [
                0x1B, 251,
                0x1B, 253,
                0x41,
            ],
            to: printer
        )

        var printerState = state(of: printer)
        XCTAssertEqual(printerState.expanded, 1)
        XCTAssertEqual(printerState.underlined, 1)
        XCTAssertEqual(printerState.currentColumn, 12)
        XCTAssertEqual(
            Array(paper(of: printer).prefix(12)),
            [
                0xFC, 0xFC, 0x92, 0x92, 0x92, 0x92,
                0x92, 0x92, 0xFC, 0xFC, 0x80, 0x80,
            ]
        )

        write([0x1B, 255, 0x41], to: printer)
        printerState = state(of: printer)
        XCTAssertEqual(printerState.expanded, 0)
        XCTAssertEqual(printerState.underlined, 0)
        XCTAssertEqual(printerState.ecma94, 0)
        XCTAssertEqual(printerState.currentColumn, 19)
    }

    func testECMA94SelectionUsesDistinctHighCharacterGlyph() throws {
        let roman = try makePrinter()
        let ecma = try makePrinter()
        defer {
            hp82240_printer_destroy(roman)
            hp82240_printer_destroy(ecma)
        }

        write([0x80], to: roman)
        write([0x1B, 249, 0x80], to: ecma)

        XCTAssertEqual(
            Array(paper(of: roman).prefix(6)),
            [0, 0, 0, 0, 0, 0]
        )
        XCTAssertEqual(
            Array(paper(of: ecma).prefix(6)),
            [0x60, 0x50, 0x58, 0x64, 0x42, 0]
        )
        XCTAssertEqual(state(of: ecma).ecma94, 1)
    }

    func testGraphicModeTreatsEscapeAsDataAndHonorsExpansion() throws {
        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        write([0x1B, 3, 0xAA, 0x1B, 0x55], to: printer)
        XCTAssertEqual(
            Array(paper(of: printer).prefix(4)),
            [0xAA, 0x1B, 0x55, 0]
        )
        XCTAssertEqual(state(of: printer).graphicsRemaining, 0)

        write([0x1B, 253, 0x1B, 2, 0x0F, 0xF0], to: printer)
        XCTAssertEqual(
            Array(paper(of: printer)[3..<8]),
            [0x0F, 0x0F, 0xF0, 0xF0, 0]
        )
    }

    func testPartialSequencesCrossBatchesAndReadFailuresDoNotMutate() throws {
        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        write([0x1B], to: printer)
        XCTAssertEqual(state(of: printer).escapePending, 1)
        write([253], to: printer)
        XCTAssertEqual(state(of: printer).expanded, 1)

        write([0x1B, 3, 0xAA], to: printer)
        XCTAssertEqual(state(of: printer).graphicsRemaining, 2)
        write([0xBB, 0xCC], to: printer)
        var printerState = state(of: printer)
        XCTAssertEqual(printerState.graphicsRemaining, 0)
        XCTAssertEqual(
            Array(paper(of: printer).prefix(7)),
            [0xAA, 0xAA, 0xBB, 0xBB, 0xCC, 0xCC, 0]
        )

        let generation = printerState.generation
        var required = 0
        XCTAssertEqual(
            hp82240_printer_copy_line_columns(
                printer,
                0,
                1,
                nil,
                0,
                &required
            ),
            HP82240StatusBufferTooSmall
        )
        XCTAssertEqual(required, Int(HP82240PaperWidth))
        XCTAssertEqual(
            hp82240_printer_replace_raw_data(printer, nil, 1),
            HP82240StatusInvalidArgument
        )
        printerState = state(of: printer)
        XCTAssertEqual(printerState.generation, generation)
        XCTAssertEqual(printerState.graphicsRemaining, 0)
    }

    func testColumnsWrapAt166AndLineFeedUsesSamePipeline() throws {
        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        write(
            [0x1B, 166] + [UInt8](repeating: 1, count: 166),
            to: printer
        )
        var printerState = state(of: printer)
        XCTAssertEqual(printerState.currentLine, 0)
        XCTAssertEqual(printerState.currentColumn, 166)
        XCTAssertEqual(printerState.paperLineCount, 1)

        write([0x20], to: printer)
        printerState = state(of: printer)
        XCTAssertEqual(printerState.currentLine, 1)
        XCTAssertEqual(printerState.currentColumn, 6)
        XCTAssertEqual(printerState.paperLineCount, 2)

        XCTAssertEqual(
            hp82240_printer_advance(printer),
            HP82240StatusOK
        )
        printerState = state(of: printer)
        XCTAssertEqual(printerState.currentLine, 2)
        XCTAssertEqual(printerState.currentColumn, 0)
        XCTAssertEqual(rawData(of: printer).last, 0x04)
    }

    func testClearPreservesModesAndPowerCycleResetsThem() throws {
        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        write([0x1B, 253, 0x1B, 251, 0x41], to: printer)
        XCTAssertEqual(
            hp82240_printer_clear(printer),
            HP82240StatusOK
        )
        var printerState = state(of: printer)
        XCTAssertEqual(printerState.rawByteCount, 0)
        XCTAssertEqual(printerState.paperLineCount, 0)
        XCTAssertEqual(printerState.expanded, 1)
        XCTAssertEqual(printerState.underlined, 1)

        XCTAssertEqual(
            hp82240_printer_set_power(printer, 0),
            HP82240StatusOK
        )
        var accepted = 99
        var value: UInt8 = 0x42
        XCTAssertEqual(
            hp82240_printer_write_bytes(printer, &value, 1, &accepted),
            HP82240StatusOK
        )
        XCTAssertEqual(accepted, 0)
        XCTAssertEqual(hp82240_printer_raw_data_size(printer), 0)

        XCTAssertEqual(
            hp82240_printer_set_power(printer, 1),
            HP82240StatusOK
        )
        printerState = state(of: printer)
        XCTAssertEqual(printerState.expanded, 0)
        XCTAssertEqual(printerState.underlined, 0)
        XCTAssertEqual(printerState.ecma94, 0)
    }

    func testRawDataReplayRebuildsIdenticalStateAndRaster() throws {
        let source = try makePrinter()
        let replay = try makePrinter()
        defer {
            hp82240_printer_destroy(source)
            hp82240_printer_destroy(replay)
        }

        let bytes: [UInt8] = [
            0x41, 0x04,
            0x1B, 249, 0x80,
            0x1B, 2, 0xAA, 0x55,
        ]
        write(bytes, to: source)
        XCTAssertEqual(rawData(of: source), bytes)

        XCTAssertEqual(
            bytes.withUnsafeBufferPointer {
                hp82240_printer_replace_raw_data(
                    replay,
                    $0.baseAddress,
                    $0.count
                )
            },
            HP82240StatusOK
        )

        let sourceState = state(of: source)
        let replayState = state(of: replay)
        XCTAssertEqual(
            replayState.rawByteCount,
            sourceState.rawByteCount
        )
        XCTAssertEqual(
            replayState.paperLineCount,
            sourceState.paperLineCount
        )
        XCTAssertEqual(replayState.currentLine, sourceState.currentLine)
        XCTAssertEqual(
            replayState.currentColumn,
            sourceState.currentColumn
        )
        XCTAssertEqual(replayState.ecma94, sourceState.ecma94)
        XCTAssertEqual(
            replayState.graphicsRemaining,
            sourceState.graphicsRemaining
        )
        XCTAssertEqual(paper(of: replay), paper(of: source))

        var required = 0
        XCTAssertEqual(
            hp82240_printer_copy_raw_data(replay, nil, 0, &required),
            HP82240StatusBufferTooSmall
        )
        XCTAssertEqual(required, bytes.count)
    }

    func testSelftestIsFiniteAndOnlyCommandBytesAreRawData() throws {
        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        write([0x1B, 254], to: printer)

        let printerState = state(of: printer)
        XCTAssertGreaterThan(printerState.paperLineCount, 0)
        XCTAssertEqual(printerState.expanded, 0)
        XCTAssertEqual(printerState.underlined, 0)
        XCTAssertEqual(printerState.ecma94, 0)
        XCTAssertEqual(rawData(of: printer), [0x1B, 254])
    }

    func testPaperOutStopsRasterGrowthButKeepsRawData() throws {
        let printer = try makePrinter()
        defer { hp82240_printer_destroy(printer) }

        let lineFeeds = [
            UInt8
        ](repeating: 0x04, count: Int(HP82240MaximumLineCount) + 1)
        write(lineFeeds, to: printer)

        let printerState = state(of: printer)
        XCTAssertEqual(
            printerState.paperLineCount,
            UInt32(HP82240MaximumLineCount)
        )
        XCTAssertEqual(
            printerState.currentLine,
            UInt32(HP82240MaximumLineCount)
        )
        XCTAssertEqual(printerState.paperOut, 1)
        XCTAssertEqual(
            printerState.rawByteCount,
            UInt64(lineFeeds.count)
        )
    }
}
