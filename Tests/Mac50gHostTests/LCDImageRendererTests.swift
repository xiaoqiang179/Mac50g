import CoreGraphics
import ImageIO
import XCTest
@testable import Mac50gHost

final class LCDImageRendererTests: XCTestCase {
    func testMakeImageScalesNearestNeighbour() throws {
        let image = try LCDImageRenderer.makeImage(
            pixels: [1, 0, 0, 1],
            width: 2,
            height: 2,
            scale: 2
        )
        XCTAssertEqual(image.width, 4)
        XCTAssertEqual(image.height, 4)
    }

    func testPNGDataRoundTripsWithScaledDimensions() throws {
        let data = try LCDImageRenderer.pngData(
            pixels: [0, 1, 1, 0],
            width: 2,
            height: 2,
            scale: 3
        )
        let source = try XCTUnwrap(
            CGImageSourceCreateWithData(data as CFData, nil))
        let image = try XCTUnwrap(
            CGImageSourceCreateImageAtIndex(source, 0, nil))
        XCTAssertEqual(image.width, 6)
        XCTAssertEqual(image.height, 6)
    }

    func testRejectsInvalidPixelValue() {
        XCTAssertThrowsError(
            try LCDImageRenderer.makeImage(
                pixels: [0, 2],
                width: 1,
                height: 2
            )
        ) { error in
            XCTAssertEqual(
                error as? LCDImageRendererError,
                .invalidPixelValue
            )
        }
    }

    func testRejectsMismatchedDimensions() {
        XCTAssertThrowsError(
            try LCDImageRenderer.makeImage(
                pixels: [0, 1, 0],
                width: 2,
                height: 2
            )
        ) { error in
            XCTAssertEqual(
                error as? LCDImageRendererError,
                .invalidDimensions
            )
        }
    }

    func testRejectsNonPositiveScale() {
        XCTAssertThrowsError(
            try LCDImageRenderer.makeImage(
                pixels: [0],
                width: 1,
                height: 1,
                scale: 0
            )
        ) { error in
            XCTAssertEqual(
                error as? LCDImageRendererError,
                .invalidDimensions
            )
        }
    }
}
