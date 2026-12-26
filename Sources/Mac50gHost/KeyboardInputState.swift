import Foundation

/// A single physical matrix bit, or the independent ON line. No AppKit state.
public struct KeyboardMatrixKey: Hashable, Comparable, Sendable {
    private let index: Int
    public var isON: Bool { index == 72 }
    public var row: UInt8 { UInt8(isON ? 0 : index / 8) }
    public var mask: UInt16 { isON ? 0x8000 : UInt16(1 << (index % 8)) }

    public static func < (lhs: Self, rhs: Self) -> Bool { lhs.index < rhs.index }

    public static func targets(output: Int, input: Int) -> Set<Self> {
        if input == 0x8000 { return [Self(index: 72)] }
        guard (0..<9).contains(output), (0...255).contains(input) else { return [] }
        return Set((0..<8).filter { input & (1 << $0) != 0 }.map {
            Self(index: output * 8 + $0)
        })
    }

    public static func targets(for key: HP50gKey) -> Set<Self> {
        guard let matrix = key.matrixBinding else { return [Self(index: 72)] }
        return targets(output: Int(matrix.row), input: Int(matrix.mask))
    }
}

public struct KeyboardMatrixChange: Equatable, Sendable {
    public let key: KeyboardMatrixKey
    public let pressed: Bool
}

/// Shared by physical keys, screen buttons, KML buttons and debug taps on the worker.
/// Time is supplied by the caller so hold deadlines and cancellation are testable.
///
/// All `at` timestamps and `minimumHold` use calculator seconds, equal to wall seconds at 1×.
/// `KeyboardInputPipeline` scales wall time before passing it in, keeping the minimum hold for a
/// quick tap from stretching into a long press at higher speeds.
public struct KeyboardInputState: Sendable {
    private var sources: [String: Set<KeyboardMatrixKey>] = [:]
    private var pressedAt: [KeyboardMatrixKey: TimeInterval] = [:]
    private var releases: [KeyboardMatrixKey: TimeInterval] = [:]
    public let minimumHold: TimeInterval

    public init(minimumHold: TimeInterval = 0.05) {
        self.minimumHold = max(0, minimumHold)
    }

    public var heldKeys: Set<KeyboardMatrixKey> { Set(pressedAt.keys) }

    public mutating func change(
        source: String, targets: Set<KeyboardMatrixKey>, pressed: Bool, at now: TimeInterval
    ) -> [KeyboardMatrixChange] {
        if pressed {
            guard !targets.isEmpty else { return [] }
            sources[source] = targets
        } else {
            // The release removes only this source, never another source's matrix bit.
            sources[source] = nil
        }
        let desired = sources.values.reduce(into: Set<KeyboardMatrixKey>()) { $0.formUnion($1) }
        var changes: [KeyboardMatrixChange] = []
        for key in desired.sorted() {
            releases[key] = nil
            if pressedAt[key] == nil {
                pressedAt[key] = now
                changes.append(.init(key: key, pressed: true))
            }
        }
        for key in Set(pressedAt.keys).subtracting(desired).sorted() {
            releases[key] = pressedAt[key]! + minimumHold
        }
        changes += advance(to: now)
        return changes
    }

    public mutating func advance(to now: TimeInterval) -> [KeyboardMatrixChange] {
        let due = releases.keys.filter { releases[$0]! <= now }.sorted()
        return due.map { key in
            releases[key] = nil
            pressedAt[key] = nil
            return .init(key: key, pressed: false)
        }
    }

    /// Cancellation intentionally bypasses the minimum hold, including deferred releases.
    public mutating func cancel() -> [KeyboardMatrixChange] {
        let changes = pressedAt.keys.sorted().map { KeyboardMatrixChange(key: $0, pressed: false) }
        sources.removeAll()
        pressedAt.removeAll()
        releases.removeAll()
        return changes
    }

    /// Release matching sources immediately, bypassing the minimum hold. Other sources keep their keys down.
    public mutating func cancelSources(
        where matches: (String) -> Bool
    ) -> [KeyboardMatrixChange] {
        let removed = sources.keys.filter(matches)
        guard !removed.isEmpty else { return [] }
        for source in removed {
            sources[source] = nil
        }
        let desired = sources.values.reduce(into: Set<KeyboardMatrixKey>()) { $0.formUnion($1) }
        var changes: [KeyboardMatrixChange] = []
        for key in Set(pressedAt.keys).subtracting(desired).sorted() {
            pressedAt[key] = nil
            releases[key] = nil
            changes.append(.init(key: key, pressed: false))
        }
        return changes
    }
}
