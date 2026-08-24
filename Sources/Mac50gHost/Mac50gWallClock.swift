import Foundation

/// 主机本地墙钟的拆分分量，用于把当前时间注入核心 RTC 种子。纯值、平台无关，
/// 供 `EmulatorSession` 使用并可单元测试（固定 `Calendar`/`TimeZone` 避免抖动）。
public struct WallClockComponents: Equatable, Sendable {

    /// 完整年份（如 2026）。
    public var year: Int
    /// 月 1...12。
    public var month: Int
    /// 日 1...31。
    public var day: Int
    /// 时 0...23。
    public var hour: Int
    /// 分 0...59。
    public var minute: Int
    /// 秒 0...59。
    public var second: Int
    /// 毫秒 0...999。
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

    /// 用给定日历从时间点拆出本地墙钟分量。日历决定时区与历法；缺失分量回退为 0。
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
