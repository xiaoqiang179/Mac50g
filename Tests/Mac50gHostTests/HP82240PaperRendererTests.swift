import Foundation
@testable import Mac50gHost
import XCTest

final class HP82240PaperRendererTests: XCTestCase {
    func testRasterDimensionsUseNativePrinterPixelsAndMargins() throws {
        var paper = HP82240PaperModel()
        try paper.apply(snapshot(
            lineCount: 2,
            columns: Data(repeating: 0, count: 2 * 166)
        ))

        let raster = try HP82240PaperRenderer.makeRaster(
            paper: paper,
            margin: 4
        )

        XCTAssertEqual(raster.width, 174)
        XCTAssertEqual(raster.height, 24)
        XCTAssertEqual(raster.bytesPerRow, 174)
        XCTAssertEqual(raster.grayscalePixels.count, 174 * 24)
    }

    func testRasterPreservesTopToBottomBitOrderAndColumnPosition() throws {
        var columns = Data(repeating: 0, count: 166)
        columns[0] = 0b1000_0001
        columns[165] = 0b0000_0010
        var paper = HP82240PaperModel()
        try paper.apply(snapshot(lineCount: 1, columns: columns))

        let raster = try HP82240PaperRenderer.makeRaster(
            paper: paper,
            margin: 2
        )

        XCTAssertEqual(pixel(raster, x: 2, y: 2), 0)
        XCTAssertEqual(pixel(raster, x: 2, y: 9), 0)
        XCTAssertEqual(pixel(raster, x: 167, y: 3), 0)
        XCTAssertEqual(pixel(raster, x: 2, y: 3), 0xFF)
        XCTAssertEqual(pixel(raster, x: 1, y: 2), 0xFF)
    }

    func testEmptyPaperProducesOneBlankPrinterLine() throws {
        let raster = try HP82240PaperRenderer.makeRaster(
            paper: HP82240PaperModel(),
            margin: 3
        )

        XCTAssertEqual(raster.width, 172)
        XCTAssertEqual(raster.height, 14)
        XCTAssertTrue(raster.grayscalePixels.allSatisfy { $0 == 0xFF })
    }

    func testNegativeMarginIsRejected() {
        XCTAssertThrowsError(
            try HP82240PaperRenderer.makeRaster(
                paper: HP82240PaperModel(),
                margin: -1
            )
        ) { error in
            XCTAssertEqual(
                error as? HP82240PaperRendererError,
                .invalidMargin
            )
        }
    }

    private func pixel(
        _ raster: HP82240PaperRaster,
        x: Int,
        y: Int
    ) -> UInt8 {
        raster.grayscalePixels[y * raster.bytesPerRow + x]
    }

    private func snapshot(
        lineCount: UInt32,
        columns: Data
    ) -> HP82240PrinterSnapshot {
        HP82240PrinterSnapshot(
            generation: 1,
            rawByteCount: 0,
            paperLineCount: lineCount,
            currentLine: lineCount == 0 ? 0 : lineCount - 1,
            currentColumn: 0,
            paperWidth: 166,
            poweredOn: true,
            expanded: false,
            underlined: false,
            ecma94: false,
            escapePending: false,
            graphicsRemaining: 0,
            paperOut: false,
            changedLineStart: 0,
            changedLineCount: lineCount,
            changedColumns: columns,
            rawData: Data(),
            replacesPaper: true,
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
}
