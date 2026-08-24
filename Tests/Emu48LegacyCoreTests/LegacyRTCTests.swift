import Emu48LegacyCore
import XCTest

final class LegacyRTCTests: XCTestCase {
    private let rtcAddress: UInt32 = 0x80058
    private let blockCount = 31
    private let autoOffTicks: UInt64 = 10 * 60 * 8192
    private let dayTicks: UInt64 = 86400 * 8192

    override func setUp() {
        super.setUp()
        hpemu48_legacy_unload_rom()
        hpemu48_legacy_probe_reset()
    }

    private func configureQSystemRAM() {
        var packedROM: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x80,
                0x7F
            ),
            HPEmu48LegacyStatusOK
        )
    }

    private func writeRTC(
        year: UInt32,
        month: UInt8,
        day: UInt8,
        hour: UInt8 = 0,
        minute: UInt8 = 0,
        second: UInt8 = 0,
        millisecond: UInt16 = 0
    ) -> HPEmu48LegacyStatus {
        var clock = HPEmu48LegacyWallClock(
            year: year,
            month: month,
            day: day,
            hour: hour,
            minute: minute,
            second: second,
            millisecond: millisecond
        )
        return hpemu48_legacy_rtc_write_time(&clock)
    }

    private func readRTCBlock() -> [UInt8] {
        var nibbles = [UInt8](repeating: 0xFF, count: blockCount)
        XCTAssertEqual(
            nibbles.withUnsafeMutableBufferPointer {
                hpemu48_legacy_probe_peek_memory(
                    rtcAddress,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmu48LegacyStatusOK
        )
        return nibbles
    }

    private func decode(_ nibbles: [UInt8], _ range: Range<Int>) -> UInt64 {
        range.reduce(0) { value, index in
            value |
                (UInt64(nibbles[index] & 0x0F) <<
                    UInt64((index - range.lowerBound) * 4))
        }
    }

    private func kermitCRC(_ nibbles: [UInt8]) -> UInt16 {
        nibbles.reduce(0) { crc, nibble in
            (crc >> 4) ^ (((crc ^ UInt16(nibble)) & 0x0F) * 0x1081)
        }
    }

    private func timeTicks(_ block: [UInt8]) -> UInt64 {
        decode(block, 0..<13)
    }

    private func autoOffTicksValue(_ block: [UInt8]) -> UInt64 {
        decode(block, 17..<30)
    }

    func testRTCWritesGoldenEpochTimeNibbles() {
        configureQSystemRAM()
        XCTAssertEqual(writeRTC(year: 1970, month: 1, day: 1), HPEmu48LegacyStatusOK)

        let block = readRTCBlock()
        // 719528 days since year 0, at 8192 ticks/s, encoded low nibble first.
        XCTAssertEqual(Array(block[0..<13]), [0, 0, 0, 0, 0, 8, 15, 8, 14, 2, 15, 12, 1])
    }

    func testRTCBlockLayoutAndSentinel() {
        configureQSystemRAM()
        XCTAssertEqual(
            writeRTC(year: 2026, month: 8, day: 24, hour: 12, minute: 34, second: 56),
            HPEmu48LegacyStatusOK
        )

        let block = readRTCBlock()
        XCTAssertEqual(block.count, blockCount)
        XCTAssertEqual(block[30], 0xF) // sentinel after 13 time + 4 CRC + 13 auto-off
        XCTAssertNotEqual(timeTicks(block), 0)
        XCTAssertNotEqual(autoOffTicksValue(block), 0)
    }

    func testRTCCRCMatchesKermitCRC() {
        configureQSystemRAM()
        XCTAssertEqual(
            writeRTC(year: 2026, month: 8, day: 24, hour: 12, minute: 34, second: 56, millisecond: 789),
            HPEmu48LegacyStatusOK
        )

        let block = readRTCBlock()
        let timeNibbles = Array(block[0..<13])
        XCTAssertEqual(decode(block, 13..<17), UInt64(kermitCRC(timeNibbles)))
    }

    func testRTCAutoOffIsTimePlusTenMinutes() {
        configureQSystemRAM()
        XCTAssertEqual(
            writeRTC(year: 2026, month: 8, day: 24, hour: 12, minute: 34, second: 56),
            HPEmu48LegacyStatusOK
        )

        let block = readRTCBlock()
        XCTAssertEqual(autoOffTicksValue(block), timeTicks(block) + autoOffTicks)
    }

    func testRTCDateMathMatchesCalendarBoundaries() {
        configureQSystemRAM()

        // Adjacent days differ by one day's worth of 8192 Hz ticks.
        XCTAssertEqual(writeRTC(year: 2026, month: 8, day: 24), HPEmu48LegacyStatusOK)
        let day0 = timeTicks(readRTCBlock())
        XCTAssertEqual(writeRTC(year: 2026, month: 8, day: 25), HPEmu48LegacyStatusOK)
        let day1 = timeTicks(readRTCBlock())
        XCTAssertEqual(day1 - day0, dayTicks)

        // Leap year: 2024-02-28 -> 2024-03-01 spans two days.
        XCTAssertEqual(writeRTC(year: 2024, month: 2, day: 28), HPEmu48LegacyStatusOK)
        let feb28 = timeTicks(readRTCBlock())
        XCTAssertEqual(writeRTC(year: 2024, month: 3, day: 1), HPEmu48LegacyStatusOK)
        let mar1 = timeTicks(readRTCBlock())
        XCTAssertEqual(mar1 - feb28, 2 * dayTicks)

        // Non-leap year: 2025-02-28 -> 2025-03-01 spans one day.
        XCTAssertEqual(writeRTC(year: 2025, month: 2, day: 28), HPEmu48LegacyStatusOK)
        let feb28NonLeap = timeTicks(readRTCBlock())
        XCTAssertEqual(writeRTC(year: 2025, month: 3, day: 1), HPEmu48LegacyStatusOK)
        let mar1NonLeap = timeTicks(readRTCBlock())
        XCTAssertEqual(mar1NonLeap - feb28NonLeap, dayTicks)
    }

    func testRTCFoldsTimer2IntoClock() {
        configureQSystemRAM()
        XCTAssertEqual(writeRTC(year: 2026, month: 8, day: 24), HPEmu48LegacyStatusOK)
        let withoutTimer2 = timeTicks(readRTCBlock())

        var lowNibble: [UInt8] = [9]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x38, &lowNibble, lowNibble.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(writeRTC(year: 2026, month: 8, day: 24), HPEmu48LegacyStatusOK)
        let withTimer2 = timeTicks(readRTCBlock())
        XCTAssertEqual(withTimer2 - withoutTimer2, 9)
    }

    func testRTCIsDeterministic() {
        configureQSystemRAM()
        let clock = (
            year: UInt32(2026), month: UInt8(8), day: UInt8(24),
            hour: UInt8(12), minute: UInt8(34), second: UInt8(56),
            millisecond: UInt16(789)
        )
        XCTAssertEqual(
            writeRTC(
                year: clock.year, month: clock.month, day: clock.day,
                hour: clock.hour, minute: clock.minute, second: clock.second,
                millisecond: clock.millisecond
            ),
            HPEmu48LegacyStatusOK
        )
        let first = readRTCBlock()
        XCTAssertEqual(
            writeRTC(
                year: clock.year, month: clock.month, day: clock.day,
                hour: clock.hour, minute: clock.minute, second: clock.second,
                millisecond: clock.millisecond
            ),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(readRTCBlock(), first)
    }

    func testRTCValidationAndROMNotLoaded() {
        XCTAssertEqual(
            hpemu48_legacy_rtc_write_time(nil),
            HPEmu48LegacyStatusInvalidArgument
        )

        // No ROM loaded yet: gPort0 is NULL.
        XCTAssertEqual(writeRTC(year: 2026, month: 8, day: 24), HPEmu48LegacyStatusROMNotLoaded)

        configureQSystemRAM()
        XCTAssertEqual(writeRTC(year: 2026, month: 0, day: 24), HPEmu48LegacyStatusInvalidArgument)
        XCTAssertEqual(writeRTC(year: 2026, month: 13, day: 24), HPEmu48LegacyStatusInvalidArgument)
        XCTAssertEqual(writeRTC(year: 2026, month: 8, day: 0), HPEmu48LegacyStatusInvalidArgument)
        XCTAssertEqual(
            writeRTC(year: 2026, month: 8, day: 24, hour: 24),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            writeRTC(year: 2026, month: 8, day: 24, minute: 60),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            writeRTC(year: 2026, month: 8, day: 24, second: 60),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            writeRTC(year: 2026, month: 8, day: 24, millisecond: 1000),
            HPEmu48LegacyStatusInvalidArgument
        )
    }
}
