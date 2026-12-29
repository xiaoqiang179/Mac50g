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
            XCTAssertEqual(preview, [
                "before": try identities(before), "after": try identities(after),
                "lcd": .string(MachineStateStore.hexDigest(of: Data(lcd)))
            ])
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

    func testSingleTapNavigationRequiresUnchangedUnderlyingObjects() async throws {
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
        for gestures: [SandboxGesture] in [[.tap(.one), .tap(.enter), .tap(.mode)], [.hold(.mode, milliseconds: 80)]] {
            do {
                _ = try await preview(gestures)
                XCTFail("Only single taps can establish direct navigation.")
            } catch is SandboxError {}
            assertUnchanged(pair, source)
        }
        try await pair.press([.mode], background: false)
        let mode = try await pair.screen(background: false, containing: ["CALCULATOR MODES"])
        let pixels = try XCTUnwrap(mode.pixels)
        XCTAssertEqual(last, .string(MachineStateStore.hexDigest(of: Data(pixels))))
        XCTAssertEqual(mode.stack, source.stack)
    }
}
#endif
