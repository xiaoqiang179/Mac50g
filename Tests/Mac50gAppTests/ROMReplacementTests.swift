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
        rom[0] = 0xf6 // GOTO 自循环
        let gxROM = Data(repeating: 0x32, count: 524_288)
        let current: EmulatorSession
        weak var previous: EmulatorSession?
        do {
            let old = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
            previous = old
            let first = try old.replacingROM(rom, model: q)
            XCTAssertTrue(first.session === old)
            XCTAssertEqual(first.result.memory, .fresh)
            old.start { _ in }
            old.holdKey(.enter, down: true)
            try await Task.sleep(for: .milliseconds(40))
            let before = old.copyControlState().state.cycles
            XCTAssertGreaterThan(before, 0)
            let same = try old.replacingROM(rom, model: q)
            XCTAssertTrue(same.session === old)
            XCTAssertEqual(same.result.memory, .restored)
            XCTAssertGreaterThanOrEqual(old.copyControlState().state.cycles, before)
            old.holdKey(.enter, down: true)
            current = try old.replacingROM(gxROM, model: gx).session
            XCTAssertFalse(old.hasLoadedROM)
            XCTAssertFalse(old.isROMLoaded())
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
        XCTAssertEqual(current.peekMemory(at: 0), 2)
        XCTAssertEqual(current.copyLCDPixels()?.count, 131 * 64)
        var state = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&state)
        XCTAssertEqual(state.onKeyMask, 0)
        XCTAssertTrue(withUnsafeBytes(of: state.keyboardRows) { $0.allSatisfy { $0 == 0 } })
        current.stop()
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
            throw XCTSkip("设置 HP48GX_ROM 和 HP50G_ROM 后验证同一进程交接")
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
