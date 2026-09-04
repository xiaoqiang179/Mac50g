import XCTest
@testable import Mac50gHost

final class LCDFrameDumpTests: XCTestCase {
    func testEncodesReadableTextWithMetadata() throws {
        let data = try LCDFrameDump.encode(
            pixels: [0, 1, 1, 0, 1, 0],
            width: 3,
            height: 2,
            contrast: 17,
            displayOn: true,
            annunciators: 0x21,
            publicationSequence: 42,
            format: .text
        )

        XCTAssertEqual(
            String(decoding: data, as: UTF8.self),
            """
            MAC50G-LCD-DUMP 1
            width=3
            height=2
            contrast=17
            display-on=1
            annunciators=0x21
            publication-sequence=42
            pixel-encoding=0:off,1:on
            .##
            .#.

            """
        )
    }

    func testEncodesTextBitmapWithoutMetadata() throws {
        let bitmap = try LCDFrameDump.textBitmap(
            pixels: [0, 1, 1, 0, 1, 0],
            width: 3,
            height: 2
        )
        XCTAssertEqual(bitmap, ".##\n.#.\n")
    }

    func testTextBitmapRejectsMismatchedDimensions() {
        XCTAssertThrowsError(
            try LCDFrameDump.textBitmap(
                pixels: [0, 1, 0],
                width: 2,
                height: 2
            )
        ) { error in
            XCTAssertEqual(
                error as? LCDFrameDumpError,
                .invalidDimensions(width: 2, height: 2, pixelCount: 3)
            )
        }
    }

    func testEncodesPortableBitmap() throws {
        let data = try LCDFrameDump.encode(
            pixels: [0, 1, 1, 0],
            width: 2,
            height: 2,
            contrast: 9,
            displayOn: true,
            annunciators: 0x02,
            publicationSequence: 7,
            format: .portableBitmap
        )

        XCTAssertEqual(
            String(decoding: data, as: UTF8.self),
            """
            P1
            # Mac50g LCD contrast=9 displayOn=1 annunciators=0x02 sequence=7
            2 2
            0 1
            1 0

            """
        )
    }

    func testRejectsMismatchedDimensions() {
        XCTAssertThrowsError(
            try LCDFrameDump.encode(
                pixels: [0, 1, 0],
                width: 2,
                height: 2,
                contrast: 0,
                displayOn: false,
                annunciators: 0,
                publicationSequence: 0,
                format: .text
            )
        ) { error in
            XCTAssertEqual(
                error as? LCDFrameDumpError,
                .invalidDimensions(width: 2, height: 2, pixelCount: 3)
            )
        }
    }

    func testSelectsKnownExtensionsAndRejectsUnknownExtension() throws {
        switch try LCDFrameDumpFormat(pathExtension: "PBM") {
        case .portableBitmap: break
        case .text: XCTFail("Expected PBM output")
        }
        switch try LCDFrameDumpFormat(pathExtension: "txt") {
        case .text: break
        case .portableBitmap: XCTFail("Expected text output")
        }
        XCTAssertThrowsError(try LCDFrameDumpFormat(pathExtension: "png")) {
            XCTAssertEqual(
                $0 as? LCDFrameDumpError,
                .unsupportedExtension("png")
            )
        }
    }

    func testRejectsNonBinaryPixelValue() {
        XCTAssertThrowsError(
            try LCDFrameDump.encode(
                pixels: [0, 2],
                width: 2,
                height: 1,
                contrast: 0,
                displayOn: false,
                annunciators: 0,
                publicationSequence: 0,
                format: .text
            )
        ) { error in
            XCTAssertEqual(error as? LCDFrameDumpError, .invalidPixelValue)
        }
    }
}
