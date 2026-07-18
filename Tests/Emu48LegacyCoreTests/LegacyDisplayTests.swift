import Emu48LegacyCore
import XCTest

final class LegacyDisplayTests: XCTestCase {
    override func setUp() {
        super.setUp()
        var rom = [UInt8](repeating: 0, count: 8)
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&rom, rom.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x80,
                0
            ),
            HPEmu48LegacyStatusOK
        )
    }

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    func testLCDSnapshotDecodesMainAndMenuWithoutBusSideEffects() {
        var mainRow = [UInt8](repeating: 0, count: 36)
        mainRow[0] = 0x8
        mainRow[1] = 0x1
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0x80000, &mainRow, mainRow.count),
            HPEmu48LegacyStatusOK
        )
        var menuRow = [UInt8](repeating: 0, count: 34)
        menuRow[0] = 0x1
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0x80100, &menuRow, menuRow.count),
            HPEmu48LegacyStatusOK
        )

        var mainAddress: [UInt8] = [1, 0, 0, 0, 8]
        var menuAddress: [UInt8] = [1, 0, 1, 0, 8]
        var lineCount: [UInt8] = [7, 3]
        var displayControl: [UInt8] = [0xB]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x20, &mainAddress, 5),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x30, &menuAddress, 5),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x28, &lineCount, 2),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0, &displayControl, 1),
            HPEmu48LegacyStatusOK
        )

        var crcSeed = [UInt8](repeating: 0, count: 1)
        XCTAssertEqual(
            hpemu48_legacy_probe_read_memory(0x80000, &crcSeed, 1),
            HPEmu48LegacyStatusOK
        )
        var timerBefore = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerBefore)
        var probeBefore = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&probeBefore)

        var pixels = [UInt8](repeating: 0, count: HPEmu48LegacyLCDPixelCount)
        var display = HPEmu48LegacyDisplayState()
        XCTAssertEqual(
            hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display),
            HPEmu48LegacyStatusOK
        )

        XCTAssertEqual(display.mainAddress, 0x80000)
        XCTAssertEqual(display.menuAddress, 0x80100)
        XCTAssertEqual(display.lineStride, 34)
        XCTAssertEqual(display.bitOffset, 3)
        XCTAssertEqual(display.displayOn, 1)
        XCTAssertEqual(display.headerLines, 0)
        XCTAssertEqual(display.mainLines, 72)
        XCTAssertEqual(display.menuLines, 8)
        XCTAssertEqual(pixels.count, 131 * 80)
        XCTAssertEqual(pixels[0], 1)
        XCTAssertEqual(pixels[1], 1)
        XCTAssertEqual(pixels[72 * 131], 1)

        var timerAfter = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerAfter)
        var probeAfter = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&probeAfter)
        XCTAssertEqual(timerAfter.crc, timerBefore.crc)
        XCTAssertEqual(probeAfter.romBankAddress, probeBefore.romBankAddress)
        XCTAssertEqual(probeAfter.programCounter, probeBefore.programCounter)
        XCTAssertEqual(probeAfter.cycles, probeBefore.cycles)
    }

    func testLCDSnapshotTracksSignedLineOffsetAndDisplayOff() {
        var negativeTwo: [UInt8] = [0xE, 0xF, 0xF]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x25, &negativeTwo, 3),
            HPEmu48LegacyStatusOK
        )
        var pixels = [UInt8](repeating: 1, count: HPEmu48LegacyLCDPixelCount)
        var display = HPEmu48LegacyDisplayState()
        XCTAssertEqual(
            hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(display.lineStride, 32)
        XCTAssertEqual(display.displayOn, 0)
        XCTAssertTrue(pixels.allSatisfy { $0 == 0 })
    }

    func testLCDSnapshotValidatesArgumentsAndROMState() {
        var display = HPEmu48LegacyDisplayState()
        var pixels = [UInt8](repeating: 0, count: HPEmu48LegacyLCDPixelCount - 1)
        XCTAssertEqual(
            hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display),
            HPEmu48LegacyStatusInvalidArgument
        )
        hpemu48_legacy_unload_rom()
        pixels.append(0)
        XCTAssertEqual(
            hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display),
            HPEmu48LegacyStatusROMNotLoaded
        )
    }
}
