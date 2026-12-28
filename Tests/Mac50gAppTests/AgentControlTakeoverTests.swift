#if DEBUG
import Foundation
import Mac50gHost
import XCTest
@testable import Mac50g

final class AgentControlTakeoverTests: XCTestCase {
    @MainActor func testTakeoverDrainsHeldChordAndQueuedTapsBeforeFirstManualKey() async throws {
        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        _ = try await pair.screen(background: false, containing: ["{HOME}", "1:", "F6: CLEAR"])
        let offset = pair.nativeTrace.count
        let released = expectation(description: "Worker confirmed release")
        let handler = CalculatorControlHandler(host: pair.foreground, controlFeedback: { phase in
            if phase == .idle { released.fulfill() }
        })
        let service = CalculatorControlService(handler: handler)
        let task = UUID()
        XCTAssertTrue(service.beginControlTask(task))
        func call(_ method: String, _ params: [String: ControlJSONValue]) -> ControlResponse {
            handler.handle(ControlRequest(jsonrpc: "2.0", id: 1, method: method, params: params))
        }
        let identity: [String: ControlJSONValue] = ["controlTaskID": .string(task.uuidString)]
        guard case let .object(lease) = call("lock_input", identity).result,
              let token = lease["token"] else { return XCTFail("Missing input lock") }
        for key in ["leftShift", "two"] {
            XCTAssertNil(call("hold_key", ["token": token, "key": .string(key), "down": .bool(true)]).error)
        }
        XCTAssertNil(call("press_keys", ["token": token, "holdMs": .number(2000),
            "keys": .array([.string("three"), .string("four"), .string("five")])]).error)
        for _ in 0..<100 where pair.nativeTrace.count < offset + 3 {
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTAssertEqual(pair.nativeTrace.count, offset + 3)
        XCTAssertTrue(service.endControlTask())
        XCTAssertNotNil(call("press_keys", ["keys": .array([.string("six")]), "token": token]).error)
        XCTAssertNotNil(call("lock_input", identity).error)
        await fulfillment(of: [released], timeout: 2)
        XCTAssertTrue(pair.foreground.sandboxKeyboardReleased)
        let edges = pair.nativeTrace.dropFirst(offset)
        XCTAssertEqual(edges.count, 6)
        XCTAssertTrue(edges.prefix(3).allSatisfy(\.pressed))
        XCTAssertTrue(edges.suffix(3).allSatisfy { !$0.pressed })
        XCTAssertEqual(Set(edges.prefix(3).map(\.key)), Set(edges.suffix(3).map(\.key)))
        // A new manual source must survive every queued cancellation and any late model reply.
        try await pair.tap(.seven, nil)
        let manual = pair.nativeTrace.dropFirst(offset + 6)
        XCTAssertEqual(manual.map(\.pressed), [true, false])
        XCTAssertEqual(manual.first?.key, KeyboardMatrixKey.targets(for: .seven).first)
    }
}
#endif
