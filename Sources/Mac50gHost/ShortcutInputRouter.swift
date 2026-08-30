import Foundation

public struct ShortcutKeyChange: Equatable, Sendable {
    public let key: HP50gKey
    public let source: String
    public let pressed: Bool
}

/// Locks each target at key-down; configuration and modifiers may change before key-up.
public struct ShortcutInputRouter: Sendable {
    private struct Press: Sendable {
        let stroke: HostKeyStroke
        let target: HP50gKey
        let source: String
    }
    private var presses: [UInt16: Press] = [:]
    private var sequence: UInt64 = 0
    private var generation: UInt64 = 0
    private let identifier = UUID().uuidString

    public init() {}
    public var activeKeys: Set<HP50gKey> { Set(presses.values.map(\.target)) }

    public mutating func keyDown(
        _ stroke: HostKeyStroke, isRepeat: Bool = false, resolver: ShortcutResolver
    ) -> [ShortcutKeyChange] {
        guard !isRepeat, presses[stroke.keyCode] == nil,
              let target = resolver.target(for: stroke) else { return [] }
        sequence &+= 1
        let source = "shortcut/\(identifier)/\(generation)/\(sequence)"
        presses[stroke.keyCode] = Press(stroke: stroke, target: target, source: source)
        return [.init(key: target, source: source, pressed: true)]
    }

    public mutating func keyUp(keyCode: UInt16) -> [ShortcutKeyChange] {
        guard let press = presses.removeValue(forKey: keyCode) else { return [] }
        return [.init(key: press.target, source: press.source, pressed: false)]
    }

    /// Command key equivalents can miss key-up; the last Command release is a safe boundary.
    public mutating func modifiersChanged(_ modifiers: HostKeyModifiers) -> [ShortcutKeyChange] {
        guard !modifiers.contains(.command) else { return [] }
        let codes = presses.keys.filter { presses[$0]!.stroke.modifiers.contains(.command) }.sorted()
        return codes.flatMap { keyUp(keyCode: $0) }
    }

    public mutating func cancel() -> [ShortcutKeyChange] {
        let changes = presses.keys.sorted().flatMap { keyUp(keyCode: $0) }
        generation &+= 1
        return changes
    }
}
