import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

#if DEBUG
final class SandboxAlgebraicTests: XCTestCase {
    @MainActor
    func testOnlyConfirmedAlgebraicEntryProducesAnLCDScalar() async throws {
        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let route = try await pair.sandbox.start(for: owner, from: pair.foreground, access: .readWrite)
        _ = try await pair.sandbox.readScreen(on: route, timeout: .seconds(12), coldBoot: true)
        @discardableResult
        func run(_ name: String, _ keys: [HP50gKey], _ value: String? = nil) async throws -> SandboxScreen {
            let result = try await pair.sandbox.run([.keys(keys)], on: route)
            let screen = try XCTUnwrap(result.screen)
            XCTAssertEqual(result.confirmed, keys.map(SandboxGesture.tap))
            XCTAssertEqual(result.algebraicValue, value, "\(name) \(screen.display.text)")
            XCTAssertNil(screen.stack)
            if let path = ProcessInfo.processInfo.environment["MAC50G_SANDBOX_DUMPS"] {
                let file = URL(fileURLWithPath: path).appendingPathComponent("alg-\(name).png")
                try screen.png(scale: 4).write(to: file)
            }
            return screen
        }
        try await run("boot", [.soft6])
        try await run("clear", [.soft6])
        let pending = try await run("pending", [.sine, .leftShift, .space, .divide, .two])
        XCTAssertEqual(pending.display.kind, .entry)
        let result = try await run("result", [.enter], "1")
        XCTAssertEqual(result.display.kind, .algebraic)
        XCTAssertNil(SandboxAlgebraic.value(before: pending, after: result, gesture: .tap(.soft6)))
        XCTAssertNil(SandboxAlgebraic.value(before: pending, after: result, gesture: .chord([.leftShift, .enter])))
        try await run("duplicate", [.enter])
        try await run("sum", [.one, .two, .add, .five, .enter], "17")
        try await run("negative", [.one, .subtract, .one, .two, .enter], "-11")
        try await run("fraction", [.one, .divide, .three, .enter])
        try await run("root", [.squareRoot, .two, .enter])
        try await run("decimal", [.two, .decimal, .one, .add, .three, .decimal, .four, .enter], "5.5")
        try await run("precision", [.one, .decimal, .divide, .three, .enter], ".333333333333")
        try await run("zero", [.zero, .enter], "0")
        try await run("newDraft", [.two, .enter, .three])
        let prompt = try await run("syntax", [.add, .enter])
        XCTAssertEqual(prompt.display.kind, .prompt)
        XCTAssertNil(SandboxAlgebraic.value(before: pending, after: prompt, gesture: .tap(.enter)))

        // The same digit can be the denominator of a fraction or part of a larger expression.
        for offset in [62 * 131 + 128, 64 * 131 + 32, 64 * 131 + 126] {
            var pixels = result.pixels
            pixels[offset] ^= 1
            XCTAssertNil(SandboxAlgebraic.scalar(pixels))
        }
        XCTAssertTrue(pair.nativeTrace.isEmpty)
    }
}
#endif
