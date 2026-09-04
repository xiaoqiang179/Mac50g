import XCTest
@testable import Mac50gHost

final class LCDTextRecognizerTests: XCTestCase {
    // 只做端到端冒烟验证：确认 Vision 管线可运行、空白帧不产生误识别文本。
    // 具体文字识别结果由系统 OCR 决定，不做逐字断言以避免跨系统版本抖动。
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
