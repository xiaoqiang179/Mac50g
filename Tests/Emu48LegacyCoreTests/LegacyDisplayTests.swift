import Emu48LegacyCore
import XCTest

final class LegacyDisplayTests: XCTestCase {
    private func execute(_ nibbles: [UInt8]) -> HPEmu48LegacyProbeState {
        precondition(nibbles.count <= 21)
        var window = nibbles + [UInt8](repeating: 0, count: 21 - nibbles.count)
        window.withUnsafeMutableBufferPointer {
            hpemu48_legacy_eval_opcode($0.baseAddress)
        }
        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        return state
    }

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
                1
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

    func testLCDSnapshotExportsActiveAnnunciators() {
        var annunciatorControl: [UInt8] = [0xB, 0x8]
        var timer2Control: [UInt8] = [1]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x0B, &annunciatorControl, 2),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &timer2Control, 1),
            HPEmu48LegacyStatusOK
        )

        var pixels = [UInt8](repeating: 0, count: HPEmu48LegacyLCDPixelCount)
        var display = HPEmu48LegacyDisplayState()
        XCTAssertEqual(
            hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(display.annunciators, 0x0B)

        timer2Control[0] = 0
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &timer2Control, 1),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_copy_lcd_frame(&pixels, pixels.count, &display),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(display.annunciators, 0)
    }

    func testD0OverlayMapsTwoPagesAboveRAMAndPreservesUnderlyingMemory() {
        var underlying: [UInt8] = [2, 3]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0x80FFF, &underlying, underlying.count),
            HPEmu48LegacyStatusOK
        )

        _ = execute([3, 4, 0, 0, 0, 0, 8])
        _ = execute([8, 0, 0xB, 0, 3])
        var visible = [UInt8](repeating: 0xF, count: 2)
        XCTAssertEqual(
            hpemu48_legacy_probe_peek_memory(0x80FFF, &visible, visible.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(visible, [0, 0])

        var overlay: [UInt8] = [0xA, 0xB]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0x80FFF, &overlay, overlay.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_peek_memory(0x80FFF, &visible, visible.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(visible, overlay)
        var timerBeforeRead = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerBeforeRead)
        XCTAssertEqual(
            hpemu48_legacy_probe_read_memory(0x80FFF, &visible, visible.count),
            HPEmu48LegacyStatusOK
        )
        var timerAfterRead = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerAfterRead)
        XCTAssertNotEqual(timerAfterRead.crc, timerBeforeRead.crc)

        _ = execute([8, 0, 0xB, 1, 3])
        XCTAssertEqual(
            hpemu48_legacy_probe_peek_memory(0x80FFF, &visible, visible.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(visible, underlying)

        _ = execute([8, 0, 0xB, 0, 3])
        XCTAssertEqual(
            hpemu48_legacy_probe_peek_memory(0x80FFF, &visible, visible.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(visible, overlay)
    }

    func testLCDSnapshotCompositesD0HeaderBeforeMainAndMenu() {
        var mainRow = [UInt8](repeating: 0, count: 36)
        mainRow[0] = 0x8
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0x80000, &mainRow, mainRow.count),
            HPEmu48LegacyStatusOK
        )
        var menuRow = [UInt8](repeating: 0, count: 34)
        menuRow[0] = 1
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0x80100, &menuRow, menuRow.count),
            HPEmu48LegacyStatusOK
        )

        _ = execute([3, 4, 0, 0, 0, 0, 9])
        _ = execute([8, 0, 0xB, 0, 3])
        var header = [UInt8](repeating: 0, count: 68)
        header[0] = 0x8
        header[35] = 1
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(0x90000, &header, header.count),
            HPEmu48LegacyStatusOK
        )

        _ = execute([3, 1, 2, 0])
        _ = execute([8, 0, 0xB, 3, 3])
        _ = execute([3, 4, 3, 0, 0, 0, 0])
        _ = execute([8, 0, 0xB, 4, 3])
        var mainAddress: [UInt8] = [0, 0, 0, 0, 8]
        var menuAddress: [UInt8] = [0, 0, 1, 0, 8]
        var lineCount: [UInt8] = [0xD, 3]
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

        XCTAssertEqual(display.headerAddress, 0x90000)
        XCTAssertEqual(display.headerOffset, 3)
        XCTAssertEqual(display.headerLines, 2)
        XCTAssertEqual(display.mainLines, 76)
        XCTAssertEqual(display.menuLines, 2)
        XCTAssertEqual(pixels[0], 1)
        XCTAssertEqual(pixels[1], 0)
        XCTAssertEqual(pixels[131], 0)
        XCTAssertEqual(pixels[132], 1)
        XCTAssertEqual(pixels[2 * 131], 1)
        XCTAssertEqual(pixels[78 * 131], 1)

        var timerAfter = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerAfter)
        var probeAfter = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&probeAfter)
        XCTAssertEqual(timerAfter.crc, timerBefore.crc)
        XCTAssertEqual(probeAfter.romBankAddress, probeBefore.romBankAddress)
        XCTAssertEqual(probeAfter.programCounter, probeBefore.programCounter)
        XCTAssertEqual(probeAfter.cycles, probeBefore.cycles)
        XCTAssertEqual(probeAfter.headerDisplayAddressPage, probeBefore.headerDisplayAddressPage)
        XCTAssertEqual(probeAfter.headerDisplayOffset, probeBefore.headerDisplayOffset)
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
