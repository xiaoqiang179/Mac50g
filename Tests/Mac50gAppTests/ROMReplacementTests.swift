import Emu48LegacyCore
@testable import Mac50gHost
import XCTest
@testable import Mac50g

final class ROMReplacementTests: XCTestCase {
    private let q = HPEmu48LegacyModel50g
    private let gx = HPEmu48LegacyModel48GX

    @MainActor
    func testFirstLoadAndSameROMReuseSessionThenRetireOldWorker() async throws {
        var rom = Data(repeating: 0xff, count: 2_097_152)
        rom[0] = 0xf6 // GOTO self-loop.
        let gxROM = Data(repeating: 0x32, count: 524_288)
        let current: EmulatorSession
        weak var previous: EmulatorSession?
        do {
            let old = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
            previous = old
            let first = try old.replacingROM(rom, model: q)
            XCTAssertTrue(first.session === old)
            XCTAssertEqual(first.result.memory, .fresh)
            let identity = try XCTUnwrap(old.copyCalculatorReadback().identity)
            XCTAssertEqual(identity.model, "HP50g")
            XCTAssertNil(identity.rom) // A valid image size alone cannot establish ROM trust.
            old.start { _ in }
            old.holdKey(.enter, down: true)
            try await Task.sleep(for: .milliseconds(40))
            let before = old.copyControlState().state.cycles
            XCTAssertGreaterThan(before, 0)
            let same = try old.replacingROM(rom, model: q)
            XCTAssertTrue(same.session === old)
            XCTAssertEqual(same.result.memory, .restored)
            XCTAssertEqual(old.copyCalculatorReadback().identity?.id, identity.id)
            XCTAssertGreaterThanOrEqual(old.copyControlState().state.cycles, before)
            old.holdKey(.enter, down: true)
            current = try old.replacingROM(gxROM, model: gx).session
            XCTAssertFalse(old.hasLoadedROM)
            XCTAssertFalse(old.isROMLoaded())
            XCTAssertNil(old.copyCalculatorReadback().identity)
            XCTAssertFalse(old.enqueueControlTap(.enter, holdMilliseconds: 60, sessionID: identity.id))
            XCTAssertNil(old.peekMemory(at: 0))
            XCTAssertNil(old.copyLCDPixels())
            XCTAssertNil(old.copyPrinterRawDataForControl())
            XCTAssertEqual(old.readStackDepth().0, HPEmu48LegacyStatusROMNotLoaded)
            XCTAssertEqual(old.readStackLevel(1, capacity: 64).0, HPEmu48LegacyStatusROMNotLoaded)
            XCTAssertThrowsError(try old.replacingROM(rom, model: q))
            XCTAssertThrowsError(try old.resetMachineMemory())
            old.setMatrixKey(output: 0, input: 0x8000, pressed: true)
            old.cancelKeyboardInput()
            old.stop()
        }
        XCTAssertNil(previous)
        XCTAssertTrue(current.isCurrentROM(gxROM, model: gx))
        XCTAssertTrue(current.isROMLoaded())
        let identity = try XCTUnwrap(current.copyCalculatorReadback().identity)
        XCTAssertEqual(identity.model, "HP48GX")
        XCTAssertNil(identity.rom)
        XCTAssertEqual(current.peekMemory(at: 0), 2)
        XCTAssertEqual(current.copyLCDPixels()?.count, 131 * 64)
        var state = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&state)
        XCTAssertEqual(state.onKeyMask, 0)
        XCTAssertTrue(withUnsafeBytes(of: state.keyboardRows) { $0.allSatisfy { $0 == 0 } })
        current.stop()
    }

    @MainActor
    func testResetInvalidatesQueuedSessionEvenWhenROMBytesMatch() throws {
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        defer { session.stop() }
        var rom = Data(repeating: 0xff, count: 2_097_152)
        rom[0] = 0xf6 // Loop only to test real worker session boundaries.
        _ = try session.replacingROM(rom, model: q)
        let before = try XCTUnwrap(session.copyCalculatorReadback().identity)
        XCTAssertFalse(session.enqueueControlTap(.one, holdMilliseconds: 60, sessionID: before.id))
        session.start { _ in }
        XCTAssertTrue(session.enqueueControlTap(.one, holdMilliseconds: 60, sessionID: before.id))
        _ = try session.resetMachineMemory()
        let after = try XCTUnwrap(session.copyCalculatorReadback().identity)
        XCTAssertNotEqual(before.id, after.id)
        session.start { _ in }
        XCTAssertFalse(session.enqueueControlTap(.two, holdMilliseconds: 60, sessionID: before.id))
        XCTAssertTrue(session.enqueueControlTap(.two, holdMilliseconds: 60, sessionID: after.id))
    }

    #if DEBUG
    @MainActor
    func testWorkerDropsQueuedSuffixAcrossLockHandoffAndPreservesNewRepeatedKey() throws {
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        var rom = Data(repeating: 0xff, count: 2_097_152)
        rom[0] = 0xf6
        _ = try session.replacingROM(rom, model: q)
        let identity = try XCTUnwrap(session.copyCalculatorReadback().identity)
        let handler = CalculatorControlHandler(host: session,
            visualKeyFeedback: { _, _ in }, clearVisualFeedback: {}, userInputLockFeedback: { _ in })
        func lock() throws -> ControlJSONValue {
            let response = handler.handle(ControlRequest(jsonrpc: "2.0", id: 1, method: "lock_input", params: nil))
            var token: ControlJSONValue?
            if case let .object(result) = response.result { token = result["token"] }
            return try XCTUnwrap(token)
        }
        func press(_ token: ControlJSONValue, _ keys: [String]) {
            let response = handler.handle(ControlRequest(jsonrpc: "2.0", id: 1, method: "press_keys",
                params: ["token": token, "sessionID": .string(identity.id.uuidString),
                         "keys": .array(keys.map(ControlJSONValue.string)), "holdMs": .number(60)]))
            XCTAssertEqual(response.result, .object(["accepted": .array(keys.map(ControlJSONValue.string)),
                                                    "cancelled": .bool(false), "rejected": .array([])]))
        }
        // Only the worker records edges. Read after stop. Pause on the first press to hand off both locks safely.
        final class Trace: @unchecked Sendable { var edges: [KeyboardMatrixChange] = [] }
        let trace = Trace()
        let entered = DispatchSemaphore(value: 0)
        let resume = DispatchSemaphore(value: 0)
        let finished = DispatchSemaphore(value: 0)
        defer { resume.signal(); session.stop(); session.setMatrixObserver(nil) }
        session.setMatrixObserver { edge in
            trace.edges.append(edge)
            if trace.edges.count == 1 {
                entered.signal()
                _ = resume.wait(timeout: .now() + 3)
            }
            if trace.edges.count == 6 { finished.signal() }
        }
        session.start { _ in }
        let old = try lock()
        press(old, ["one", "two"])
        XCTAssertEqual(entered.wait(timeout: .now() + 1), .success)
        // Reject requests arriving after termination even while the previous token is outstanding.
        let stop = handler.handle(ControlRequest(jsonrpc: "2.0", id: 1, method: "cancel",
                                                params: ["token": old, "stopInput": .bool(true)]))
        XCTAssertEqual(stop.result, .object(["ok": .bool(true), "inputStopped": .bool(true)]))
        let delayed = handler.handle(ControlRequest(jsonrpc: "2.0", id: 1, method: "press_keys",
            params: ["token": old, "sessionID": .string(identity.id.uuidString),
                     "keys": .array([.string("four")])]))
        XCTAssertEqual(delayed.error?.code, -32602)
        handler.stopInput()
        let new = try lock()
        press(new, ["three", "three"])
        let late = handler.handle(ControlRequest(jsonrpc: "2.0", id: 1, method: "cancel",
                                                params: ["token": old]))
        XCTAssertEqual(late.result, .object(["ok": .bool(false), "cancelled": .bool(false)]))
        resume.signal()
        XCTAssertEqual(finished.wait(timeout: .now() + 2), .success)
        session.stop()
        let keys: [HP50gKey] = [.one, .three, .three]
        let expected: [KeyboardMatrixChange] = try keys.flatMap { key in
            let target = try XCTUnwrap(KeyboardMatrixKey.targets(for: key).first)
            return [KeyboardMatrixChange(key: target, pressed: true), KeyboardMatrixChange(key: target, pressed: false)]
        }
        XCTAssertEqual(trace.edges, expected)
    }
    #endif

    @MainActor
    func testLocal50gReadbackTracksROMAndLatchedModifiersAfterRelease() throws {
        guard let path = ProcessInfo.processInfo.environment["HP50G_ROM"] else {
            throw XCTSkip("Set HP50G_ROM to check latched modifiers on 2.15.")
        }
        let rom = try EmulatorSession.prepareROM(at: URL(fileURLWithPath: path), model: q)
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        defer { session.stop() }
        _ = try session.replacingROM(rom, model: q)
        let identity = try XCTUnwrap(session.copyCalculatorReadback().identity)
        XCTAssertEqual(identity.model, "HP50g")
        guard MachineStateStore.hexDigest(of: rom) ==
            "b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca" else {
            XCTAssertNil(identity.rom)
            return
        }
        XCTAssertEqual(identity.rom, "2.15")
        let profile = try XCTUnwrap(hpemu48_legacy_current_model_info()).pointee
        var machine = ModelDebugMachine(sampleCycles: UInt64(profile.cyclesPerSample),
                                        deadline: .now + .seconds(20))
        func tap(_ key: HP50gKey) throws {
            try machine.tap(XCTUnwrap(KeyboardMatrixKey.targets(for: key).first),
                            releaseMilliseconds: key == .soft6 ? 3_800 : 300)
        }
        try machine.advance(milliseconds: 3_500)
        try tap(.soft6)
        try tap(.soft6)
        // The ROM may still await a key after the queue drains. Neither pending nor LCD body text alone can tell us.
        let steps: [(HP50gKey, UInt8)] = [
            (.leftShift, 1), (.leftShift, 0), (.rightShift, 2), (.rightShift, 0),
            (.alpha, 4), (.alpha, 4), (.alpha, 0)
        ]
        for (key, expected) in steps {
            try tap(key)
            let sample = session.copyCalculatorReadback()
            XCTAssertEqual(sample.identity?.id, identity.id)
            XCTAssertFalse(session.copyControlState().keyboardPending)
            XCTAssertEqual(sample.modifiers, expected, key.rawValue)
        }
    }

    @MainActor
    func testCorruptEnvelopeAndInvalidCoreStateLeaveSourceAndBadFileIntact() throws {
        let support = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: support) }
        let from = Data(repeating: 0x43, count: 524_288)
        let to = Data(repeating: 0x88, count: 2_097_152)
        let old = EmulatorSession(audioEnabled: false, model: gx, applicationSupport: support)
        defer { old.stop() }
        _ = try old.replacingROM(from, model: gx)
        let target = try EmulatorSession.stateStores(for: q, applicationSupport: support).machine
        let destination = target.stateURL(forROM: to)
        try target.save(payload: Data([0x01]), forROM: to)
        let validEnvelope = try Data(contentsOf: destination)
        for bad in [Data([0x00]), validEnvelope] {
            try bad.write(to: destination)
            XCTAssertThrowsError(try old.replacingROM(to, model: q)) { error in
                guard case EmulatorSession.ReplacementError.invalidSavedState = error else {
                    return XCTFail("Unexpected error: \(error)")
                }
            }
            XCTAssertTrue(old.isCurrentROM(from, model: gx))
            XCTAssertEqual(hpemu48_legacy_current_model_info()?.pointee.model, gx)
            XCTAssertEqual(old.peekMemory(at: 0), 3)
            XCTAssertEqual(try Data(contentsOf: destination), bad)
        }
    }

    @MainActor
    func testPreviousStateWriteFailureAbortsBeforeUnloading() throws {
        let support = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: support) }
        let session = EmulatorSession(audioEnabled: false, applicationSupport: support)
        let from = Data(repeating: 0x41, count: 2_097_152)
        _ = try session.replacingROM(from, model: q)
        let root = support.appendingPathComponent("Mac50g")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try Data([0]).write(to: root.appendingPathComponent("States"))
        XCTAssertThrowsError(try session.replacingROM(Data(count: 524_288), model: gx))
        XCTAssertTrue(session.isCurrentROM(from, model: q))
        XCTAssertTrue(session.isROMLoaded())
        XCTAssertEqual(session.peekMemory(at: 0), 1)
    }

    @MainActor
    func testLocalROMRoundTripPreservesGXCalculation() throws {
        let env = ProcessInfo.processInfo.environment
        guard let gxPath = env["HP48GX_ROM"], let qPath = env["HP50G_ROM"] else {
            throw XCTSkip("Set HP48GX_ROM and HP50G_ROM to verify handoff in one process.")
        }
        let support = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: support) }
        let gxROM = try EmulatorSession.prepareROM(at: URL(fileURLWithPath: gxPath), model: gx)
        let qROM = try EmulatorSession.prepareROM(Data(contentsOf: URL(fileURLWithPath: qPath)), model: q)
        let empty = EmulatorSession(audioEnabled: false, applicationSupport: support)
        let first = try empty.replacingROM(gxROM, model: gx).session
        var machine = ModelDebugMachine(sampleCycles: 123, deadline: .now + .seconds(20))
        try machine.advance(milliseconds: 500)
        for key: HP48GXKey in [.soft6, .two, .enter, .three, .add] {
            let targets = KeyboardMatrixKey.targets(output: Int(key.row), input: Int(key.inputMask))
            try machine.tap(XCTUnwrap(targets.first), releaseMilliseconds: key == .soft6 ? 2_000 : 175)
        }
        try machine.advance(milliseconds: 500)
        let pixels = try XCTUnwrap(first.copyLCDPixels())
        let object = first.readStackLevel(1, capacity: 64)
        XCTAssertEqual(object.0, HPEmu48LegacyStatusOK)
        let middle = try first.replacingROM(qROM, model: q).session
        XCTAssertEqual(middle.copyLCDPixels()?.count, 131 * 80)
        let restored = try middle.replacingROM(gxROM, model: gx)
        defer { restored.session.stop() }
        XCTAssertEqual(restored.result.memory, .restored)
        XCTAssertEqual(restored.session.readStackLevel(1, capacity: 64).1, object.1)
        XCTAssertTrue(restored.session.copyLCDPixels() == pixels)
    }
}
