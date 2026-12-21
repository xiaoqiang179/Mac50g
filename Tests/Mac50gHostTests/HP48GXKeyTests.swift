import Emu48LegacyCore
import XCTest
@testable import Mac50gHost

final class HP48GXKeyTests: XCTestCase {
    override func setUp() {
        super.setUp()
        let rom = [UInt8](repeating: 0, count: 512 * 1024)
        XCTAssertEqual(hpemu48_legacy_load_packed_rom_for_model(HPEmu48LegacyModel48GX, rom, rom.count),
                       HPEmu48LegacyStatusOK)
    }

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    func testAllFaceplatePositionsMatchGXMatrixAndReleaseIndependently() throws {
        let keys = HP48GXKey.layout.flatMap { $0 }
        XCTAssertEqual(keys, HP48GXKey.allCases)
        XCTAssertEqual(HP48GXKey.layout.map(\.count), [6, 6, 6, 6, 5, 5, 5, 5, 5])
        // Independent Out/In grid of real48gx-l.kml. High byte is Out, low byte is In.
        // ON has its own IR15 line and uses the sentinel 0x8000.
        let bindings: [UInt16] = [
            0x110, 0x810, 0x808, 0x804, 0x802, 0x801,
            0x210, 0x710, 0x708, 0x704, 0x702, 0x701,
            0x010, 0x610, 0x608, 0x604, 0x602, 0x601,
            0x310, 0x510, 0x508, 0x504, 0x502, 0x501,
            0x410, 0x408, 0x404, 0x402, 0x401,
            0x320, 0x308, 0x304, 0x302, 0x301,
            0x220, 0x208, 0x204, 0x202, 0x201,
            0x120, 0x108, 0x104, 0x102, 0x101,
            0x8000, 0x008, 0x004, 0x002, 0x001
        ]
        XCTAssertEqual(keys.map { UInt16($0.row) << 8 | $0.inputMask }, bindings)
        XCTAssertNil(HP48GXKey.parse("apps"))
        XCTAssertNil(HP48GXKey.parse("toolbox"))
        XCTAssertNotEqual(HP48GXKey.enter.row, HP50gKey.enter.matrixBinding?.row)
        for key in keys {
            XCTAssertEqual(HP48GXKey.parse(key.rawValue), key)
            for pressed: UInt8 in [1, 0] {
                if key == .on {
                    hpemu48_legacy_keyboard_set_on_key(pressed)
                } else {
                    XCTAssertEqual(hpemu48_legacy_keyboard_set_key(key.row, key.inputMask, pressed),
                                   HPEmu48LegacyStatusOK)
                }
                var state = HPEmu48LegacyPeripheralState()
                hpemu48_legacy_copy_peripheral_state(&state)
                var expected = [UInt8](repeating: 0, count: 9)
                if key != .on && pressed == 1 { expected[Int(key.row)] = UInt8(key.inputMask) }
                XCTAssertEqual(withUnsafeBytes(of: state.keyboardRows) { Array($0) }, expected, key.rawValue)
                XCTAssertEqual(state.onKeyMask, key == .on && pressed == 1 ? 0x8000 : 0)
            }
        }
    }

    func testSharedRowAndONRemainHeldWhenAnotherKeyIsReleased() {
        let shift = HP48GXKey.leftShift, four = HP48GXKey.four
        XCTAssertEqual(hpemu48_legacy_keyboard_set_key(shift.row, shift.inputMask, 1), HPEmu48LegacyStatusOK)
        XCTAssertEqual(hpemu48_legacy_keyboard_set_key(four.row, four.inputMask, 1), HPEmu48LegacyStatusOK)
        hpemu48_legacy_keyboard_set_on_key(1)
        var state = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&state)
        XCTAssertEqual(state.keyboardRows.2, 0x28)
        XCTAssertEqual(hpemu48_legacy_keyboard_set_key(four.row, four.inputMask, 0), HPEmu48LegacyStatusOK)
        hpemu48_legacy_copy_peripheral_state(&state)
        XCTAssertEqual(state.keyboardRows.2, 0x20)
        XCTAssertEqual(state.onKeyMask, 0x8000)
    }

    func testLocalRevisionRBootArithmeticPowerAndRestore() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("emu48/roms/HP48GX-R/gxrom-r")
        guard FileManager.default.fileExists(atPath: url.path) else {
            throw XCTSkip("Local 48GX revision R ROM is not installed")
        }
        let rom = [UInt8](try Data(contentsOf: url))
        let model = try XCTUnwrap(hpemu48_legacy_model_info(HPEmu48LegacyModel48GX)).pointee
        XCTAssertEqual(hpemu48_legacy_load_packed_rom_for_model(model.model, rom, rom.count),
                       HPEmu48LegacyStatusOK)
        var machine = ModelDebugMachine(sampleCycles: UInt64(model.cyclesPerSample),
                                       deadline: .now + .seconds(20))
        func tap(_ key: HP48GXKey, wait: UInt64 = 175) throws {
            let target = try XCTUnwrap(KeyboardMatrixKey.targets(output: Int(key.row), input: Int(key.inputMask)).first)
            try machine.tap(target, releaseMilliseconds: wait)
        }
        try machine.advance(milliseconds: 500)
        let prompt = frame(on: true)
        try tap(.soft6, wait: 2_000)
        for key: HP48GXKey in [.two, .enter, .three, .add] { try tap(key) }
        // The ordinary inter-key delay can still leave temporary RPL operands on the stack.
        try machine.advance(milliseconds: 500)
        XCTAssertTrue(machine.asleep)
        assertFive()
        let result = frame(on: true)
        XCTAssertFalse(result == prompt)
        try tap(.rightShift)
        try tap(.on, wait: 800)
        _ = frame(on: false)
        try tap(.on, wait: 1_200)
        XCTAssertTrue(machine.asleep)
        assertFive()
        let resumed = frame(on: true)
        XCTAssertTrue(resumed == result)

        var snapshot = [UInt8](repeating: 0, count: hpemu48_legacy_storage_snapshot_size())
        var written = 0
        XCTAssertEqual(hpemu48_legacy_copy_storage_snapshot(&snapshot, snapshot.count, &written),
                       HPEmu48LegacyStatusOK)
        XCTAssertEqual(written, snapshot.count)
        XCTAssertEqual(hpemu48_legacy_load_packed_rom([0x32], 1), HPEmu48LegacyStatusOK)
        XCTAssertEqual(hpemu48_legacy_restore_storage_snapshot(snapshot, written),
                       HPEmu48LegacyStatusInvalidArgument)
        XCTAssertEqual(hpemu48_legacy_load_packed_rom_for_model(model.model, rom, rom.count),
                       HPEmu48LegacyStatusOK)
        XCTAssertEqual(hpemu48_legacy_restore_storage_snapshot(snapshot, written), HPEmu48LegacyStatusOK)
        XCTAssertTrue(frame(on: true) == resumed)
        assertFive()
    }

    private func frame(on: Bool) -> [UInt8] {
        var pixels = [UInt8](repeating: 0xFF, count: 131 * 64)
        var display = HPEmu48LegacyDisplayState()
        XCTAssertEqual(hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display), HPEmu48LegacyStatusOK)
        XCTAssertEqual(display.displayOn, on ? 1 : 0)
        XCTAssertEqual(display.headerLines, 0)
        XCTAssertEqual(display.mainLines + display.menuLines, 64)
        return pixels
    }

    private func assertFive() {
        var depth: UInt32 = 0
        XCTAssertEqual(hpemu48_legacy_rpl_depth(&depth), HPEmu48LegacyStatusOK)
        XCTAssertEqual(depth, 1)
        var object = [UInt8](repeating: 0, count: 64)
        var size = 0
        XCTAssertEqual(hpemu48_legacy_rpl_pick(1, &object, object.count, &size), HPEmu48LegacyStatusOK)
        var text = [CChar](repeating: 0, count: 32)
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        XCTAssertEqual(hpemu48_legacy_rpl_decode_object(object, size, &text, text.count, &type),
                       HPEmu48LegacyStatusOK)
        XCTAssertEqual(type, HPEmu48LegacyRPLObjectTypeReal)
        XCTAssertEqual(text.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }, "5")
    }
}
