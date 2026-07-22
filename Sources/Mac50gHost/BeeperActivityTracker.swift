import Foundation

public struct BeeperActivityTracker: Sendable {
    public static let defaultMinimumVisibleDuration: TimeInterval = 0.12

    private let minimumVisibleDuration: TimeInterval
    private var edgeActivityUntil: TimeInterval = 0
    private var toneActivityUntil: TimeInterval = 0

    public init(
        minimumVisibleDuration: TimeInterval = Self.defaultMinimumVisibleDuration
    ) {
        precondition(minimumVisibleDuration >= 0)
        self.minimumVisibleDuration = minimumVisibleDuration
    }

    public mutating func observeEdge(at time: TimeInterval) {
        edgeActivityUntil = max(
            edgeActivityUntil,
            time + minimumVisibleDuration
        )
    }

    public mutating func observeTone(
        duration: TimeInterval,
        at time: TimeInterval
    ) {
        guard duration > 0 else { return }
        toneActivityUntil = max(toneActivityUntil, time) + duration
        edgeActivityUntil = max(
            edgeActivityUntil,
            time + minimumVisibleDuration
        )
    }

    public func isActive(at time: TimeInterval) -> Bool {
        time < edgeActivityUntil || time < toneActivityUntil
    }

    public mutating func reset() {
        edgeActivityUntil = 0
        toneActivityUntil = 0
    }
}
