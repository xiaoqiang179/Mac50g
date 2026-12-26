import Foundation

/// RTC seeding writes Port0 directly, so allow it only on a fresh machine before execution starts.
/// Exact snapshot restore and host wake must preserve RAM/CPU consistency without out-of-band writes.
public enum RTCSeedContext: Sendable {
    case freshMemory
    case machineReset
    case restoredMachineState
    case hostWake

    public var shouldWritePort0: Bool {
        switch self {
        case .freshMemory, .machineReset:
            true
        case .restoredMachineState, .hostWake:
            false
        }
    }
}

/// Platform-independent local wall-clock components for the `EmulatorSession` RTC seed.
/// Fix `Calendar` and `TimeZone` in unit tests to keep the result deterministic.
public struct WallClockComponents: Equatable, Sendable {

    /// Full year, such as 2026.
    public var year: Int
    /// Month, 1...12.
    public var month: Int
    /// Day, 1...31.
    public var day: Int
    /// Hour, 0...23.
    public var hour: Int
    /// Minute, 0...59.
    public var minute: Int
    /// Second, 0...59.
    public var second: Int
    /// Millisecond, 0...999.
    public var millisecond: Int

    public init(
        year: Int,
        month: Int,
        day: Int,
        hour: Int,
        minute: Int,
        second: Int,
        millisecond: Int
    ) {
        self.year = year
        self.month = month
        self.day = day
        self.hour = hour
        self.minute = minute
        self.second = second
        self.millisecond = millisecond
    }

    /// The supplied calendar determines calendar system and time zone. Missing local components default to 0.
    public init(date: Date, calendar: Calendar) {
        let components = calendar.dateComponents(
            [.year, .month, .day, .hour, .minute, .second, .nanosecond],
            from: date
        )
        self.init(
            year: components.year ?? 0,
            month: components.month ?? 0,
            day: components.day ?? 0,
            hour: components.hour ?? 0,
            minute: components.minute ?? 0,
            second: components.second ?? 0,
            millisecond: (components.nanosecond ?? 0) / 1_000_000
        )
    }
}
