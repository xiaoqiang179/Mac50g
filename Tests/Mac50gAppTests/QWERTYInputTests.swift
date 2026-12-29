import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

final class QWERTYInputTests: XCTestCase {
    func testEveryButtonHasAPhysicalContactAndBothCasesFollowTheKeycaps() throws {
        let strokes = QWERTYInput.strokes
        let keys = QWERTYLayout.rows.joined().filter { $0 != "⇧" }
        XCTAssertEqual(Set(strokes.keys), Set(keys + "abcdefghijklmnopqrstuvwxyz".map(String.init)))
        for descriptor in HP50gKeyboardLayout.rows.joined() {
            guard let letter = descriptor.alpha else { continue }
            XCTAssertEqual(strokes[letter], .init(descriptor.key, alpha: true))
            XCTAssertEqual(strokes[letter.lowercased()], .init(descriptor.key, alpha: true, shift: .left))
        }
        XCTAssertEqual(strokes["RIGHT"], .init(.right))
        XCTAssertEqual(strokes["→"], .init(.zero, alpha: true, shift: .right))
        XCTAssertEqual(strokes[":"], .init(.decimal, alpha: true, shift: .left))
        XCTAssertEqual(strokes["«»"], .init(.add, alpha: false, shift: .right))
    }

    #if DEBUG
    @MainActor
    func testBurstInputOnROMUsesRealModifiersAndProducesTheTypedString() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let session = pair.foreground
        _ = try await pair.screen(background: false, containing: ["{HOME}", "1:", "DEC"])
        // A pending one-shot ALPHA must not convert the opening quote into the letter O.
        try await pair.tap(.alpha, nil)
        let start = pair.nativeTrace.count
        for label in ["\"\"", "Q", "Q", "w", "X", "⌫", "SPC", ":", "_", ",", "#", "→", "=", "<", ">", "ENTER"] {
            session.enqueueUserStroke(try XCTUnwrap(QWERTYInput.strokes[label]))
            if label == "w" {
                // The main keypad can be clicked before the extension finishes its modifier sequence.
                session.setKey(.one, pressed: true)
                session.setKey(.one, pressed: false)
            }
        }
        let sample = try await pair.screen(background: false, containing: ["QQw1"])
        let pixels = try XCTUnwrap(sample.pixels)
        if let directory = ProcessInfo.processInfo.environment["MAC50G_QWERTY_ARTIFACTS"] {
            try LCDImageRenderer.pngData(pixels: pixels, width: 131, height: 80, scale: 6)
                .write(to: URL(fileURLWithPath: directory).appendingPathComponent("qwerty-lcd.png"))
        }
        guard case let .captured(stack) = sample.stack else { return XCTFail("Expected an idle stack") }
        // A string has a five-nibble prologue and five-nibble length followed by low-nibble-first bytes.
        let object = try XCTUnwrap(stack.first)
        let bytes = Array("QQw1 :_,#".utf8) + [UInt8(0x8d)] + Array("=<>".utf8)
        XCTAssertEqual(Array(object.dropFirst(10)), bytes.flatMap { [$0 & 15, $0 >> 4] })
        let trace = Array(pair.nativeTrace.dropFirst(start))
        XCTAssertEqual(trace.count % 2, 0)
        for i in stride(from: 0, to: trace.count - 1, by: 2) {
            XCTAssertTrue(trace[i].pressed && !trace[i + 1].pressed)
            XCTAssertEqual(trace[i].key, trace[i + 1].key)
        }
        XCTAssertEqual(sample.modifiers, 0)
    }
    #endif
}
