#if DEBUG
import Foundation
import Mac50gHost
@testable import Mac50g
import XCTest

@MainActor
final class ForegroundPreviewTests: XCTestCase {
    private let executable = Bundle(for: ForegroundPreviewTests.self).bundleURL
        .deletingLastPathComponent().appendingPathComponent("Mac50g")

    private func identities(_ sample: CalculatorReadback) throws -> ControlJSONValue {
        guard case let .captured(levels) = sample.stack else { throw SandboxError.invalidSnapshot }
        return .array(levels.map { .string(MachineStateStore.hexDigest(of: $0)) })
    }

    private func assertUnchanged(_ pair: SandboxROMPair, _ initial: CalculatorReadback) {
        let current = pair.foreground.copyCalculatorReadback()
        XCTAssertEqual(current.identity?.id, initial.identity?.id)
        XCTAssertEqual(current.stack, initial.stack)
        XCTAssertEqual(current.pixels, initial.pixels)
        XCTAssertEqual(current.paper, initial.paper)
        XCTAssertEqual(current.inputProgress?.presses, initial.inputProgress?.presses)
        XCTAssertEqual(current.status?.keyboardPending, false)
        XCTAssertEqual(pair.nativeTrace, pair.expectedNative)
    }

    func testMeasureNumericSegmentsWithoutChangingEitherExistingMachine() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        pair.route = try await pair.sandbox.start(for: owner, from: pair.foreground, access: .readWrite)
        try await pair.boot(mirrored: true)
        try await pair.press([.nine, .enter], background: true)
        let privateState = try await pair.screen(background: true, containing: ["1: 9"])
        let source = try await pair.screen(background: false, containing: ["{HOME}", "1:"])
        let handler = CalculatorControlHandler(host: pair.foreground)
        let task = UUID()
        XCTAssertTrue(handler.beginControlTask(task))
        let request: [[HP50gKey]] = [[.one, .two, .enter], [.three, .four, .enter], [.multiply]]
        let receipts = try await ForegroundPreview.measure(
            session: pair.foreground, handler: handler, taskID: task,
            sessionID: XCTUnwrap(source.identity?.id), revision: XCTUnwrap(source.inputProgress?.presses),
            executable: executable, segments: request.map { $0.map(SandboxGesture.tap) }
        )
        XCTAssertTrue(handler.endControlTask(task))
        XCTAssertTrue(handler.permitsManualInput)
        assertUnchanged(pair, source)
        let untouched = try await pair.screen(background: true, containing: ["1: 9"])
        XCTAssertEqual(untouched.identity?.id, privateState.identity?.id)
        XCTAssertEqual(untouched.inputProgress?.presses, privateState.inputProgress?.presses)
        XCTAssertEqual(untouched.stack, privateState.stack)
        XCTAssertEqual(untouched.paper, privateState.paper)

        // Replay only in this isolated test and compare each preview with the
        // actual numeric object and LCD from independent native keyboard input.
        XCTAssertEqual(receipts.count, request.count)
        var before = source
        for (i, expected) in ["12", "34", "408"].enumerated() {
            try await pair.press(request[i], background: false)
            let after = try await pair.screen(background: false, containing: ["1: " + expected])
            let lcd = try XCTUnwrap(after.pixels)
            let preview = try XCTUnwrap(receipts.dropFirst(i).first)
            XCTAssertEqual(preview["before"], try identities(before))
            XCTAssertEqual(preview["after"], try identities(after))
            XCTAssertEqual(preview["lcd"], .string(MachineStateStore.hexDigest(of: Data(lcd))))
            guard case let .array(path) = preview["path"] else { return XCTFail("Missing gesture proof.") }
            XCTAssertEqual(path.count, request[i].count)
            let real = pair.foreground.copyCalculatorReadback(includingProtection: true)
            XCTAssertEqual(path.last, .string(try XCTUnwrap(PreviewEvidence.stamp(real))))
            if i > 0, case let .array(prior) = receipts[i - 1]["path"] {
                XCTAssertEqual(prior.last, preview["origin"])
            }
            before = after
        }
    }

    func testPrinterModeAndStaleInputCannotQualifyForOrdinaryAccess() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        try await pair.press([.seven, .enter], background: false)
        let source = try await pair.screen(background: false, containing: ["1: 7"])
        let handler = CalculatorControlHandler(host: pair.foreground)
        let session = try XCTUnwrap(source.identity?.id)
        let revision = try XCTUnwrap(source.inputProgress?.presses)
        let printTop: [HP50gKey] = [.alpha, .symbolic, .alpha, .squareRoot, .one, .enter]
        func preview(_ keys: [HP50gKey], task: UUID? = nil) async throws {
            _ = try await ForegroundPreview.measure(
                session: pair.foreground, handler: handler, taskID: task, sessionID: session,
                revision: revision, executable: executable, segments: [keys.map(SandboxGesture.tap)]
            )
        }
        for keys in [printTop, [.mode, .down, .down, .negate, .negate, .soft6]] {
            do {
                try await preview(keys)
                XCTFail("Unverified effects reached ordinary approval.")
            } catch is SandboxError {}
            assertUnchanged(pair, source)
        }
        let task = UUID()
        XCTAssertTrue(handler.beginControlTask(task))
        let previewTask = Task { try await preview([.one, .two, .three, .enter], task: task) }
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertTrue(handler.endControlTask(task))
        do {
            try await previewTask.value
            XCTFail("Revoked control received a preview.")
        } catch is SandboxError {}
        assertUnchanged(pair, source)

        try await pair.press(printTop, background: false)
        let printed = try await pair.screen(background: false, containing: ["1: 7"])
        guard case let .captured(_, data) = printed.paper else { return XCTFail("Missing paper.") }
        XCTAssertEqual(data, Data("7\r\n".utf8))
        do {
            try await preview([.one, .enter])
            XCTFail("A stale revision received a preview.")
        } catch SandboxError.wrongSession {}
        assertUnchanged(pair, printed)
    }

    func testNavigationVerifiesTheUnderlyingObjectsAndEveryIntermediateGesture() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        try await pair.press([.seven, .enter], background: false)
        let source = try await pair.screen(background: false, containing: ["1: 7"])
        let handler = CalculatorControlHandler(host: pair.foreground)
        let session = try XCTUnwrap(source.identity?.id)
        let revision = try XCTUnwrap(source.inputProgress?.presses)
        func preview(_ gestures: [SandboxGesture]) async throws -> [[String: ControlJSONValue]] {
            try await ForegroundPreview.measure(
                session: pair.foreground, handler: handler, taskID: nil, sessionID: session,
                revision: revision, executable: executable, segments: [gestures]
            )
        }
        var last: ControlJSONValue?
        for gesture in [SandboxGesture.tap(.next), .tap(.apps), .tap(.mode)] {
            let result = try await preview([gesture])
            XCTAssertEqual(result.first?["navigation"], .bool(true))
            XCTAssertEqual(result.first?["before"], try identities(source))
            XCTAssertEqual(result.first?["after"], try identities(source))
            last = result.first?["lcd"]
            assertUnchanged(pair, source)
        }
        let held = try await preview([.hold(.mode, milliseconds: 80)])
        XCTAssertEqual(held.first?["navigation"], .bool(true))
        let focus = try await preview([.tap(.mode), .tap(.down), .tap(.down)])
        XCTAssertEqual(focus.first?["navigation"], .bool(true))
        XCTAssertEqual(focus.first?["to"], .string("form"))
        guard case let .array(path) = focus.first?["path"] else { return XCTFail("No focus sequence.") }
        XCTAssertEqual(path.count, 3)
        assertUnchanged(pair, source)
        try await pair.press([.mode], background: false)
        let mode = try await pair.screen(background: false, containing: ["CALCULATOR MODES"])
        let pixels = try XCTUnwrap(mode.pixels)
        XCTAssertEqual(last, .string(MachineStateStore.hexDigest(of: Data(pixels))))
        XCTAssertEqual(mode.stack, source.stack)
    }

    func testAProtectedChangeCannotBeHiddenByAnUnchangedFinalStack() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let session = pair.foreground
        try await pair.press([.seven, .enter, .quote, .alpha, .soft1, .enter, .store], background: false)
        let source = try await pair.screen(background: false, containing: ["{HOME}"])
        let handler = CalculatorControlHandler(host: session)
        // A store followed by another literal could make the final depth
        // look harmless. The protected memory comparison must stop at STO.
        let path: [HP50gKey] = [.nine, .enter, .quote, .alpha, .soft1, .enter, .store, .one, .enter]
        do {
            _ = try await ForegroundPreview.measure(session: session, handler: handler, taskID: nil,
                sessionID: XCTUnwrap(source.identity?.id), revision: XCTUnwrap(source.inputProgress?.presses),
                executable: executable, segments: [path.map(SandboxGesture.tap)])
            XCTFail("A protected write qualified for automatic input.")
        } catch is SandboxError {}
        assertUnchanged(pair, source)
        try await pair.press([.alpha, .soft1, .enter], background: false)
        _ = try await pair.screen(background: false, containing: ["1: 7"])
    }

    func testIncorrectIntermediateStateStopsBeforeNextPhysicalContact() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let source = try await pair.screen(background: false, containing: ["{HOME}", "1:"])
        let offset = pair.nativeTrace.count
        let handler = CalculatorControlHandler(host: pair.foreground)
        let locked = handler.handle(ControlRequest(jsonrpc: "2.0", id: 1, method: "lock_input", params: [:]))
        guard case let .object(lease) = locked.result, let token = lease["token"] else { return XCTFail("No lease.") }
        defer {
            _ = handler.handle(ControlRequest(jsonrpc: "2.0", id: 4, method: "unlock_input", params: ["token": token]))
        }
        XCTAssertTrue(pair.foreground.confirmKeyboardRelease())
        let read = ControlRequest(jsonrpc: "2.0", id: 2, method: "read_stack_snapshot", params: ["token": token])
        guard case let .object(baseline) = handler.handle(read).result, let stamp = baseline["stateStamp"] else {
            return XCTFail("No measured baseline.")
        }
        // Deliberately require the empty stack screen after entering a digit.
        // ENTER must never reach the machine, even if the cursor blinks.
        let id = UUID().uuidString
        let press = ControlRequest(jsonrpc: "2.0", id: 3, method: "press_keys", params: [
            "sessionID": .string(try XCTUnwrap(source.identity?.id.uuidString)), "writeID": .string(id),
            "token": token, "keys": .array([.string("seven"), .string("enter")]),
            "checkpoints": .array([stamp]), "intervalMs": .number(140), "holdMs": .number(60)
        ])
        let result = await Task.detached { handler.handle(press) }.value
        guard case let .object(body) = result.result else { return XCTFail("Missing receipt.") }
        XCTAssertEqual(body["accepted"], .array([.string("seven")]))
        XCTAssertEqual(body["cancelled"], .bool(true))
        // During a cursor blink the ROM can briefly be busy. Wait for a
        // complete sample, then check the ID on that first complete sample.
        var after: [String: ControlJSONValue] = [:]
        let deadline = ContinuousClock.now + .seconds(2)
        repeat {
            guard case let .object(sample) = handler.handle(read).result else { return XCTFail("Missing readback.") }
            after = sample
            if sample["available"] == .bool(true) { break }
            try await Task.sleep(for: .milliseconds(15))
        } while ContinuousClock.now < deadline
        XCTAssertEqual(after["available"], .bool(true))
        XCTAssertEqual(after["lastWriteID"], .string(id))
        XCTAssertEqual(pair.nativeTrace.count - offset, 2)
        XCTAssertEqual(after["depth"], .number(0))
    }
}
#endif
