import AppKit
import CoreGraphics
import Emu48LegacyCore
import Foundation
import ImageIO
import Mac50gHost
import Testing
@testable import Mac50g

private final class FakeControlHost: CalculatorControlHost {
    var controlSpeedMultiplier = 1.0
    var romLoaded = false
    var state = HPEmu48LegacyProbeState()
    var keyboardPending = false
    var pixels: [UInt8]?
    var depthStatus = HPEmu48LegacyStatusOK
    var depth: UInt32 = 0
    var stackStatus = HPEmu48LegacyStatusOK
    var stackLevels: [UInt32: [UInt8]] = [:]
    var printerRawData: Data?
    var sample = CalculatorReadback.unavailable
    var onSnapshot: (() -> Void)?
    var replaceAfterTap: CalculatorSessionIdentity?
    private(set) var snapshotCalls = 0
    private let tapLock = NSLock()
    private var storedTaps: [(HP50gKey, UInt64)] = []
    var tappedKeys: [(HP50gKey, UInt64)] {
        tapLock.lock()
        defer { tapLock.unlock() }
        return storedTaps
    }
    private(set) var cancelCount = 0

    func isROMLoaded() -> Bool { romLoaded }
    func copyControlState() -> (state: HPEmu48LegacyProbeState, keyboardPending: Bool) {
        (state, keyboardPending)
    }
    func copyLCDPixels() -> [UInt8]? { pixels }
    func copyCalculatorReadback() -> CalculatorReadback {
        snapshotCalls += 1
        onSnapshot?()
        return sample
    }
    func readStackDepth() -> (HPEmu48LegacyStatus, UInt32) {
        (depthStatus, depth)
    }
    func readStackLevel(
        _ level: UInt32,
        capacity: Int
    ) -> (HPEmu48LegacyStatus, [UInt8]) {
        (stackStatus, stackLevels[level] ?? [])
    }
    func copyPrinterRawDataForControl() -> Data? { printerRawData }
    func enqueueControlTap(_ key: HP50gKey, holdMilliseconds: UInt64, sessionID: UUID?) -> Bool {
        tapLock.withLock {
            if let sessionID, sessionID != sample.identity?.id { return false }
            storedTaps.append((key, holdMilliseconds))
            if let replaceAfterTap { sample.identity = replaceAfterTap }
            return true
        }
    }
    private(set) var heldKeys: [(HP50gKey, Bool)] = []
    func holdKey(_ key: HP50gKey, down: Bool) { heldKeys.append((key, down)) }
    func cancelKeyboardInput() { cancelCount += 1 }
    func cancelControlKeyboardInput() { cancelCount += 1 }
    func confirmKeyboardRelease() -> Bool { !keyboardPending }
    func cancelUserKeyboardInput() { userCancelCount += 1 }
    private(set) var userCancelCount = 0
}

// Advance the production pipeline deterministically so real cancellation barriers and matrix edges drive the test.
private struct BatchProgressProbe {
    var progress = ControlInputProgress()
    private var pipeline = KeyboardInputPipeline()
    private var now: TimeInterval = 0

    mutating func process(_ commands: [KeyboardInputCommand], accepted: Bool = true) {
        let output = pipeline.process(commands, at: now)
        progress.record(commands, output: output)
        for change in output.changes { progress.recordMatrix(change, accepted: accepted) }
        now += 0.2
    }

    static func tap(_ key: HP50gKey, id: UInt64 = 0) -> KeyboardInputCommand {
        .tap(.init(identifier: id, targets: KeyboardMatrixKey.targets(for: key), holdDuration: 0.06))
    }
}

private func request(
    id: Int = 1,
    method: String,
    params: [String: ControlJSONValue]? = nil
) -> ControlRequest {
    ControlRequest(jsonrpc: "2.0", id: id, method: method, params: params)
}

private func objectValue(_ value: ControlJSONValue) -> [String: ControlJSONValue] {
    guard case .object(let object) = value else { return [:] }
    return object
}

/// Record key feedback safely across queues in injected `@Sendable` closures.
private final class VisualFeedbackRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var _events: [(HP50gKey, Bool)] = []
    private var _delays: [TimeInterval] = []
    private var _clearCount = 0

    func record(_ key: HP50gKey, _ pressed: Bool) {
        lock.lock()
        _events.append((key, pressed))
        lock.unlock()
    }

    func recordDelay(_ delay: TimeInterval) {
        lock.lock()
        _delays.append(delay)
        lock.unlock()
    }

    func recordClear() {
        lock.lock()
        _clearCount += 1
        lock.unlock()
    }

    var events: [(HP50gKey, Bool)] {
        lock.lock()
        defer { lock.unlock() }
        return _events
    }

    var delays: [TimeInterval] {
        lock.lock()
        defer { lock.unlock() }
        return _delays
    }

    var clearCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return _clearCount
    }
}

@Suite(.serialized)
struct CalculatorControlServiceTests {
    @Test func revokedTaskCannotRelockOrRetireItsReplacementDuringAWait() throws {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let task = UUID(), replacement = UUID()
        func lock(_ id: UUID) -> ControlResponse {
            handler.handle(request(method: "lock_input", params: ["controlTaskID": .string(id.uuidString)]))
        }
        #expect(lock(task).error != nil)
        #expect(handler.beginControlTask(task))
        #expect(handler.handle(request(method: "lock_input")).error != nil)
        let token = try #require(objectValue(lock(task).result ?? .null)["token"])
        #expect(handler.handle(request(method: "unlock_input", params: ["token": token])).error == nil)
        // No input lock while the model decides. Takeover still invalidates its next lock request.
        #expect(handler.endControlTask())
        #expect(!handler.beginControlTask(task))
        #expect(lock(task).error != nil)
        #expect(handler.beginControlTask(replacement))
        #expect(!handler.endControlTask(task))
        #expect(lock(task).error != nil)
        #expect(lock(replacement).error == nil)
        #expect(handler.endControlTask(replacement))
        #expect(host.tappedKeys.isEmpty)
    }

    @MainActor @Test func escapeRevokesNetworkWaitWithoutConsumingOrdinaryCalculatorEscape() async throws {
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false, applicationSupport: nil)
        let handler = CalculatorControlHandler(host: session)
        let service = CalculatorControlService(handler: handler)
        let agent = SandboxAgent(foreground: session, controlService: service)
        defer { agent.stop() }
        let task = UUID()
        let begin = try JSONSerialization.data(withJSONObject: ["action": "beginControl", "controlTaskID": task.uuidString])
        let answer = try await agent.respond(to: begin)
        #expect(answer == Data(#"{"ok":true}"#.utf8))
        let root = CalculatorKeyboardView(), panel = HP50gKeyboardPanel()
        let routing = CalculatorKeyboardCoordinator(session: session, rootView: root, panel: panel)
        routing.onTakeover = { _ in service.endControlTask() }
        func escape(_ type: NSEvent.EventType, repeating: Bool = false) throws -> NSEvent {
            try #require(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [],
                timestamp: 0, windowNumber: 0, context: nil, characters: "\u{1b}",
                charactersIgnoringModifiers: "\u{1b}", isARepeat: repeating, keyCode: 53))
        }
        #expect(try routing.handle(escape(.keyDown)) == nil)
        #expect(try routing.handle(escape(.keyDown, repeating: true)) == nil)
        #expect(try routing.handle(escape(.keyUp)) == nil)
        #expect(try routing.handle(escape(.keyDown)) != nil)
        #expect(handler.handle(request(method: "lock_input", params: ["controlTaskID": .string(task.uuidString)])).error != nil)
        await #expect(throws: SandboxError.accessDenied) { try await agent.respond(to: begin) }
    }

    @MainActor @Test func coverLeavesTheLCDAndKeyboardGeometryIntactAndYieldsBeforeAnimationEnds() throws {
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false, applicationSupport: nil)
        let controller = CalculatorViewController(session: session)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 460, height: 820),
                              styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        controller.view.frame = NSRect(x: 0, y: 0, width: 460, height: 820)
        window.contentView = controller.view
        controller.view.layoutSubtreeIfNeeded()
        let face = try #require(controller.view.subviews.compactMap { $0 as? CalculatorFaceView }.first)
        let panel = try #require(face.subviews.compactMap { $0 as? HP50gKeyboardPanel }.first)
        let lcd = try #require(face.subviews.compactMap { $0 as? LCDView }.first)
        let frame = panel.frame
        let cover = try #require(face.controlCover)
        var requested = false
        controller.onTakeover = { _ in requested = true; return true }
        controller.updateControl(.operating)
        controller.view.layoutSubtreeIfNeeded()
        #expect(!cover.isHidden)
        #expect(cover.frame.contains(frame))
        #expect(!cover.frame.intersects(lcd.frame))
        #expect(panel.frame == frame)
        let center = cover.takeOver.convert(NSPoint(x: cover.takeOver.bounds.midX, y: cover.takeOver.bounds.midY), to: face)
        #expect(center.y > panel.frame.maxY)
        #expect(cover.hitTest(center) === cover.takeOver)
        if let path = ProcessInfo.processInfo.environment["MAC50G_CONTROL_PREVIEW"] {
            let bitmap = try #require(face.bitmapImageRepForCachingDisplay(in: face.bounds))
            face.cacheDisplay(in: face.bounds, to: bitmap)
            let data = try #require(bitmap.representation(using: .png, properties: [:]))
            try data.write(to: URL(fileURLWithPath: path), options: .withoutOverwriting)
        }
        cover.takeOver.performClick(nil)
        #expect(requested)
        controller.updateControl(.releasing)
        #expect(!cover.isHidden && cover.takeOver.isHidden)
        controller.updateControl(.idle)
        #expect(cover.hitTest(center) == nil)
        #expect(panel.frame == frame)
    }

    @Test func documentTransferRefusesActiveInputAndHoldsAWriteBarrierUntilReleased() throws {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let service = CalculatorControlService(handler: handler)
        let press = request(method: "press_keys", params: ["keys": .array([.string("one")])])
        let hold = request(method: "hold_key", params: ["key": .string("one"), "down": .bool(true)])
        host.keyboardPending = true
        #expect(throws: SandboxError.busy) { _ = try service.reserveDocumentSwitch() }
        host.keyboardPending = false
        #expect(handler.handle(hold).error == nil)
        #expect(throws: SandboxError.busy) { _ = try service.reserveDocumentSwitch() }
        #expect(host.cancelCount == 0)
        _ = handler.handle(request(method: "cancel"))
        let release = try service.reserveDocumentSwitch()
        #expect(handler.handle(request(method: "get_status")).error == nil)
        #expect(handler.handle(press).error != nil)
        #expect(handler.handle(hold).error != nil)
        #expect(handler.handle(request(method: "lock_input")).error != nil)
        #expect(host.tappedKeys.isEmpty)
        release()
        let next = try service.reserveDocumentSwitch()
        release()
        #expect(handler.handle(press).error != nil)
        next()
        #expect(handler.handle(press).error == nil)
        #expect(handler.handle(request(method: "lock_input")).error == nil)
        #expect(throws: SandboxError.busy) { _ = try service.reserveDocumentSwitch() }
        #expect(host.tappedKeys.count == 1)
        service.stop(retiring: true)
    }

    @Test func closedSessionRejectsLateRequestsFromConnectedClients() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let service = CalculatorControlService(handler: handler)
        service.stop(retiring: true)
        #expect(handler.handle(request(method: "lock_input")).error != nil)
        #expect(handler.handle(request(method: "get_status")).error != nil)
        #expect(handler.handle(request(method: "press_keys", params: ["keys": .array([.string("one")])])).error != nil)
        #expect(host.tappedKeys.isEmpty)
        #expect(host.userCancelCount == 0)
    }

    @Test func capabilitiesListsModelKeysAndTools() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "get_capabilities"))

        #expect(response.error == nil)
        guard let result = response.result else {
            Issue.record("missing result")
            return
        }
        let object = objectValue(result)
        #expect(object["model"] == .string("HP50g"))
        #expect(object["lcdWidth"] == .number(131))
        #expect(object["lcdHeight"] == .number(80))
        if case .array(let legends)? = object["legends"] {
            #expect(legends.count == HP50gKey.allCases.count)
            let actual = try? JSONDecoder().decode([SandboxKeyLegend].self, from: JSONEncoder().encode(legends))
            #expect(actual == SandboxKeyLegends.all)
        } else {
            Issue.record("Missing physical key legends")
        }
        if case .array(let keys)? = object["keys"] {
            #expect(keys.count == HP50gKey.allCases.count)
        } else {
            Issue.record("keys must be an array")
        }
        if case .array(let tools)? = object["tools"] {
            #expect(tools.count == 12)
            #expect(tools.contains(.string("read_stack_snapshot")))
        } else {
            Issue.record("tools must be an array")
        }
    }

    @Test func statusReflectsHostState() {
        let host = FakeControlHost()
        host.romLoaded = true
        host.state.displayOn = 0
        host.state.programCounter = 0x12345
        host.state.cycles = 9_999
        host.keyboardPending = true
        host.depthStatus = HPEmu48LegacyStatusOK
        host.depth = 3

        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "get_status"))

        #expect(response.error == nil)
        let object = objectValue(response.result ?? .null)
        #expect(object["romLoaded"] == .bool(true))
        #expect(object["shutdown"] == .bool(true))
        #expect(object["cpuIdle"] == .bool(false))
        #expect(object["keyboardPending"] == .bool(true))
        #expect(object["programCounter"] == .number(0x12345))
        #expect(object["stackDepth"] == .number(3))
        #expect(object["stackDepthValid"] == .bool(true))
    }

    @Test func statusReportsOnWhileCPUIsSleeping() {
        let host = FakeControlHost()
        host.romLoaded = true
        host.state.displayOn = 1
        host.state.shutdown = 1
        host.depthStatus = HPEmu48LegacyStatusOK

        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "get_status"))

        #expect(response.error == nil)
        let object = objectValue(response.result ?? .null)
        #expect(object["shutdown"] == .bool(false))
        #expect(object["cpuIdle"] == .bool(true))
        #expect(object["keyboardPending"] == .bool(false))
    }

    @Test func pressKeysAcceptsKnownKeys() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(
            method: "press_keys",
            params: [
                "keys": .array([.string("one"), .string("add")]),
                "holdMs": .number(60)
            ]
        ))

        #expect(response.error == nil)
        let object = objectValue(response.result ?? .null)
        #expect(object["accepted"] == .array([.string("one"), .string("add")]))
        #expect(object["rejected"] == .array([]))
        #expect(host.tappedKeys.map(\.0) == [.one, .add])
        #expect(host.tappedKeys.allSatisfy { $0.1 == 60 })
    }

    @Test func pressKeysRejectsEntireSequenceWhenAnyKeyUnknown() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(
            method: "press_keys",
            params: [
                "keys": .array([.string("one"), .string("bogus"), .string("add")]),
                "holdMs": .number(60)
            ]
        ))

        #expect(response.error?.code == -32602)
        #expect(response.error?.message.contains("bogus") == true)
        #expect(host.tappedKeys.isEmpty)
    }

    @Test func pressKeysRejectsNonArrayKeys() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(
            method: "press_keys",
            params: ["keys": .string("one")]
        ))

        #expect(response.error?.code == -32602)
        #expect(host.tappedKeys.isEmpty)
    }

    @Test func pressKeysWaitsBetweenRepeatedKeysIncludingSameKey() {
        let host = FakeControlHost()
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host,
            waitForKeyInterval: { interval in recorder.recordDelay(interval) }
        )
        let response = handler.handle(request(
            method: "press_keys",
            params: [
                "keys": .array([.string("down"), .string("down"), .string("down")]),
                "intervalMs": .number(150),
                "holdMs": .number(60)
            ]
        ))

        #expect(response.error == nil)
        #expect(host.tappedKeys.map(\.0) == [.down, .down, .down])
        #expect(recorder.delays == [0.15, 0.15])
    }

    @Test func trackedBatchesPreserveReleaseGapsAtReducedSpeed() {
        let host = FakeControlHost()
        let identity = CalculatorSessionIdentity(model: HPEmu48LegacyModel50g, packedROM: Data())
        host.sample = CalculatorReadback(stack: .captured([]), pixels: nil, paper: .unavailable,
                                         identity: identity, inputProgress: BatchProgressProbe().progress)
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host, waitForKeyInterval: { recorder.recordDelay($0) }, makeLockToken: { "a" }
        )
        _ = handler.handle(request(method: "lock_input"))
        var params: [String: ControlJSONValue] = [
            "keys": .array([.string("one"), .string("one")]), "holdMs": .number(60),
            "intervalMs": .number(180), "token": .string("a"), "sessionID": .string(identity.id.uuidString)
        ]
        host.controlSpeedMultiplier = 0.1
        #expect(handler.handle(request(method: "press_keys", params: params)).error == nil)
        for speed in [0.1, 0.5, 1, 2] {
            host.controlSpeedMultiplier = speed
            params["writeID"] = .string(UUID().uuidString)
            #expect(handler.handle(request(method: "press_keys", params: params)).error == nil)
        }
        #expect(recorder.delays == [0.18, 1.8, 0.36, 0.18, 0.18])
        #expect(host.tappedKeys.count == 10)
    }

    @Test func pressKeysDoesNotWaitAfterLastKey() {
        let host = FakeControlHost()
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host,
            waitForKeyInterval: { interval in recorder.recordDelay(interval) }
        )
        _ = handler.handle(request(
            method: "press_keys",
            params: [
                "keys": .array([.string("one"), .string("add")]),
                "intervalMs": .number(30)
            ]
        ))
        #expect(recorder.delays == [0.03])
    }

    @Test func pressKeysPublishesVisualPressAndRelease() {
        let host = FakeControlHost()
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host,
            visualKeyFeedback: { key, pressed in
                recorder.record(key, pressed)
            },
            scheduleVisualRelease: { delay, work in
                recorder.recordDelay(delay)
                work() // Release synchronously for deterministic assertions.
            }
        )
        let response = handler.handle(request(
            method: "press_keys",
            params: [
                "keys": .array([.string("one"), .string("add")]),
                "holdMs": .number(60)
            ]
        ))

        #expect(response.error == nil)
        // Every accepted key gets a press followed by a release.
        #expect(recorder.events.map(\.0) == [.one, .one, .add, .add])
        #expect(recorder.events.map(\.1) == [true, false, true, false])
        #expect(host.tappedKeys.map(\.0) == [.one, .add])
        #expect(recorder.delays == [0.06, 0.06])
    }

    @Test func pressKeysUsesMinimumVisualHoldWhenHoldIsZero() {
        let host = FakeControlHost()
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host,
            scheduleVisualRelease: { delay, _ in
                recorder.recordDelay(delay)
            }
        )
        _ = handler.handle(request(
            method: "press_keys",
            params: ["keys": .array([.string("enter")])]
        ))

        // Even when holdMs defaults to 0, the highlight must stay visible for at least 50 ms.
        #expect(recorder.delays == [0.05])
    }

    @Test func holdKeyDownAndUpTracksHeldKeysAndVisuals() {
        let host = FakeControlHost()
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host,
            visualKeyFeedback: { key, pressed in recorder.record(key, pressed) }
        )

        let down = handler.handle(request(
            method: "hold_key",
            params: ["key": .string("leftShift"), "down": .bool(true)]
        ))
        #expect(down.error == nil)
        var object = objectValue(down.result ?? .null)
        #expect(object["accepted"] == .bool(true))
        #expect(object["held"] == .bool(true))
        #expect(object["heldKeys"] == .array([.string("leftShift")]))
        #expect(host.heldKeys.map(\.0) == [.leftShift])
        #expect(host.heldKeys.map(\.1) == [true])

        let up = handler.handle(request(
            method: "hold_key",
            params: ["key": .string("leftShift"), "down": .bool(false)]
        ))
        #expect(up.error == nil)
        object = objectValue(up.result ?? .null)
        #expect(object["held"] == .bool(false))
        #expect(object["heldKeys"] == .array([]))
        #expect(host.heldKeys.map(\.0) == [.leftShift, .leftShift])
        #expect(host.heldKeys.map(\.1) == [true, false])
        // One visual press on key-down and one visual release on key-up.
        #expect(recorder.events.map(\.0) == [.leftShift, .leftShift])
        #expect(recorder.events.map(\.1) == [true, false])
    }

    @Test func holdKeyIsIdempotentForRepeatDownAndUnknownKey() {
        let host = FakeControlHost()
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host,
            visualKeyFeedback: { key, pressed in recorder.record(key, pressed) }
        )

        _ = handler.handle(request(
            method: "hold_key",
            params: ["key": .string("alpha"), "down": .bool(true)]
        ))
        let repeated = handler.handle(request(
            method: "hold_key",
            params: ["key": .string("alpha"), "down": .bool(true)]
        ))
        // Repeated key-downs should emit only one visual press.
        #expect(objectValue(repeated.result ?? .null)["changed"] == .bool(false))
        #expect(recorder.events.map(\.1) == [true])

        let unknown = handler.handle(request(
            method: "hold_key",
            params: ["key": .string("bogus"), "down": .bool(true)]
        ))
        let object = objectValue(unknown.result ?? .null)
        #expect(object["accepted"] == .bool(false))
        #expect(object["reason"] == .string("unknown key"))
        #expect(host.heldKeys.map(\.0) == [.alpha, .alpha])
    }

    @Test func holdKeyRequiresDownBoolean() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(
            method: "hold_key",
            params: ["key": .string("leftShift")]
        ))
        #expect(response.error?.code == -32602)
        #expect(host.heldKeys.isEmpty)
    }

    @Test func cancelReleasesHeldKeysAndClearsVisuals() {
        let host = FakeControlHost()
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host,
            visualKeyFeedback: { key, pressed in recorder.record(key, pressed) },
            clearVisualFeedback: { recorder.recordClear() }
        )
        _ = handler.handle(request(
            method: "hold_key",
            params: ["key": .string("leftShift"), "down": .bool(true)]
        ))
        _ = handler.handle(request(method: "cancel"))

        #expect(host.cancelCount == 1)
        #expect(recorder.clearCount == 1)
        // Cancellation clears heldKeys. A later key-up must never emit another visual release.
        let up = handler.handle(request(
            method: "hold_key",
            params: ["key": .string("leftShift"), "down": .bool(false)]
        ))
        let object = objectValue(up.result ?? .null)
        #expect(object["held"] == .bool(false))
        #expect(recorder.events.map(\.1) == [true])
    }

    @Test func cancelClearsVisualFeedback() {
        let host = FakeControlHost()
        let recorder = VisualFeedbackRecorder()
        let handler = CalculatorControlHandler(
            host: host,
            clearVisualFeedback: { recorder.recordClear() }
        )
        let response = handler.handle(request(method: "cancel"))

        #expect(response.error == nil)
        #expect(host.cancelCount == 1)
        #expect(recorder.clearCount == 1)
    }

    @Test func readDisplayReturnsBase64Pixels() {
        let host = FakeControlHost()
        host.pixels = [1, 0, 1, 1]
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "read_display"))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(true))
        #expect(object["pixelsBase64"] == .string(Data([1, 0, 1, 1]).base64EncodedString()))
    }

    @Test func readDisplayReturnsTextBitmap() {
        let host = FakeControlHost()
        var pixels = [UInt8](repeating: 0, count: 131 * 80)
        pixels[0] = 1
        pixels[131] = 1
        host.pixels = pixels
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "read_display"))

        let object = objectValue(response.result ?? .null)
        guard case .string(let bitmap)? = object["textBitmap"] else {
            Issue.record("textBitmap must be a string")
            return
        }
        let lines = bitmap.split(separator: "\n", omittingEmptySubsequences: true)
        #expect(lines.count == 80)
        #expect(lines[0] == "#" + String(repeating: ".", count: 130))
        #expect(lines[1] == "#" + String(repeating: ".", count: 130))
    }

    @Test func readDisplayReturnsPNGScreenshot() {
        let host = FakeControlHost()
        host.pixels = [UInt8](repeating: 0, count: 131 * 80)
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "read_display"))

        let object = objectValue(response.result ?? .null)
        guard case .string(let base64)? = object["pngBase64"],
              let data = Data(base64Encoded: base64),
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            Issue.record("pngBase64 must decode to a valid PNG")
            return
        }
        #expect(image.width == 131 * 6)
        #expect(image.height == 80 * 6)
    }

    @Test func readDisplayTextReturnsRecognizedText() {
        let host = FakeControlHost()
        // A nonempty frame with no matching glyphs exercises the Vision fallback.
        host.pixels = unrecognizedInkPixels()
        let handler = CalculatorControlHandler(
            host: host,
            recognizeDisplayText: { _, _, _ in
                LCDTextRecognitionResult(
                    text: "123\nHELLO",
                    averageConfidence: 0.95
                )
            }
        )
        let response = handler.handle(request(method: "read_display_text"))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(true))
        #expect(object["text"] == .string("123\nHELLO"))
        #expect(object["method"] == .string("vision"))
        if case .number(let confidence)? = object["averageConfidence"] {
            #expect(abs(confidence - 0.95) < 0.0001)
        } else {
            Issue.record("averageConfidence must be a number")
        }
    }

    @Test func readDisplayTextUsesGlyphMatching() {
        let host = FakeControlHost()
        var pixels = [UInt8](repeating: 0, count: 131 * 80)
        // Place a FONT8 '7' at (0,16) in the main area for a deterministic glyph match.
        let glyph = HP50gSystemFontData.glyphs[8]![0x37]
        for row in 0..<8 {
            let byte = glyph[row]
            for column in 0..<6 where (byte >> column) & 1 == 1 {
                pixels[(16 + row) * 131 + column] = 1
            }
        }
        host.pixels = pixels
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "read_display_text"))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(true))
        #expect(object["text"] == .string("7"))
        #expect(object["method"] == .string("glyph"))
        #expect(object["averageConfidence"] == .number(1.0))
        let screenshot = objectValue(handler.handle(request(method: "read_display")).result ?? .null)
        #expect(screenshot["elements"] == object["elements"])
        #expect(object["elements"] == .array([.object([
            "text": .string("7"), "x": .number(0), "y": .number(16),
            "width": .number(6), "height": .number(8),
            "inverted": .bool(false), "selected": .bool(false)
        ])]))
        #expect(screenshot["unrecognizedRegions"] == .array([]))
    }

    @Test func readDisplayTextFallsBackToStackForUnrecognizedMainInk() {
        let host = FakeControlHost()
        var pixels = [UInt8](repeating: 0, count: 131 * 80)
        // A recognizable FONT8 '7' keeps the glyph path’s text nonempty.
        let glyph = HP50gSystemFontData.glyphs[8]![0x37]
        for row in 0..<8 {
            let byte = glyph[row]
            for column in 0..<6 where (byte >> column) & 1 == 1 {
                pixels[(16 + row) * 131 + column] = 1
            }
        }
        // A solid block unmatched by any glyph stands in for a rotated large-font stack value.
        for y in 24..<60 {
            for x in 0..<10 { pixels[y * 131 + x] = 1 }
        }
        host.pixels = pixels
        // Stack level 1 holds Real 12.5, a DOREAL prolog followed by 16 BCD nibbles.
        host.depth = 1
        host.stackLevels = [1: [3, 3, 9, 2, 0] +
            [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 2, 1, 0]]
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "read_display_text"))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(true))
        #expect(object["method"] == .string("glyph+stack"))
        #expect(object["stackSummary"] == .string("1: 12.5"))
        #expect(object["averageConfidence"] != .number(1))
        #expect(object["unrecognizedRegions"] != .array([]))
        guard case .string(let text)? = object["text"] else {
            Issue.record("text must be a string")
            return
        }
        #expect(text.contains("7"))
        #expect(text.contains("1: 12.5"))
    }

    @Test func readDisplayTextHandlesRecognitionFailure() {
        struct RecognitionFailure: Error {}
        let host = FakeControlHost()
        host.pixels = unrecognizedInkPixels()
        let handler = CalculatorControlHandler(
            host: host,
            recognizeDisplayText: { _, _, _ in throw RecognitionFailure() }
        )
        let response = handler.handle(request(method: "read_display_text"))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(false))
        #expect(object["error"] != nil)
    }

    @Test func readDisplayTextBlankScreenSkipsVision() {
        let host = FakeControlHost()
        host.pixels = [UInt8](repeating: 0, count: 131 * 80)
        let handler = CalculatorControlHandler(
            host: host,
            recognizeDisplayText: { _, _, _ in
                throw NSError(domain: "blank-screen-test", code: 1)
            }
        )
        let response = handler.handle(request(method: "read_display_text"))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(true))
        #expect(object["text"] == .string(""))
        #expect(object["method"] == .string("blank"))
    }

    @Test func readDisplayTextUnavailableWithoutPixels() {
        let host = FakeControlHost()
        host.pixels = nil
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "read_display_text"))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(false))
    }

    @Test func readPrinterDecodesPaperText() {
        let host = FakeControlHost()
        host.printerRawData = Data([0x41, 0x04, 0x42])
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "read_printer"))

        #expect(response.error == nil)
        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(true))
        #expect(object["text"] == .string("A\nB"))
        #expect(object["bytes"] == .number(3))
        #expect(object["lineCount"] == .number(2))
        #expect(object["graphicsLineCount"] == .number(0))
    }

    @Test func readPrinterUnavailableWithoutPrinterData() {
        let host = FakeControlHost()
        host.printerRawData = nil
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "read_printer"))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(false))
    }

    @Test func readStackReturnsLevelNibbles() {
        let host = FakeControlHost()
        host.depth = 2
        host.stackLevels = [1: [3, 3, 9, 2, 0]]
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(
            method: "read_stack",
            params: ["level": .number(1)]
        ))

        let object = objectValue(response.result ?? .null)
        #expect(object["available"] == .bool(true))
        #expect(object["nibbleCount"] == .number(5))
        #expect(object["nibblesBase64"] == .string(Data([3, 3, 9, 2, 0]).base64EncodedString()))
    }

    @Test func readStackDecodesObjectText() {
        let host = FakeControlHost()
        host.depth = 1
        // Real 12.5 uses DOREAL prolog 0x02933, low nibble first, then 16 BCD nibbles.
        let object: [UInt8] = [3, 3, 9, 2, 0] +
            [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 2, 1, 0]
        host.stackLevels = [1: object]
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(
            method: "read_stack",
            params: ["level": .number(1)]
        ))

        let decoded = objectValue(response.result ?? .null)
        #expect(decoded["available"] == .bool(true))
        #expect(decoded["objectType"] == .string("real"))
        #expect(decoded["text"] == .string("12.5"))
    }

    @Test func sameDepthSwapCanMixLegacyReadsButSnapshotUsesOneHostCall() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let first = Data([15, 15, 15, 15, 1])
        let second = Data([15, 15, 15, 15, 2])
        host.depth = 2
        func read(_ level: Int) -> [String: ControlJSONValue] {
            objectValue(handler.handle(request(method: "read_stack", params: [
                "level": .number(Double(level))
            ])).result ?? .null)
        }
        host.stackLevels = [1: Array(first), 2: Array(second)]
        let top = read(1)
        // A SWAP between RPCs used to produce [first, first], a stack that never existed.
        host.stackLevels = [1: Array(second), 2: Array(first)]
        let bottom = read(2)
        #expect(top["depth"] == .number(2))
        #expect(bottom["depth"] == top["depth"])
        #expect(top["nibblesBase64"] == .string(first.base64EncodedString()))
        #expect(bottom["nibblesBase64"] == top["nibblesBase64"])

        host.sample = CalculatorReadback(stack: .captured([second, first]), pixels: nil, paper: .unavailable)
        let sample = objectValue(handler.handle(request(method: "read_stack_snapshot")).result ?? .null)
        #expect(host.snapshotCalls == 1)
        #expect(sample["available"] == .bool(true))
        #expect(sample["depth"] == .number(2))
        #expect(sample["levels"] == .array([
            .object(["level": .number(1), "nibbleCount": .number(5),
                     "nibblesBase64": .string(second.base64EncodedString())]),
            .object(["level": .number(2), "nibbleCount": .number(5),
                     "nibblesBase64": .string(first.base64EncodedString())])
        ]))
        #expect(sample["display"] == .object(["available": .bool(false)]))
        #expect(sample["printer"] == .object(["available": .bool(false)]))
    }

    @Test func snapshotUsesTheSameVisiblePanelAndSixSoftKeyStatesAsPrivateObservation() throws {
        let pixels = unrecognizedInkPixels()
        let host = FakeControlHost()
        host.sample = CalculatorReadback(
            stack: .unavailable("invalid_level"), pixels: pixels, paper: .unavailable, modifiers: 0,
            status: .init(cpuIdle: true, keyboardPending: false, cycles: 1, displayOn: true, contrast: 8, annunciators: 0)
        )
        let handler = CalculatorControlHandler(host: host)
        let snapshot = objectValue(handler.handle(request(method: "read_stack_snapshot")).result ?? .null)
        let display = objectValue(snapshot["display"] ?? .null)
        let expected = try SandboxDisplay.read(pixels: pixels, displayOn: true, modifiers: 0)
        #expect(display["kind"] == .string(expected.kind.rawValue))
        #expect(display["visibleText"] == .string(expected.text))
        #expect(expected.softKeys.count == 6)
        #expect(display["softKeyStates"] == .array(expected.softKeys.map { .string($0.state.rawValue) }))
        #expect(host.snapshotCalls == 1)
    }

    @Test func snapshotKeepsLCDAndPaperEvidenceEvenWhenAStackLevelIsMissing() {
        let host = FakeControlHost()
        let paperID = UUID()
        let raw = Data([0x41, 0x04, 0x1B, 2, 0x0A, 0xFF])
        let pixels = unrecognizedInkPixels()
        host.sample = CalculatorReadback(
            stack: .unavailable("invalid_level", depth: 3), pixels: pixels,
            paper: .captured(paperID: paperID, rawData: raw)
        )
        let handler = CalculatorControlHandler(host: host)
        let sample = objectValue(handler.handle(request(method: "read_stack_snapshot")).result ?? .null)
        #expect(sample["available"] == .bool(false))
        #expect(sample["reason"] == .string("invalid_level"))
        #expect(sample["depth"] == .number(3))
        #expect(sample["levels"] == .array([]))
        let display = objectValue(sample["display"] ?? .null)
        #expect(display["pixelsBase64"] == .string(Data(pixels).base64EncodedString()))
        #expect(display["pngBase64"] != nil)
        #expect(display["textBitmap"] == nil)
        #expect(display["elements"] != nil)
        #expect(display["text"] == .string(HP50gLCDRecognition.recognize(pixels: pixels).text))
        let paper = objectValue(sample["printer"] ?? .null)
        #expect(paper["available"] == .bool(true))
        #expect(paper["rawBase64"] == .string(raw.base64EncodedString()))
        #expect(paper["bytes"] == .number(Double(raw.count)))
        #expect(paper["paperID"] == .string(paperID.uuidString))
        #expect(paper["graphicsLineCount"] == .number(1))
        host.printerRawData = raw
        let legacy = objectValue(handler.handle(request(method: "read_printer")).result ?? .null)
        #expect(legacy["rawBase64"] == nil)
        #expect(legacy["paperID"] == nil)
        #expect(legacy["text"] == paper["text"])
    }

    @Test func snapshotRejectsParamsAndDistinguishesEmptyUnavailableAndHeldKeys() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let invalid = handler.handle(request(method: "read_stack_snapshot", params: ["level": .number(1)]))
        #expect(invalid.error?.code == -32602)
        #expect(host.snapshotCalls == 0)
        func read() -> [String: ControlJSONValue] {
            objectValue(handler.handle(request(method: "read_stack_snapshot")).result ?? .null)
        }
        let unavailable = read()
        #expect(unavailable["available"] == .bool(false))
        #expect(unavailable["depth"] == .null)
        #expect(unavailable["sessionID"] == .null)
        #expect(unavailable["model"] == .null)
        #expect(unavailable["rom"] == .null)
        #expect(unavailable["modifiers"] == .null)
        #expect(unavailable["ownerVerified"] == .bool(false))
        host.sample = CalculatorReadback(stack: .captured([]), pixels: [1], paper: .oversized)
        let empty = read()
        #expect(empty["available"] == .bool(true))
        #expect(empty["depth"] == .number(0))
        #expect(empty["levels"] == .array([]))
        #expect(empty["display"] == .object(["available": .bool(false)]))
        #expect(empty["printer"] == .object(["available": .bool(false), "reason": .string("byte_limit")]))
        _ = handler.handle(request(method: "hold_key", params: ["key": .string("one"), "down": .bool(true)]))
        let held = read()
        #expect(held["available"] == .bool(false))
        #expect(held["reason"] == .string("busy"))
        #expect(held["depth"] == .null)
        _ = handler.handle(request(method: "cancel"))
        #expect(read() == empty)
    }

    @Test func snapshotValidatesOwnershipBeforeAndAfterReadback() throws {
        let host = FakeControlHost()
        let identity = CalculatorSessionIdentity(model: HPEmu48LegacyModel50g, packedROM: Data())
        host.sample = CalculatorReadback(
            stack: .captured([]), pixels: nil, paper: .unavailable, identity: identity, modifiers: 4)
        final class Clock: @unchecked Sendable {
            var date = Date(timeIntervalSince1970: 1_000)
        }
        let clock = Clock()
        let handler = CalculatorControlHandler(
            host: host, now: { clock.date }, makeLockToken: { "private-token" })
        let owned = request(method: "read_stack_snapshot", params: ["token": .string("private-token")])
        #expect(handler.handle(owned).error?.code == -32602)
        _ = handler.handle(request(method: "lock_input", params: ["ttlMs": .number(1_000)]))
        for invalid: ControlJSONValue in [.string("wrong"), .string(""), .number(2), .null] {
            let result = handler.handle(request(method: "read_stack_snapshot", params: ["token": invalid]))
            #expect(result.error?.code == -32602)
        }
        #expect(host.snapshotCalls == 0)
        let plain = objectValue(handler.handle(request(method: "read_stack_snapshot")).result ?? .null)
        #expect(plain["ownerVerified"] == .bool(false))
        let response = handler.handle(owned)
        let fields = objectValue(response.result ?? .null)
        #expect(fields["ownerVerified"] == .bool(true))
        #expect(fields["sessionID"] == .string(identity.id.uuidString))
        #expect(fields["model"] == .string("HP50g"))
        #expect(fields["rom"] == .null)
        #expect(fields["modifiers"] == .number(4))
        let encoded = try JSONEncoder().encode(response)
        #expect(!String(decoding: encoded, as: UTF8.self).contains("private-token"))

        // Revoke a lock expiring during readback before the timer callback can acquire the gate.
        host.onSnapshot = { clock.date.addTimeInterval(1) }
        let expired = handler.handle(owned)
        #expect(expired.error?.code == -32602)
        #expect(expired.result == nil)
        #expect(handler.handle(owned).error?.code == -32602)
        #expect(host.snapshotCalls == 3)
        #expect(objectValue(handler.handle(request(method: "get_status")).result ?? .null)["inputLocked"] == .bool(false))
    }

    @Test func pressChecksSessionOnEveryTapAndRejectsLateWrites() {
        let host = FakeControlHost()
        let first = CalculatorSessionIdentity(model: HPEmu48LegacyModel50g, packedROM: Data())
        let second = CalculatorSessionIdentity(model: HPEmu48LegacyModel50g, packedROM: Data())
        host.sample.identity = first
        host.replaceAfterTap = second
        let handler = CalculatorControlHandler(host: host, makeLockToken: { "a" })
        var params: [String: ControlJSONValue] = [
            "sessionID": .string(first.id.uuidString), "keys": .array([.string("one"), .string("two")])
        ]
        func press() -> ControlResponse { handler.handle(request(method: "press_keys", params: params)) }
        #expect(press().error?.code == -32602)
        _ = handler.handle(request(method: "lock_input"))
        params["token"] = .string("a")
        params["sessionID"] = .string("not-a-uuid")
        #expect(press().error?.code == -32602)
        #expect(host.tappedKeys.isEmpty)
        params["sessionID"] = .string(first.id.uuidString)
        let partial = objectValue(press().result ?? .null)
        #expect(partial["accepted"] == .array([.string("one")]))
        #expect(partial["cancelled"] == .bool(true))
        let late = objectValue(press().result ?? .null)
        #expect(late["accepted"] == .array([]))
        #expect(late["cancelled"] == .bool(true))
        #expect(host.tappedKeys.map(\.0) == [.one])
        params["sessionID"] = .string(second.id.uuidString)
        #expect(objectValue(press().result ?? .null)["cancelled"] == .bool(false))
        #expect(host.tappedKeys.map(\.0) == [.one, .one, .two])
    }

    @Test func poweredOffSnapshotSharesOnlyIdentitiesWithLockOwner() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host, makeLockToken: { "a" })
        _ = handler.handle(request(method: "lock_input"))
        let owned = request(method: "read_stack_snapshot", params: ["token": .string("a")])
        let levels = [Data([1, 2, 3, 4, 5]), Data([15, 14, 13, 12, 11])]
        host.sample = CalculatorReadback(stack: .poweredOff(levels), pixels: nil, paper: .unavailable)
        let plain = objectValue(handler.handle(request(method: "read_stack_snapshot")).result ?? .null)
        let locked = objectValue(handler.handle(owned).result ?? .null)
        for sample in [plain, locked] {
            #expect(sample["available"] == .bool(false))
            #expect(sample["reason"] == .string("shutdown"))
            #expect(sample["depth"] == .null)
            #expect(sample["levels"] == .array([]))
        }
        #expect(plain["shutdownIdentities"] == nil)
        // Node hashed each level’s raw bytes with SHA-256 to catch Base64 hashing and reversed stack order.
        #expect(locked["shutdownIdentities"] == .array([
            .string("74f81fe167d99b4cb41d6d0ccda82278caee9f3e2f25d5e5a3936ff3dcec60d0"),
            .string("5d510a57fb2eb53062473ff6a04d47cef59354eee701c4b8c63c4068ecbe3f56")
        ]))
        host.sample = CalculatorReadback(stack: .unavailable("busy"), pixels: nil, paper: .unavailable)
        #expect(objectValue(handler.handle(owned).result ?? .null)["shutdownIdentities"] == nil)
    }

    @Test func poweredOffSnapshotBindsWakeBatchThroughRelease() {
        let host = FakeControlHost()
        let identity = CalculatorSessionIdentity(model: HPEmu48LegacyModel50g, packedROM: Data())
        var probe = BatchProgressProbe()
        host.sample = CalculatorReadback(stack: .poweredOff([]), pixels: nil, paper: .unavailable,
                                         identity: identity, inputProgress: probe.progress)
        let handler = CalculatorControlHandler(host: host, makeLockToken: { "a" })
        let token = ControlJSONValue.string("a")
        let id = ControlJSONValue.string(UUID().uuidString)
        func snapshot() -> [String: ControlJSONValue] {
            objectValue(handler.handle(request(method: "read_stack_snapshot", params: ["token": token])).result ?? .null)
        }
        _ = handler.handle(request(method: "lock_input"))
        #expect(snapshot()["shutdownIdentities"] == .array([]))
        let press = handler.handle(request(method: "press_keys", params: [
            "keys": .array([.string("on")]), "token": token, "sessionID": .string(identity.id.uuidString), "writeID": id
        ]))
        #expect(objectValue(press.result ?? .null)["accepted"] == .array([.string("on")]))
        probe.process([BatchProgressProbe.tap(.on)])
        host.sample = CalculatorReadback(stack: .captured([]), pixels: nil, paper: .unavailable,
                                         identity: identity, inputProgress: probe.progress)
        #expect(snapshot()["lastWriteID"] == nil)
        probe.process([])
        host.sample.inputProgress = probe.progress
        let awake = snapshot()
        #expect(awake["lastWriteID"] == id)
        #expect(awake["inputRevision"] == .number(1))
        #expect(awake["shutdownIdentities"] == nil)
    }

    @Test func snapshotBindsCompletedBatchToOwningSessionOnly() {
        let host = FakeControlHost()
        let first = CalculatorSessionIdentity(model: HPEmu48LegacyModel50g, packedROM: Data())
        let other = CalculatorSessionIdentity(model: HPEmu48LegacyModel50g, packedROM: Data())
        var probe = BatchProgressProbe()
        host.sample = CalculatorReadback(stack: .captured([]), pixels: nil, paper: .unavailable,
                                         identity: first, inputProgress: probe.progress)
        let handler = CalculatorControlHandler(host: host, makeLockToken: { "a" })
        let token = ControlJSONValue.string("a")
        let id = ControlJSONValue.string(UUID().uuidString)
        var params: [String: ControlJSONValue] = [
            "keys": .array([.string("one"), .string("two")]), "token": token, "writeID": id
        ]
        func snapshot() -> [String: ControlJSONValue] {
            objectValue(handler.handle(request(method: "read_stack_snapshot", params: ["token": token])).result ?? .null)
        }
        func press() -> ControlResponse { handler.handle(request(method: "press_keys", params: params)) }
        _ = handler.handle(request(method: "lock_input"))
        #expect(press().error?.code == -32602)
        params["sessionID"] = .string(first.id.uuidString)
        params["writeID"] = .string("broken")
        #expect(press().error?.code == -32602)
        #expect(host.tappedKeys.isEmpty)
        params["writeID"] = id
        #expect(snapshot()["inputRevision"] == .number(0))
        #expect(press().error == nil)
        #expect(snapshot()["lastWriteID"] == nil)
        probe.process([BatchProgressProbe.tap(.one), BatchProgressProbe.tap(.two)])
        probe.process([])
        host.sample.inputProgress = probe.progress
        #expect(snapshot()["inputRevision"] == .number(2))
        #expect(snapshot()["lastWriteID"] == nil)
        probe.process([])
        probe.process([.cancelControl])
        host.sample.inputProgress = probe.progress
        #expect(snapshot()["lastWriteID"] == id)
        let plain = handler.handle(request(method: "read_stack_snapshot"))
        #expect(objectValue(plain.result ?? .null)["lastWriteID"] == nil)
        host.sample.identity = other
        #expect(snapshot()["lastWriteID"] == nil)
        // A partial acceptance must discard the previous batch’s confirmation ID.
        host.sample.identity = first
        host.replaceAfterTap = other
        #expect(objectValue(press().result ?? .null)["cancelled"] == .bool(true))
        host.sample.identity = first
        #expect(snapshot()["lastWriteID"] == nil)
    }

    @Test func replacementPressCannotCompleteCancelledBatch() {
        let keys = KeyboardMatrixKey.targets(for: .two)
        let manual = KeyboardInputCommand.change(source: "keyboard", targets: keys, pressed: true)
        for substitute in [manual, BatchProgressProbe.tap(.two, id: 42)] {
            var probe = BatchProgressProbe()
            let start = probe.progress
            probe.process([BatchProgressProbe.tap(.one)])
            probe.process([])
            probe.process([BatchProgressProbe.tap(.two), .cancelControl, substitute])
            probe.process([.change(source: "keyboard", targets: keys, pressed: false)])
            #expect(probe.progress.presses == 2)
            #expect(!probe.progress.confirms(2, since: start))
        }

        // A manual key sharing the tap’s matrix bit makes edge provenance uncertain even if the tap completes.
        var merged = BatchProgressProbe()
        let start = merged.progress
        merged.process([manual, BatchProgressProbe.tap(.two)])
        merged.process([.change(source: "keyboard", targets: keys, pressed: false)])
        #expect(merged.progress.presses == 1)
        #expect(!merged.progress.confirms(1, since: start))

        var failed = BatchProgressProbe()
        failed.process([BatchProgressProbe.tap(.one)])
        failed.process([], accepted: false)
        #expect(failed.progress.presses == 1)
        #expect(!failed.progress.confirms(1, since: start))
    }

    @Test func snapshotSocketCarriesEntireReplyAboveOneMiB() throws {
        let host = FakeControlHost()
        let stack = Data(repeating: 15, count: ControlStackReadback.maximumNibbles)
        let paper = Data(repeating: 0, count: CalculatorReadback.maximumPaperBytes)
        host.sample = CalculatorReadback(
            stack: .captured([stack]), pixels: nil,
            paper: .captured(paperID: UUID(), rawData: paper)
        )
        let service = CalculatorControlService(handler: CalculatorControlHandler(host: host))
        let path = "/tmp/m50g-\(UUID().uuidString).sock"
        try service.start(at: path)
        defer { service.stop() }
        let client = try #require(openControlSocket(path))
        defer { close(client) }
        sendLine(client, #"{"jsonrpc":"2.0","id":12,"method":"read_stack_snapshot"}"#)
        let line = try #require(readControlLine(client, timeout: 5))
        #expect(line.count > 1 << 20)
        let response = try JSONDecoder().decode(ControlResponse.self, from: line)
        #expect(response.id == 12)
        let fields = objectValue(response.result ?? .null)
        #expect(fields["levels"] == .array([.object([
            "level": .number(1), "nibbleCount": .number(Double(stack.count)),
            "nibblesBase64": .string(stack.base64EncodedString())
        ])]))
        let printer = objectValue(fields["printer"] ?? .null)
        #expect(printer["rawBase64"] == .string(paper.base64EncodedString()))
    }

    @Test func cancelCallsHost() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "cancel"))

        #expect(response.error == nil)
        #expect(host.cancelCount == 1)
    }

    @Test func unknownMethodReturnsMethodNotFound() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let response = handler.handle(request(method: "nope"))

        #expect(response.error?.code == -32601)
    }

    @Test func socketRoundTripServesNewlineDelimitedJSON() throws {
        let host = FakeControlHost()
        host.romLoaded = true
        let handler = CalculatorControlHandler(host: host)
        let service = CalculatorControlService(handler: handler)
        let path = (NSTemporaryDirectory() as NSString)
            .appendingPathComponent("mac50g-control-\(UUID().uuidString).sock")
        try service.start(at: path)
        defer { service.stop() }

        let client = socket(AF_UNIX, SOCK_STREAM, 0)
        #expect(client >= 0)
        defer { close(client) }

        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        path.withCString { source in
            withUnsafeMutablePointer(to: &address.sun_path) { pointer in
                let destination = UnsafeMutableRawPointer(pointer)
                    .assumingMemoryBound(to: CChar.self)
                _ = memcpy(destination, source, strlen(source) + 1)
            }
        }
        let connectResult = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(client, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        #expect(connectResult == 0)

        let payload = Data(
            "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"get_status\"}\n".utf8)
        payload.withUnsafeBytes { raw in
            _ = send(client, raw.baseAddress, raw.count, 0)
        }

        var responseData = Data()
        var readBuffer = [UInt8](repeating: 0, count: 4096)
        var attempts = 0
        while !responseData.contains(0x0A) && attempts < 200 {
            let count = readBuffer.withUnsafeMutableBytes {
                read(client, $0.baseAddress, $0.count)
            }
            if count <= 0 { break }
            responseData.append(contentsOf: readBuffer[..<count])
            attempts += 1
            if !responseData.contains(0x0A) {
                Thread.sleep(forTimeInterval: 0.01)
            }
        }

        let newlineIndex = responseData.firstIndex(of: 0x0A)
        let line = newlineIndex.map { Data(responseData[..<$0]) }
        let decoded = try #require(line).flatMap {
            try JSONDecoder().decode(ControlResponse.self, from: $0)
        }
        #expect(decoded?.id == 7)
        let object = objectValue(decoded?.result ?? .null)
        #expect(object["romLoaded"] == .bool(true))
    }

    @Test func acceptedConnectionWaitsForDelayedFirstRequest() throws {
        let host = FakeControlHost()
        host.romLoaded = true
        let handler = CalculatorControlHandler(host: host)
        let service = CalculatorControlService(handler: handler)
        let path = "/tmp/m50g-\(UUID().uuidString).sock"
        try service.start(at: path)
        defer { service.stop() }

        let client = try #require(openControlSocket(path))
        defer { close(client) }
        Thread.sleep(forTimeInterval: 0.1)
        sendLine(client, #"{"jsonrpc":"2.0","id":3,"method":"get_capabilities"}"#)
        let line = try #require(readControlLine(client, timeout: 1))
        let response = try JSONDecoder().decode(ControlResponse.self, from: line)
        #expect(response.error == nil)
        #expect(response.id == 3)
    }

    @Test func peerDisconnectWhileWritingResponseDoesNotBreakService() throws {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let service = CalculatorControlService(handler: handler)
        let path = "/tmp/m50g-\(UUID().uuidString).sock"
        try service.start(at: path)
        defer { service.stop() }

        let closing = try #require(openControlSocket(path))
        sendLine(closing, """
        {"jsonrpc":"2.0","id":1,"method":"press_keys","params":{"keys":["one","two"],"intervalMs":400}}
        """)
        let tapDeadline = Date().addingTimeInterval(2)
        while host.tappedKeys.isEmpty && Date() < tapDeadline {
            Thread.sleep(forTimeInterval: 0.01)
        }
        #expect(host.tappedKeys.map(\.0) == [.one])
        close(closing)

        // Wait for the press_keys reply after disconnect. Without SIGPIPE suppression the test process would exit.
        Thread.sleep(forTimeInterval: 0.6)

        let next = try #require(openControlSocket(path))
        defer { close(next) }
        sendLine(next, #"{"jsonrpc":"2.0","id":2,"method":"get_capabilities"}"#)
        let line = try #require(readControlLine(next, timeout: 2))
        let response = try JSONDecoder().decode(ControlResponse.self, from: line)
        #expect(response.error == nil)
    }

    @Test func cancelDuringInjectedWaitDropsKeysNotYetPressed() {
        let host = FakeControlHost()
        host.sample = CalculatorReadback(stack: .captured([]), pixels: nil, paper: .unavailable)
        let entered = DispatchSemaphore(value: 0)
        let release = DispatchSemaphore(value: 0)
        let handler = CalculatorControlHandler(
            host: host,
            waitForKeyInterval: { _ in
                entered.signal()
                release.wait()
            }
        )
        let box = ResponseBox()
        let finished = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            box.response = handler.handle(request(
                method: "press_keys",
                params: [
                    "keys": .array([.string("one"), .string("two"), .string("three")]),
                    "intervalMs": .number(1_000),
                ]
            ))
            finished.signal()
        }
        #expect(entered.wait(timeout: .now() + 1) == .success)
        let sample = objectValue(handler.handle(request(method: "read_stack_snapshot")).result ?? .null)
        #expect(sample["available"] == .bool(false))
        #expect(sample["reason"] == .string("busy"))
        let cancel = handler.handle(request(method: "cancel"))
        #expect(cancel.error == nil)
        release.signal()
        #expect(finished.wait(timeout: .now() + 1) == .success)
        let object = objectValue(box.response?.result ?? .null)
        #expect(object["cancelled"] == .bool(true))
        #expect(object["accepted"] == .array([.string("one")]))
        #expect(host.tappedKeys.map(\.0) == [.one])
    }

    @Test func defaultIntervalWaitReturnsWhenCancelled() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let box = ResponseBox()
        let finished = DispatchSemaphore(value: 0)
        let started = Date()
        DispatchQueue.global().async {
            box.response = handler.handle(request(
                method: "press_keys",
                params: [
                    "keys": .array([.string("one"), .string("two"), .string("three")]),
                    "intervalMs": .number(2_000),
                ]
            ))
            finished.signal()
        }
        let deadline = Date().addingTimeInterval(1)
        while host.tappedKeys.isEmpty && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.01)
        }
        #expect(host.tappedKeys.map(\.0) == [.one])
        #expect(handler.handle(request(method: "cancel")).error == nil)
        #expect(finished.wait(timeout: .now() + 1) == .success)
        #expect(Date().timeIntervalSince(started) < 1)
        let object = objectValue(box.response?.result ?? .null)
        #expect(object["cancelled"] == .bool(true))
        #expect(object["accepted"] == .array([.string("one")]))
    }

    @Test func secondConnectionCanCancelWhilePressKeysWaits() throws {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        let service = CalculatorControlService(handler: handler)
        // sockaddr_un.sun_path holds only 104 bytes. The system temporary path plus a UUID would overflow it.
        let path = "/tmp/m50g-\(UUID().uuidString).sock"
        try service.start(at: path)
        defer { service.stop() }

        let press = try #require(openControlSocket(path))
        defer { close(press) }
        sendLine(press, """
        {"jsonrpc":"2.0","id":1,"method":"press_keys","params":{"keys":["one","two","three","add"],"intervalMs":1500}}
        """)
        let started = Date()
        let firstTap = Date().addingTimeInterval(1)
        while host.tappedKeys.isEmpty && Date() < firstTap {
            Thread.sleep(forTimeInterval: 0.01)
        }
        #expect(host.tappedKeys.map(\.0) == [.one])

        let cancel = try #require(openControlSocket(path))
        defer { close(cancel) }
        sendLine(cancel, #"{"jsonrpc":"2.0","id":2,"method":"cancel"}"#)
        let cancelLine = try #require(readControlLine(cancel, timeout: 0.8))
        let cancelResponse = try JSONDecoder().decode(ControlResponse.self, from: cancelLine)
        #expect(cancelResponse.error == nil)
        #expect(Date().timeIntervalSince(started) < 1)

        let pressLine = try #require(readControlLine(press, timeout: 1))
        let pressResponse = try JSONDecoder().decode(ControlResponse.self, from: pressLine)
        let object = objectValue(pressResponse.result ?? .null)
        #expect(object["cancelled"] == .bool(true))
        #expect(object["accepted"] == .array([.string("one")]))
        #expect(host.tappedKeys.map(\.0) == [.one])
    }

    @Test func lockInputRequiresMatchingTokenAndExpires() {
        let host = FakeControlHost()
        let recorder = LockFeedbackRecorder()
        final class Clock: @unchecked Sendable {
            var date = Date(timeIntervalSince1970: 1_000)
        }
        let clock = Clock()
        let handler = CalculatorControlHandler(
            host: host,
            now: { clock.date },
            makeLockToken: { "token-a" },
            userInputLockFeedback: { locked in recorder.record(locked) }
        )

        let first = handler.handle(request(method: "lock_input"))
        #expect(first.error == nil)
        let locked = objectValue(first.result ?? .null)
        #expect(locked["token"] == .string("token-a"))
        #expect(locked["locked"] == .bool(true))
        #expect(host.userCancelCount == 1)

        let second = handler.handle(request(method: "lock_input"))
        #expect(second.error?.code == -32602)

        let wrong = handler.handle(request(
            method: "unlock_input",
            params: ["token": .string("other")]
        ))
        #expect(wrong.error?.code == -32602)
        let missing = handler.handle(request(method: "unlock_input"))
        #expect(missing.error?.code == -32602)
        let statusWhileLocked = handler.handle(request(method: "get_status"))
        #expect(objectValue(statusWhileLocked.result ?? .null)["inputLocked"] == .bool(true))

        let unlocked = handler.handle(request(
            method: "unlock_input",
            params: ["token": .string("token-a")]
        ))
        #expect(objectValue(unlocked.result ?? .null)["locked"] == .bool(false))
        let again = handler.handle(request(method: "unlock_input"))
        #expect(again.error == nil)

        _ = handler.handle(request(method: "lock_input", params: ["ttlMs": .number(1_000)]))
        clock.date = clock.date.addingTimeInterval(1)
        let expired = handler.handle(request(method: "get_status"))
        #expect(objectValue(expired.result ?? .null)["inputLocked"] == .bool(false))
        #expect(recorder.events == [true, false, true, false])
        #expect(host.userCancelCount == 2)
    }

    @MainActor @Test func inputLockAndLocalStopGateKeyboardAndMouse() async throws {
        _ = NSApplication.shared
        let bounds = NSRect(x: 0, y: 0, width: 460, height: 600)
        let window = NSWindow(contentRect: bounds, styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let root = CalculatorKeyboardView(frame: bounds)
        let panel = HP50gKeyboardPanel(frame: bounds)
        root.addSubview(panel)
        window.contentView = root
        try #require(window.makeFirstResponder(root))
        root.layoutSubtreeIfNeeded()

        // Offscreen with no ROM. Stub only foreground and device readiness to exercise real lock and responder routing.
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let coordinator = CalculatorKeyboardCoordinator(
            session: session, rootView: root, panel: panel, inputReady: { _, _ in true })
        defer { coordinator.cancelInput() }
        let handler = CalculatorControlHandler(host: session, makeLockToken: { "owner" })
        let eight = try #require(panel.subviews.compactMap { $0 as? CalculatorKeyControl }
            .first { $0.calculatorKey == .eight })
        let center = eight.convert(NSPoint(x: eight.bounds.midX, y: eight.bounds.midY), to: nil)
        func mouse(_ type: NSEvent.EventType) throws -> NSEvent {
            try #require(NSEvent.mouseEvent(with: type, location: center, modifierFlags: [],
                timestamp: 0, windowNumber: window.windowNumber, context: nil,
                eventNumber: 1, clickCount: 1, pressure: 1))
        }
        func keyboard(_ type: NSEvent.EventType) throws -> NSEvent {
            try #require(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [],
                timestamp: 0, windowNumber: window.windowNumber, context: nil,
                characters: "7", charactersIgnoringModifiers: "7", isARepeat: false, keyCode: 26))
        }
        func pressBoth() throws {
            root.keyDown(with: try keyboard(.keyDown))
            eight.mouseDown(with: try mouse(.leftMouseDown))
        }
        // Check after the host’s main-queue lock notification instead of guessing a delay.
        func drainFeedback() async {
            await withCheckedContinuation { continuation in
                DispatchQueue.main.async { continuation.resume() }
            }
        }

        try pressBoth()
        #expect(root.activeKeys == [.seven, .eight])
        #expect(handler.handle(request(method: "lock_input")).error == nil)
        await drainFeedback()
        #expect(root.activeKeys.isEmpty)
        #expect(!eight.externalPressed)
        try pressBoth()
        #expect(root.activeKeys.isEmpty)
        #expect(!eight.accessibilityPerformPress())
        let hold = request(method: "hold_key", params: [
            "token": .string("owner"), "key": .string("alpha"), "down": .bool(true),
        ])
        #expect(handler.handle(hold).error == nil)

        handler.stopInput()
        await drainFeedback()
        let status = objectValue(handler.handle(request(method: "get_status")).result ?? .null)
        #expect(status["inputLocked"] == .bool(false))
        #expect(status["heldKeys"] == .array([]))
        #expect(handler.handle(hold).error != nil)
        eight.mouseDragged(with: try mouse(.leftMouseDragged))
        #expect(root.activeKeys.isEmpty)
        try pressBoth()
        #expect(root.activeKeys == [.seven, .eight])
        root.keyUp(with: try keyboard(.keyUp))
        #expect(root.activeKeys == [.eight])
        eight.mouseUp(with: try mouse(.leftMouseUp))
        #expect(root.activeKeys.isEmpty)
    }

    @Test func socketRequiresOwnerForTapsHoldsAndCancellation() throws {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host, makeLockToken: { "a" })
        let service = CalculatorControlService(handler: handler)
        let path = "/tmp/m50g-\(UUID().uuidString).sock"
        try service.start(at: path)
        defer { service.stop() }
        let owner = try #require(openControlSocket(path))
        defer { close(owner) }
        let other = try #require(openControlSocket(path))
        defer { close(other) }

        func call(_ client: Int32, _ method: String, _ params: String = "{}") throws -> ControlResponse {
            sendLine(client, """
            {"jsonrpc":"2.0","id":1,"method":"\(method)","params":\(params)}
            """)
            let line = try #require(readControlLine(client, timeout: 1))
            return try JSONDecoder().decode(ControlResponse.self, from: line)
        }

        let locked = try call(owner, "lock_input")
        #expect(objectValue(locked.result ?? .null)["token"] == .string("a"))
        let invalidSnapshot = try call(other, "read_stack_snapshot", #"{"token":"b"}"#)
        #expect(invalidSnapshot.error?.code == -32602)
        let validSnapshot = try call(owner, "read_stack_snapshot", #"{"token":"a"}"#)
        #expect(objectValue(validSnapshot.result ?? .null)["ownerVerified"] == .bool(true))
        let held = try call(owner, "hold_key", #"{"token":"a","key":"alpha","down":true}"#)
        #expect(objectValue(held.result ?? .null)["changed"] == .bool(true))
        let before = host.cancelCount
        let refused = try call(other, "press_keys", #"{"keys":["one"]}"#)
        #expect(refused.error?.code == -32602)
        let release = try call(other, "hold_key", #"{"token":"b","key":"alpha","down":false}"#)
        #expect(release.error?.code == -32602)
        let cancel = try call(other, "cancel")
        #expect(objectValue(cancel.result ?? .null)["cancelled"] == .bool(false))
        #expect(host.cancelCount == before)
        #expect(host.heldKeys.map(\.1) == [true])
        let press = try call(owner, "press_keys", #"{"token":"a","keys":["two"]}"#)
        #expect(press.error == nil)
        #expect(host.tappedKeys.map(\.0) == [.two])
        let unlocked = try call(owner, "unlock_input", #"{"token":"a"}"#)
        #expect(unlocked.error == nil)
        #expect(host.cancelCount == before + 1)
    }

    @Test func stopInputRequiresOwnerAndKeepsLockReadOnlyUntilUnlock() {
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(host: host)
        func call(_ method: String, _ params: [String: ControlJSONValue] = [:]) -> ControlResponse {
            handler.handle(request(method: method, params: params))
        }
        #expect(call("cancel", ["stopInput": .bool(true)]).error?.code == -32602)
        let token = objectValue(call("lock_input").result ?? .null)["token"] ?? .null
        let stop: [String: ControlJSONValue] = ["token": token, "stopInput": .bool(true)]
        let press: [String: ControlJSONValue] = ["token": token, "keys": .array([.string("one")])]
        let hold: [String: ControlJSONValue] = ["token": token, "key": .string("alpha"), "down": .bool(true)]
        #expect(call("cancel", ["token": token, "stopInput": .string("yes")]).error?.code == -32602)
        let foreign = call("cancel", ["token": .string("wrong"), "stopInput": .bool(true)])
        #expect(objectValue(foreign.result ?? .null)["ok"] == .bool(false))
        #expect(call("cancel", ["token": token]).error == nil)
        #expect(call("press_keys", press).error == nil)
        #expect(call("hold_key", hold).error == nil)
        let cancellations = host.cancelCount
        #expect(call("cancel", stop).result == .object(["ok": .bool(true), "inputStopped": .bool(true)]))
        #expect(host.cancelCount == cancellations + 1)
        let status = objectValue(call("get_status").result ?? .null)
        #expect(status["inputLocked"] == .bool(true))
        #expect(status["heldKeys"] == .array([]))
        #expect(call("lock_input").error?.code == -32602)
        let read = call("read_stack_snapshot", ["token": token])
        #expect(objectValue(read.result ?? .null)["ownerVerified"] == .bool(true))
        // A late ordinary cancel cannot restore writes. Repeated termination requests must get the same acknowledgment.
        #expect(call("cancel", ["token": token, "stopInput": .bool(false)]).error == nil)
        #expect(call("press_keys", press).error?.code == -32602)
        #expect(call("hold_key", hold).error?.code == -32602)
        #expect(call("cancel", stop).result == .object(["ok": .bool(true), "inputStopped": .bool(true)]))
        #expect(host.tappedKeys.map(\.0) == [.one])
        #expect(host.heldKeys.map(\.0) == [.alpha])
        #expect(call("unlock_input", ["token": token]).error == nil)
        let next = objectValue(call("lock_input").result ?? .null)["token"] ?? .null
        #expect(objectValue(call("cancel", stop).result ?? .null)["ok"] == .bool(false))
        #expect(call("press_keys", ["token": next, "keys": .array([.string("two")])]).error == nil)
        #expect(host.tappedKeys.map(\.0) == [.one, .two])
    }

    @Test func expirationCancelsHeldKeysAndReturnsOnlyAcceptedPrefix() {
        final class Clock: @unchecked Sendable {
            var date = Date(timeIntervalSince1970: 100)
        }
        let clock = Clock()
        let host = FakeControlHost()
        let handler = CalculatorControlHandler(
            host: host,
            waitForKeyInterval: { _ in clock.date.addTimeInterval(181) },
            now: { clock.date }, makeLockToken: { "a" }
        )
        _ = handler.handle(request(method: "lock_input"))
        let hold = request(method: "hold_key", params: [
            "token": .string("a"), "key": .string("leftShift"), "down": .bool(true)
        ])
        #expect(handler.handle(hold).error == nil)
        let before = host.cancelCount
        let sequence = request(method: "press_keys", params: [
            "token": .string("a"), "keys": .array([.string("one"), .string("two")]),
            "intervalMs": .number(10)
        ])
        let result = objectValue(handler.handle(sequence).result ?? .null)
        #expect(result["cancelled"] == .bool(true))
        #expect(result["accepted"] == .array([.string("one")]))
        #expect(host.cancelCount == before + 1)
        #expect(handler.handle(sequence).error?.code == -32602)
        #expect(handler.handle(hold).error?.code == -32602)
        _ = handler.handle(request(method: "press_keys", params: ["keys": .array([.string("three")])]))
        #expect(host.tappedKeys.map(\.0) == [.one, .three])
    }

    @Test func localStopRevokesActiveSequenceDuringOwnerChange() {
        let host = FakeControlHost()
        let entered = DispatchSemaphore(value: 0)
        let resume = DispatchSemaphore(value: 0)
        let finished = DispatchSemaphore(value: 0)
        let handler = CalculatorControlHandler(host: host, waitForKeyInterval: { _ in
            entered.signal()
            resume.wait()
        })
        let lock = objectValue(handler.handle(request(method: "lock_input")).result ?? .null)
        let box = ResponseBox()
        DispatchQueue.global().async {
            box.response = handler.handle(request(method: "press_keys", params: [
                "token": lock["token"] ?? .null, "keys": .array([.string("one"), .string("two")]),
                "intervalMs": .number(100)
            ]))
            finished.signal()
        }
        #expect(entered.wait(timeout: .now() + 1) == .success)
        handler.stopInput()
        let next = handler.handle(request(method: "lock_input"))
        #expect(next.error == nil)
        resume.signal()
        #expect(finished.wait(timeout: .now() + 1) == .success)
        #expect(objectValue(box.response?.result ?? .null)["cancelled"] == .bool(true))
        #expect(host.tappedKeys.map(\.0) == [.one])
        let late = handler.handle(request(method: "press_keys", params: [
            "token": lock["token"] ?? .null, "keys": .array([.string("three")])
        ]))
        #expect(late.error?.code == -32602)
    }

    @Test func staleCancelTokenDoesNotCancelNewInputLockOwner() {
        let host = FakeControlHost()
        final class Clock: @unchecked Sendable {
            var date = Date(timeIntervalSince1970: 1_000)
        }
        final class Tokens: @unchecked Sendable {
            private var values = ["token-a", "token-b"]
            func next() -> String { values.removeFirst() }
        }
        let clock = Clock()
        let tokens = Tokens()
        let handler = CalculatorControlHandler(
            host: host,
            now: { clock.date },
            makeLockToken: { tokens.next() },
            userInputLockFeedback: { _ in }
        )

        _ = handler.handle(request(method: "lock_input", params: ["ttlMs": .number(1_000)]))
        clock.date = clock.date.addingTimeInterval(1)
        _ = handler.handle(request(method: "get_status"))
        let second = handler.handle(request(method: "lock_input"))
        #expect(objectValue(second.result ?? .null)["token"] == .string("token-b"))

        let before = host.cancelCount
        let oldOwner = ["token": ControlJSONValue.string("token-a")]
        for method in ["read_stack_snapshot", "unlock_input"] {
            #expect(handler.handle(request(method: method, params: oldOwner)).error?.code == -32602)
        }
        #expect(host.snapshotCalls == 0)
        let snapshot = handler.handle(request(method: "read_stack_snapshot", params: ["token": .string("token-b")]))
        #expect(objectValue(snapshot.result ?? .null)["ownerVerified"] == .bool(true))
        let stale = handler.handle(request(
            method: "cancel",
            params: ["token": .string("token-a")]
        ))
        #expect(objectValue(stale.result ?? .null)["cancelled"] == .bool(false))
        #expect(host.cancelCount == before)

        let valid = handler.handle(request(
            method: "cancel",
            params: ["token": .string("token-b")]
        ))
        #expect(objectValue(valid.result ?? .null)["ok"] == .bool(true))
        #expect(host.cancelCount == before + 1)
    }
}

private final class LockFeedbackRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [Bool] = []

    func record(_ locked: Bool) {
        lock.lock()
        stored.append(locked)
        lock.unlock()
    }

    var events: [Bool] {
        lock.lock()
        defer { lock.unlock() }
        return stored
    }
}

private final class ResponseBox: @unchecked Sendable {
    var response: ControlResponse?
}

private func unrecognizedInkPixels() -> [UInt8] {
    var pixels = [UInt8](repeating: 0, count: 131 * 80)
    // Ink on the bottom row alone cannot fit any glyph height, ensuring no match.
    pixels[79 * 131] = 1
    return pixels
}

private func openControlSocket(_ path: String) -> Int32? {
    let client = socket(AF_UNIX, SOCK_STREAM, 0)
    guard client >= 0 else { return nil }
    var noSigPipe: Int32 = 1
    _ = setsockopt(
        client, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe,
        socklen_t(MemoryLayout<Int32>.size))
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let copied = path.withCString { source -> Bool in
        withUnsafeMutablePointer(to: &address.sun_path) { pointer in
            let destination = UnsafeMutableRawPointer(pointer)
                .assumingMemoryBound(to: CChar.self)
            let length = strlen(source)
            guard length < 104 else { return false }
            memcpy(destination, source, length + 1)
            return true
        }
    }
    guard copied else {
        close(client)
        return nil
    }
    let connected = withUnsafePointer(to: &address) { pointer in
        pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            connect(client, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
        }
    }
    guard connected == 0 else {
        close(client)
        return nil
    }
    var timeout = timeval(tv_sec: 0, tv_usec: 200_000)
    _ = setsockopt(
        client, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
    return client
}

private func sendLine(_ fd: Int32, _ text: String) {
    var line = text
    if !line.hasSuffix("\n") { line.append("\n") }
    let data = Data(line.utf8)
    data.withUnsafeBytes { raw in
        _ = send(fd, raw.baseAddress, raw.count, 0)
    }
}

private func readControlLine(_ fd: Int32, timeout: TimeInterval) -> Data? {
    var response = Data()
    let deadline = Date().addingTimeInterval(timeout)
    var buffer = [UInt8](repeating: 0, count: 4096)
    while Date() < deadline {
        let count = buffer.withUnsafeMutableBytes {
            read(fd, $0.baseAddress, $0.count)
        }
        if count > 0 {
            response.append(contentsOf: buffer[..<count])
            if buffer[..<count].contains(0x0A) { break }
        }
    }
    guard let newline = response.firstIndex(of: 0x0A) else { return nil }
    return Data(response[..<newline])
}
