import Foundation
@testable import Mac50gHost
import XCTest

final class PrinterStateStoreTests: XCTestCase {
    func testMissingRollLoadsAsNilAndSaveRoundTripsRawBytes() throws {
        let directory = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = try PrinterStateStore(directoryURL: directory)
        let rawData = Data([0x1B, 0xFD, 0x41, 0x04, 0x00, 0xFF])

        XCTAssertNil(try store.loadRawData())
        try store.save(rawData: rawData)

        XCTAssertEqual(try store.loadRawData(), rawData)
        XCTAssertEqual(
            try Data(contentsOf: store.activeRollURL),
            rawData,
            "The automatic roll must remain a byte-for-byte compatible .bin file."
        )
    }

    func testEmptyRollIsPreservedInsteadOfTreatedAsMissing() throws {
        let directory = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = try PrinterStateStore(directoryURL: directory)

        try store.save(rawData: Data())

        XCTAssertEqual(try store.loadRawData(), Data())
    }

    func testReadFailureDoesNotReplaceTheExistingFile() throws {
        let directory = temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = try PrinterStateStore(directoryURL: directory)
        try FileManager.default.createDirectory(
            at: store.activeRollURL,
            withIntermediateDirectories: true
        )

        XCTAssertThrowsError(try store.loadRawData())
        XCTAssertTrue(
            FileManager.default.fileExists(atPath: store.activeRollURL.path)
        )
    }

    private func temporaryDirectory() -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
    }
}
