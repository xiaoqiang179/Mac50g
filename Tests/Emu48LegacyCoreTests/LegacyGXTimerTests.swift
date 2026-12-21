import Emu48LegacyCore
import XCTest

final class LegacyGXTimerTests: XCTestCase {
    override func setUp() {
        super.setUp()
        var rom = [UInt8](repeating: 0, count: 512 * 1024)
        rom[0x40000] = 0xA5
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom_for_model(HPEmu48LegacyModel48GX, &rom, rom.count),
            HPEmu48LegacyStatusOK
        )
    }

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    private var timer: HPEmu48LegacyTimerState {
        var state = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&state)
        return state
    }

    private func read(_ address: UInt8, update: UInt8 = 1) -> UInt8 {
        var value: UInt8 = 0
        XCTAssertEqual(hpemu48_legacy_probe_read_io(address, &value, 1, update), HPEmu48LegacyStatusOK)
        return value
    }

    private func write(_ address: UInt8, _ nibbles: [UInt8]) {
        XCTAssertEqual(nibbles.withUnsafeBufferPointer {
            hpemu48_legacy_probe_write_io(address, $0.baseAddress, $0.count)
        }, HPEmu48LegacyStatusOK)
    }

    func testTimersUseGXCycleThresholdsAndKeepFractionalRemainders() {
        write(0x2F, [1])
        hpemu48_legacy_probe_advance_cycles(220)
        XCTAssertEqual(timer.timer2, 0)
        hpemu48_legacy_probe_advance_cycles(1)
        XCTAssertEqual(timer.timer2, UInt32.max)
        XCTAssertEqual(timer.timer2CycleRemainder, 0)

        hpemu48_legacy_probe_advance_cycles(124_944 - 221)
        XCTAssertEqual(timer.timer1, 0)
        hpemu48_legacy_probe_advance_cycles(1)
        XCTAssertEqual(timer.timer1, 0xF)
        XCTAssertEqual(timer.timer1PhaseMilliCycles, 616)
        XCTAssertEqual(timer.timer2CycleRemainder, 80)
    }

    func testIdleTimer2WakesAndInterruptsAtFirstGXTick() {
        write(0x2F, [7])
        hpemu48_legacy_probe_set_shutdown(1)
        var idle = HPEmu48LegacyIdleResult()
        XCTAssertEqual(hpemu48_legacy_idle(220, &idle), HPEmu48LegacyStatusOK)
        XCTAssertEqual(idle.woke, 0)
        XCTAssertEqual(hpemu48_legacy_idle(1, &idle), HPEmu48LegacyStatusOK)
        XCTAssertEqual(idle.woke, 1)
        XCTAssertEqual(idle.interruptTaken, 1)
        XCTAssertEqual(idle.programCounter, 0xF)
        XCTAssertEqual(timer.timer2Control, 0xB)
        XCTAssertEqual(timer.serviceRequest1 & 4, 4)
        XCTAssertEqual(read(0x19) & 4, 0)
    }

    func testCardDetectionReportsGXContactsWithoutAnExternalCard() {
        XCTAssertEqual(read(0x0F), 0)
        write(0x2F, [1])
        write(0x0E, [8])
        XCTAssertEqual(read(0x0F), 0xA)
        XCTAssertEqual(timer.serviceRequest2, 2)
        XCTAssertEqual(read(0x19, update: 0), 6)
        XCTAssertEqual(timer.serviceRequest2, 2)
        XCTAssertEqual(read(0x19), 6)
        XCTAssertEqual(timer.serviceRequest2, 6)

        write(0x0E, [0])
        XCTAssertEqual(read(0x0F), 0)
        XCTAssertEqual(read(0x0E), 2)
        XCTAssertEqual(timer.softwareInterrupt, 1)
        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(state.hardwareStatus & 8, 8)
    }

    func testKeyDownSamplingUsesGXClockAndIgnoresPeeks() {
        write(0x2F, [1])
        hpemu48_legacy_keyboard_set_on_key(1)
        hpemu48_legacy_probe_advance_cycles(1_968)
        XCTAssertEqual(read(0x19) & 8, 0)
        hpemu48_legacy_probe_advance_cycles(1)
        _ = read(0x19, update: 0)
        XCTAssertEqual(timer.serviceRequest2 & 8, 0)
        XCTAssertEqual(read(0x19) & 8, 8)
        hpemu48_legacy_keyboard_set_on_key(0)
        hpemu48_legacy_probe_advance_cycles(1_969)
        XCTAssertEqual(read(0x19) & 8, 0)
    }

    func testResetFlagAndCRCRegisterAreSafeToPeek() {
        XCTAssertEqual(read(0x09, update: 0), 1)
        XCTAssertEqual(read(0x09), 1)
        XCTAssertEqual(read(0x09), 0)
        write(0x04, [1, 2, 3, 4])
        XCTAssertEqual(timer.crc, 0x4321)
        write(0x05, [0xA])
        XCTAssertEqual(read(0x05, update: 0), 0xA)
        XCTAssertEqual(timer.crc, 0x43A1)
    }

    func testDA19SwitchesROMWithoutChangingMenuGeometry() {
        var value: UInt8 = 0
        write(0x28, [7, 3])
        XCTAssertEqual(hpemu48_legacy_probe_peek_memory(0x80000, &value, 1), HPEmu48LegacyStatusOK)
        XCTAssertEqual(value, 0)
        write(0x29, [0xF])
        XCTAssertEqual(read(0x29, update: 0) & 0xC, 8)
        XCTAssertEqual(read(0x2A), 0)
        XCTAssertEqual(read(0x29) & 0xC, 8)
        XCTAssertEqual(read(0x2A) & 0xC, 8)
        XCTAssertEqual(read(0x2D) & 0xC, 8)
        XCTAssertEqual(hpemu48_legacy_probe_peek_memory(0x80000, &value, 1), HPEmu48LegacyStatusOK)
        XCTAssertEqual(value, 5)

        write(0x20, [0, 0, 0, 0, 8])
        XCTAssertEqual(read(0x24), 3)
        write(0, [8])
        var pixels = [UInt8](repeating: 0, count: 131 * 64)
        var display = HPEmu48LegacyDisplayState()
        XCTAssertEqual(
            hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(display.mainLines, 56)
        XCTAssertEqual(display.menuLines, 8)
        XCTAssertEqual(pixels[0], 1)
        XCTAssertEqual(timer.crc, 0)
    }
}
