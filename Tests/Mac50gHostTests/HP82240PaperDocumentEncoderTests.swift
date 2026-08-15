import CoreGraphics
import Foundation
import ImageIO
@testable import Mac50gHost
import XCTest

final class HP82240PaperDocumentEncoderTests: XCTestCase {
    func testPaperModelReplaysRawPrinterBytes() throws {
        let paper = try HP82240PaperModel(rawData: Data([0x41]))

        XCTAssertEqual(paper.lineCount, 1)
        XCTAssertEqual(
            Array(paper.columns.prefix(7)),
            [0x7C, 0x12, 0x12, 0x12, 0x7C, 0x00, 0x00]
        )
    }

    func testPNGUsesNativePaperDimensions() throws {
        let paper = try makePaper(lineCount: 2)

        let data = try HP82240PaperDocumentEncoder.makePNGData(paper: paper)
        let source = CGImageSourceCreateWithData(data as CFData, nil)
        let image = source.flatMap {
            CGImageSourceCreateImageAtIndex($0, 0, nil)
        }

        XCTAssertEqual(data.prefix(8), Data([137, 80, 78, 71, 13, 10, 26, 10]))
        XCTAssertEqual(image?.width, 182)
        XCTAssertEqual(image?.height, 32)
    }

    func testPDFPaginatesLongPaperAtStableLetterSize() throws {
        let paper = try makePaper(lineCount: 100)

        let data = try HP82240PaperDocumentEncoder.makePDFData(paper: paper)
        let provider = CGDataProvider(data: data as CFData)
        let document = provider.flatMap(CGPDFDocument.init)

        XCTAssertEqual(String(data: data.prefix(4), encoding: .ascii), "%PDF")
        XCTAssertEqual(document?.numberOfPages, 3)
        XCTAssertEqual(document?.page(at: 1)?.getBoxRect(.mediaBox).width, 612)
        XCTAssertEqual(document?.page(at: 1)?.getBoxRect(.mediaBox).height, 792)
    }

    func testInvalidPDFLayoutIsRejected() throws {
        let paper = try makePaper(lineCount: 1)

        XCTAssertThrowsError(
            try HP82240PaperDocumentEncoder.makePDFData(
                paper: paper,
                pageSize: CGSize(width: 50, height: 50),
                pageMargin: 30
            )
        ) { error in
            XCTAssertEqual(
                error as? HP82240PaperDocumentEncoderError,
                .invalidPageLayout
            )
        }
    }

    private func makePaper(lineCount: UInt32) throws -> HP82240PaperModel {
        var paper = HP82240PaperModel()
        try paper.apply(HP82240PrinterSnapshot(
            generation: 1,
            rawByteCount: 0,
            paperLineCount: lineCount,
            currentLine: lineCount - 1,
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
            changedColumns: Data(
                repeating: 0x55,
                count: Int(lineCount) * 166
            ),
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
        ))
        return paper
    }
}
