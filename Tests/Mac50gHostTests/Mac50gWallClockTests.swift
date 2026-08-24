import XCTest
@testable import Mac50gHost

final class Mac50gWallClockTests: XCTestCase {
    func testRTCSeedPolicyOnlyWritesFreshOrResetMemory() {
        XCTAssertTrue(RTCSeedContext.freshMemory.shouldWritePort0)
        XCTAssertTrue(RTCSeedContext.machineReset.shouldWritePort0)
        XCTAssertFalse(RTCSeedContext.restoredMachineState.shouldWritePort0)
        XCTAssertFalse(RTCSeedContext.hostWake.shouldWritePort0)
    }

    private func utcCalendar() -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return calendar
    }

    func testComponentsFromUTC() {
        let calendar = utcCalendar()
        let date = calendar.date(from: DateComponents(
            year: 2026, month: 8, day: 24,
            hour: 12, minute: 34, second: 56,
            nanosecond: 789_000_000
        ))!

        let components = WallClockComponents(date: date, calendar: calendar)
        XCTAssertEqual(components.year, 2026)
        XCTAssertEqual(components.month, 8)
        XCTAssertEqual(components.day, 24)
        XCTAssertEqual(components.hour, 12)
        XCTAssertEqual(components.minute, 34)
        XCTAssertEqual(components.second, 56)
        XCTAssertEqual(components.millisecond, 789)
    }

    func testComponentsHonorTimeZone() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 2 * 3600)!

        // 12:00 UTC is 14:00 in the +02:00 calendar.
        let date = DateComponents(
            year: 2026, month: 8, day: 24,
            hour: 12, minute: 0, second: 0
        )
        let utcInstant = utcCalendar().date(from: date)!
        let local = WallClockComponents(date: utcInstant, calendar: calendar)
        XCTAssertEqual(local.hour, 14)
    }

    func testMillisecondFlooring() {
        let calendar = utcCalendar()
        let date = calendar.date(from: DateComponents(
            year: 2026, month: 8, day: 24,
            nanosecond: 123_456_789
        ))!

        let components = WallClockComponents(date: date, calendar: calendar)
        XCTAssertEqual(components.millisecond, 123)
    }
}
