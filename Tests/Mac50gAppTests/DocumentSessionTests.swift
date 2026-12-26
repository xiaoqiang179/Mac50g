import Emu48LegacyCore
import Mac50gHost
import XCTest
@testable import Mac50g

final class DocumentSessionTests: XCTestCase {
    private let q = HPEmu48LegacyModel50g
    private let gx = HPEmu48LegacyModel48GX

    private var gxROM: Data {
        var rom = Data(repeating: 0xff, count: 524_288)
        rom[0] = 0xf6 // A GOTO loop makes cycle progress observable throughout execution.
        return rom
    }

    @MainActor
    func testOnlyExplicitReadsUseLegacyFilesAndPrinterStillPersists() throws {
        let support = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: support) }
        let qStores = try EmulatorSession.stateStores(for: q, applicationSupport: support)
        let gxStores = try EmulatorSession.stateStores(for: gx, applicationSupport: support)
        let qROM = Data(count: 2_097_152)
        let gxROM = self.gxROM
        // Each valid envelope has an invalid core snapshot. Automatically loading either legacy file would fail the open.
        try qStores.machine.save(payload: Data([0x51]), forROM: qROM)
        try gxStores.machine.save(payload: Data([0x47]), forROM: gxROM)

        let session = EmulatorSession(audioEnabled: false, applicationSupport: support, documentMode: true)
        XCTAssertThrowsError(try session.captureDocumentSnapshot())
        XCTAssertEqual(try session.existing50gStates?.loadPayload(forROM: qROM), Data([0x51]))
        let first = try session.replacingDocument(qROM, model: q, snapshot: nil)
        XCTAssertEqual(first.result.memory, .fresh)
        _ = try first.session.resetMachineMemory()
        let paper = Data([65, 66, 10])
        first.session.replacePrinterRawData(paper)

        let next = try first.session.replacingROM(gxROM, model: gx)
        XCTAssertTrue(next.session.documentMode)
        XCTAssertEqual(next.result.memory, .fresh)
        XCTAssertEqual(try next.session.legacySnapshot(for: qROM, model: q), Data([0x51]))
        XCTAssertEqual(try next.session.legacySnapshot(for: gxROM, model: gx), Data([0x47]))
        XCTAssertEqual(try qStores.printer.loadRawData(), paper)
        _ = try next.session.resetMachineMemory()
        next.session.stop()
        XCTAssertEqual(try qStores.machine.loadPayload(forROM: qROM), Data([0x51]))
        XCTAssertEqual(try gxStores.machine.loadPayload(forROM: gxROM), Data([0x47]))
    }

    @MainActor
    func testSameROMCanStartFreshRestoreOrRollBackWithoutReusingMemory() throws {
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                      model: gx, documentMode: true)
        let rom = gxROM
        let first = try session.replacingDocument(rom, model: gx, snapshot: nil).session
        var step = HPEmu48LegacyStepResult()
        XCTAssertEqual(hpemu48_legacy_step(&step), HPEmu48LegacyStatusOK)
        let snapshot = try first.captureDocumentSnapshot()
        XCTAssertGreaterThan(first.copyControlState().state.cycles, 0)

        let fresh = try first.replacingDocument(rom, model: gx, snapshot: nil)
        XCTAssertFalse(fresh.session === first)
        XCTAssertTrue(fresh.session.documentMode)
        XCTAssertEqual(fresh.result.memory, .fresh)
        XCTAssertEqual(fresh.session.copyControlState().state.cycles, 0)
        XCTAssertThrowsError(try first.captureDocumentSnapshot())

        let restored = try fresh.session.replacingDocument(rom, model: gx, snapshot: snapshot)
        defer { restored.session.stop() }
        XCTAssertEqual(restored.result.memory, .restored)
        XCTAssertEqual(try restored.session.captureDocumentSnapshot(), snapshot)
        var otherROM = rom
        otherROM[1] ^= 1
        for (image, payload) in [(rom, Data([0])), (otherROM, snapshot)] {
            XCTAssertThrowsError(try restored.session.replacingDocument(image, model: gx, snapshot: payload)) {
                guard case EmulatorSession.ReplacementError.invalidSavedState = $0 else {
                    return XCTFail("Unexpected error \($0)")
                }
            }
            XCTAssertTrue(restored.session.isCurrentROM(rom, model: gx))
            XCTAssertEqual(try restored.session.captureDocumentSnapshot(), snapshot)
        }
    }

    @MainActor
    func testRunningCapturePreservesHeldKeysAndOpeningReleasesThem() throws {
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                      model: gx, documentMode: true)
        let rom = gxROM
        let current = try session.replacingDocument(rom, model: gx, snapshot: nil).session
        current.start { _ in }
        current.setMatrixKey(output: 2, input: 0x03, pressed: true)
        // Synchronize queries and samples through adjacent worker instruction batches without wall-clock waits.
        let before = current.copyControlState().state.cycles
        _ = try current.captureDocumentSnapshot()
        let held = try current.captureDocumentSnapshot()
        XCTAssertGreaterThan(current.copyControlState().state.cycles, before)
        current.stop()

        // Read the paused snapshot through the native ABI to verify that export preserved the held key.
        let status = held.withUnsafeBytes {
            hpemu48_legacy_restore_storage_snapshot($0.bindMemory(to: UInt8.self).baseAddress, $0.count)
        }
        XCTAssertEqual(status, HPEmu48LegacyStatusOK)
        var peripheral = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.keyboardRows.2, 0x03)
        hpemu48_legacy_keyboard_set_on_key(1)
        let withON = try current.captureDocumentSnapshot()
        let opened = try current.replacingDocument(rom, model: gx, snapshot: withON)
        defer { opened.session.stop() }
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertTrue(withUnsafeBytes(of: peripheral.keyboardRows) { $0.allSatisfy { $0 == 0 } })
        XCTAssertEqual(peripheral.onKeyMask, 0)
    }
}
