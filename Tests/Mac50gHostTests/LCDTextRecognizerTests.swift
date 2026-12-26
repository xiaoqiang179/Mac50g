import XCTest
@testable import Mac50gHost

final class LCDTextRecognizerTests: XCTestCase {
    // Smoke-test the Vision pipeline end to end and check that blank frames produce no spurious text.
    // OCR varies across OS releases, so avoid exact character assertions.
    func testRecognizesBlankFrameWithoutObservations() throws {
        let pixels = [UInt8](repeating: 0, count: 32 * 16)
        let result = try LCDTextRecognizer.recognize(
            pixels: pixels,
            width: 32,
            height: 16,
            scale: 1
        )
        XCTAssertEqual(result.text, "")
        XCTAssertEqual(result.averageConfidence, 0)
    }
}
