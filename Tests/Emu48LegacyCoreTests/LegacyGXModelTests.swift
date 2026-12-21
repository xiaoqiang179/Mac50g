import Emu48LegacyCore
import XCTest

final class LegacyGXModelTests: XCTestCase {
    private let gx = HPEmu48LegacyModel48GX
    private let q = HPEmu48LegacyModel50g
    private let image = [UInt8](repeating: 0xC3, count: 512 * 1024)

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    func testProfilesMatchPlusNewDocumentAndSetT2Cycles() throws {
        let cases: [(HPEmu48LegacyModel, [Int])] = [
            (q, [50, 2048, 80, 369, 256, 128, 128, 0xF, 1, 1, 1]),
            (gx, [0, 512, 64, 123, 128, 128, 0, 0xA, 0, 0, 1]),
            (HPEmu48LegacyModel48SX, [0, 256, 64, 82, 32, 128, 0, 0x5, 0, 0, 0]),
            (HPEmu48LegacyModel49G, [0, 2048, 64, 123, 256, 128, 128, 0xF, 1, 0, 0])
        ]
        for (model, expected) in cases {
            let info = try XCTUnwrap(hpemu48_legacy_model_info(model)).pointee
            XCTAssertEqual(info.model, model)
            XCTAssertEqual(info.lcdWidth, 131)
            let actual = [
                Int(info.calculatorClass), Int(info.packedROMBytes / 1024),
                Int(info.lcdHeight), Int(info.cyclesPerSample), Int(info.port0KiB),
                Int(info.port1KiB), Int(info.port2KiB), Int(info.initialCardsStatus),
                Int(info.hasFlash), Int(info.hasSD), Int(info.canLoad)
            ]
            XCTAssertEqual(actual, expected)
        }
        XCTAssertNil(hpemu48_legacy_model_info(HPEmu48LegacyModel(rawValue: 0)))
        XCTAssertNil(hpemu48_legacy_current_model_info())
    }

    func testRejectedLoadsPreserveMachineAndLegacyLoaderRestores50g() {
        loadGX()
        configure(HPEmu48LegacyModulePort0, base: 0x80, mask: 0x3F)
        write(0x80000, [9, 8])
        let before = snapshot()
        for model in [gx, q, HPEmu48LegacyModel48SX, HPEmu48LegacyModel49G] {
            let info = hpemu48_legacy_model_info(model)!.pointee
            let size = Int(info.packedROMBytes) / (info.canLoad != 0 ? 2 : 1)
            let wrong = [UInt8](repeating: 0, count: size)
            XCTAssertEqual(hpemu48_legacy_load_packed_rom_for_model(model, wrong, size),
                           HPEmu48LegacyStatusInvalidArgument)
            XCTAssertEqual(hpemu48_legacy_current_model_info()?.pointee.model, gx)
            XCTAssertTrue(snapshot() == before)
        }
        XCTAssertEqual(hpemu48_legacy_sd_mount("/"), HPEmu48LegacyStatusInvalidArgument)
        XCTAssertEqual(hpemu48_legacy_sd_is_mounted(), 0)
        hpemu48_legacy_probe_reset()
        XCTAssertEqual(hpemu48_legacy_current_model_info()?.pointee.model, gx)
        var peripheral = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.timer2Cycles, 123)
        XCTAssertEqual(hpemu48_legacy_load_packed_rom([0x32], 1), HPEmu48LegacyStatusOK)
        XCTAssertEqual(hpemu48_legacy_current_model_info()?.pointee.model, q)
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.timer2Cycles, 369)
    }

    func testGXClassicBUSCCAndROMAddressingIgnoreBankLatch() {
        var rom = image
        rom[0] = 0x08
        rom[1] = 0xCB
        rom[2] = 0x02
        rom[0x20000] = 0x5A
        rom[0x40000] = 0x71
        loadGX(rom)
        var step = HPEmu48LegacyStepResult()
        XCTAssertEqual(hpemu48_legacy_step(&step), HPEmu48LegacyStatusOK)
        XCTAssertEqual(step.nextProgramCounter, 3) // BUSCC consumes only 80B.
        XCTAssertEqual(step.cycleDelta, 6)
        configure(HPEmu48LegacyModuleBankSelect, base: 0x70, mask: 0)
        var bytes = [UInt8](repeating: 0, count: 2)
        XCTAssertEqual(hpemu48_legacy_probe_read_memory(0x70040, &bytes, 2), HPEmu48LegacyStatusOK)
        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(state.romBankAddress, 0x42)
        XCTAssertEqual(read(0x40000), [10, 5])
        XCTAssertEqual(read(0x80000), [8, 0])
        XCTAssertEqual(hpemu48_legacy_probe_write_io(0x29, [8], 1), HPEmu48LegacyStatusOK)
        XCTAssertEqual(read(0x80000), [1, 7])
        var address = HPEmu48LegacyROMAddress()
        XCTAssertEqual(hpemu48_legacy_resolve_rom_address(0x7E, 0x80001, &address), HPEmu48LegacyStatusOK)
        XCTAssertEqual(address.packedByteOffset, 0x40000)
        XCTAssertEqual(address.packedHighNibble, 1)
        XCTAssertEqual(hpemu48_legacy_copy_rom_nibbles(0x7E, 0xFFFFF, &bytes, 2), HPEmu48LegacyStatusOK)
        XCTAssertEqual(bytes, [12, 8])
        write(0x80000, [0, 0])
        XCTAssertEqual(read(0x80000), [1, 7])
    }

    func testP0MirrorsAndPort1TakesPriorityOverCardlessPort2() {
        loadGX()
        configure(HPEmu48LegacyModulePort0, base: 0x80, mask: 0x7F)
        write(0x80000, [1, 4])
        XCTAssertEqual(read(0xC0000), [1, 4])
        configure(HPEmu48LegacyModulePort2, base: 0x40, mask: 0x3F)
        XCTAssertEqual(hpemu48_legacy_probe_write_io(0x1C, [8], 1), HPEmu48LegacyStatusOK)
        write(0x40000, [8, 9])
        XCTAssertEqual(read(0x40000), [0xD, 0xE])
        configure(HPEmu48LegacyModuleBankSelect, base: 0x40, mask: 0)
        configure(HPEmu48LegacyModulePort1, base: 0x40, mask: 0x3F)
        write(0x40000, [8, 9])
        XCTAssertEqual(read(0x40000), [8, 9])
        XCTAssertEqual(read(0x80000), [1, 4])
    }

    func testGXStateExcludesROMAndRejectsOtherModelsAndDamagedStorage() {
        loadGX()
        configure(HPEmu48LegacyModulePort0, base: 0x80, mask: 0x3F)
        configure(HPEmu48LegacyModulePort1, base: 0xC0, mask: 0x3F)
        write(0x80000, [1, 2])
        write(0xC0000, [3, 4])
        let gxState = snapshot()
        XCTAssertEqual(gxState[12], 0x47)
        XCTAssertEqual(Array(gxState[24..<40]), [0,0,0,0, 0,0,2,0, 0,0,2,0, 0,0,0,0])
        XCTAssertLessThan(gxState.count, 270 * 1024)
        XCTAssertEqual(hpemu48_legacy_load_packed_rom(image, image.count), HPEmu48LegacyStatusOK)
        let qState = snapshot() // Identical ROM identity, different model.
        assertRejected(gxState)
        var other = image
        other[0] ^= 0x01
        loadGX(other)
        assertRejected(gxState)
        loadGX()
        assertRejected(qState)
        for offset in [8, 12, 24, 28, 32, 36, 40, 44, 56] {
            var damaged = gxState
            damaged[offset] ^= 1
            assertRejected(damaged)
        }
        XCTAssertEqual(hpemu48_legacy_restore_storage_snapshot(gxState, gxState.count), HPEmu48LegacyStatusOK)
        XCTAssertEqual(read(0x80000), [1, 2])
        XCTAssertEqual(read(0xC0000), [3, 4])
        XCTAssertTrue(snapshot() == gxState)
    }

    func testCardStatusMatchesBetweenProbesAndSnapshots() throws {
        for model in [gx, q] {
            if model == gx { loadGX() }
            else { XCTAssertEqual(hpemu48_legacy_load_packed_rom(image, image.count), HPEmu48LegacyStatusOK) }
            let state = snapshot()
            let mmu = try XCTUnwrap(Data(state).range(of: Data("MMU ".utf8)))
            // Header, type, three port sizes and Bank_FF precede the card byte.
            let index = mmu.lowerBound + 12 + 1 + 4 * 4
            XCTAssertEqual(state[index], model == gx ? 0x0A : 0x0F)
            for byte: UInt8 in (model == gx ? [0x0B, 0x0E, 0x0F, 0x1A] : [0x1F]) {
                XCTAssertEqual(hpemu48_legacy_probe_set_cards_status(byte), HPEmu48LegacyStatusInvalidArgument)
                var damaged = state
                damaged[index] = byte
                assertRejected(damaged)
            }
            XCTAssertTrue(snapshot() == state)
        }
    }

    private func loadGX(_ data: [UInt8]? = nil) {
        let bytes = data ?? image
        XCTAssertEqual(hpemu48_legacy_load_packed_rom_for_model(gx, bytes, bytes.count), HPEmu48LegacyStatusOK)
    }

    private func configure(_ module: HPEmu48LegacyModule, base: UInt8, mask: UInt8) {
        XCTAssertEqual(hpemu48_legacy_probe_configure_module(module, base, mask), HPEmu48LegacyStatusOK)
    }

    private func write(_ address: UInt32, _ bytes: [UInt8]) {
        XCTAssertEqual(hpemu48_legacy_probe_write_memory(address, bytes, bytes.count), HPEmu48LegacyStatusOK)
    }

    private func read(_ address: UInt32) -> [UInt8] {
        var bytes = [UInt8](repeating: 0xFF, count: 2)
        XCTAssertEqual(hpemu48_legacy_probe_peek_memory(address, &bytes, 2), HPEmu48LegacyStatusOK)
        return bytes
    }

    private func snapshot() -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: hpemu48_legacy_storage_snapshot_size())
        var size = 0
        XCTAssertEqual(hpemu48_legacy_copy_storage_snapshot(&bytes, bytes.count, &size), HPEmu48LegacyStatusOK)
        XCTAssertEqual(size, bytes.count)
        return bytes
    }

    private func assertRejected(_ data: [UInt8]) {
        let original = snapshot()
        XCTAssertEqual(hpemu48_legacy_restore_storage_snapshot(data, data.count), HPEmu48LegacyStatusInvalidArgument)
        XCTAssertTrue(original == snapshot())
    }
}
