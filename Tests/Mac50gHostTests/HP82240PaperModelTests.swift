import Foundation
import XCTest
@testable import Mac50gHost

final class HP82240PaperModelTests: XCTestCase {
    private func snapshot(
        lineCount: UInt32,
        changedStart: UInt32,
        changedCount: UInt32,
        changedColumns: Data,
        replacesPaper: Bool,
        width: UInt16 = 166,
        rawData: Data = Data()
    ) -> HP82240PrinterSnapshot {
        HP82240PrinterSnapshot(
            generation: 1,
            rawByteCount: 0,
            paperLineCount: lineCount,
            currentLine: lineCount,
            currentColumn: 0,
            paperWidth: width,
            poweredOn: true,
            expanded: false,
            underlined: false,
            ecma94: false,
            escapePending: false,
            graphicsRemaining: 0,
            paperOut: false,
            changedLineStart: changedStart,
            changedLineCount: changedCount,
            changedColumns: changedColumns,
            rawData: rawData,
            replacesPaper: replacesPaper,
            transportQueuedByteCount: 0,
            transportDroppedByteCount: 0,
            serialQueuedByteCount: 0,
            serialDroppedByteCount: 0,
            correctedByteCount: 0,
            errorByteCount: 0,
            lastInputCycle: 0,
            failureCode: nil
        )
    }

    func testFullReplacementAndIncrementalRowsMergeDeterministically()
        throws {
        var model = HP82240PaperModel()
        let first = Data((0..<(2 * 166)).map(UInt8.init(truncatingIfNeeded:)))
        try model.apply(snapshot(
            lineCount: 2,
            changedStart: 0,
            changedCount: 2,
            changedColumns: first,
            replacesPaper: true
        ))

        let changed = Data(repeating: 0xA5, count: 166)
        try model.apply(snapshot(
            lineCount: 2,
            changedStart: 1,
            changedCount: 1,
            changedColumns: changed,
            replacesPaper: false
        ))

        XCTAssertEqual(model.lineCount, 2)
        XCTAssertEqual(model.columns.count, 332)
        XCTAssertEqual(model.columns.prefix(166), first.prefix(166))
        XCTAssertEqual(model.columns.suffix(166), changed)
    }

    func testIncrementalGrowthAddsBlankPaperWithoutLosingOldRows()
        throws {
        var model = HP82240PaperModel()
        let first = Data(repeating: 0x7E, count: 166)
        try model.apply(snapshot(
            lineCount: 1,
            changedStart: 0,
            changedCount: 1,
            changedColumns: first,
            replacesPaper: true
        ))
        try model.apply(snapshot(
            lineCount: 3,
            changedStart: 0,
            changedCount: 0,
            changedColumns: Data(),
            replacesPaper: false
        ))

        XCTAssertEqual(model.lineCount, 3)
        XCTAssertEqual(model.columns.prefix(166), first)
        XCTAssertEqual(
            model.columns.suffix(2 * 166),
            Data(count: 2 * 166)
        )
    }

    func testApplyStoresRawDataForTextDecoding() throws {
        var model = HP82240PaperModel()
        let rawData = Data([0x41, 0x04, 0x42])
        try model.apply(snapshot(
            lineCount: 2,
            changedStart: 0,
            changedCount: 2,
            changedColumns: Data(count: 2 * 166),
            replacesPaper: true,
            rawData: rawData
        ))

        XCTAssertEqual(model.rawData, rawData)
    }

    func testInitStoresRawDataForTextDecoding() throws {
        let rawData = Data([0x41, 0x04, 0x42])
        let model = try HP82240PaperModel(rawData: rawData)
        XCTAssertEqual(model.rawData, rawData)
        XCTAssertEqual(model.lineCount, 2)
    }

    func testMalformedSnapshotDoesNotMutateExistingPaper() throws {
        var model = HP82240PaperModel()
        try model.apply(snapshot(
            lineCount: 1,
            changedStart: 0,
            changedCount: 1,
            changedColumns: Data(repeating: 1, count: 166),
            replacesPaper: true
        ))
        let original = model

        XCTAssertThrowsError(try model.apply(snapshot(
            lineCount: 1,
            changedStart: 0,
            changedCount: 1,
            changedColumns: Data(repeating: 2, count: 165),
            replacesPaper: false
        ))) {
            XCTAssertEqual(
                $0 as? HP82240PaperModelError,
                .invalidChangedByteCount(expected: 166, actual: 165)
            )
        }
        XCTAssertEqual(model, original)

        XCTAssertThrowsError(try model.apply(snapshot(
            lineCount: 0,
            changedStart: 0,
            changedCount: 0,
            changedColumns: Data(),
            replacesPaper: false
        ))) {
            XCTAssertEqual(
                $0 as? HP82240PaperModelError,
                .nonReplacementShrink
            )
        }
        XCTAssertEqual(model, original)
    }
}
