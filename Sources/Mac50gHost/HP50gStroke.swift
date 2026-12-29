// A printed character can require a prefix. The ROM owns one-shot and locked ALPHA.
public struct HP50gStroke: Equatable, Sendable {
    public enum Shift: UInt8, Sendable { case none = 0, left, right }

    public let key: HP50gKey
    public let alpha: Bool?
    public let shift: Shift

    /// Leave ALPHA alone for navigation and editing keys.
    public init(_ key: HP50gKey, alpha: Bool? = nil, shift: Shift = .none) {
        self.key = key
        self.alpha = alpha
        self.shift = shift
    }

    func nextKey(annunciators: UInt8) -> HP50gKey {
        let current = annunciators & 3
        let toggleAlpha = alpha.map { $0 != (annunciators & 4 != 0) } ?? false
        // Clear a stale Shift before ALPHA, otherwise the ROM selects USER or ENTRY.
        if current != 0 && (toggleAlpha || current != shift.rawValue) {
            return current == 1 ? .leftShift : .rightShift
        }
        if toggleAlpha { return .alpha }
        if current != shift.rawValue { return shift == .left ? .leftShift : .rightShift }
        return key
    }
}

/// Run on the keyboard pipeline's calculator clock. Never represent a user's click as a control tap.
struct UserStrokeQueue: Sendable {
    private enum Entry: Sendable {
        case stroke(HP50gStroke)
        case native(source: String, targets: Set<KeyboardMatrixKey>, released: Bool)
    }
    private var pending: [Entry] = []
    private var releaseAt: Double?
    private var readyAt = 0.0
    private var deadline = 0.0
    private var prefixes = 0

    var isHolding: Bool { releaseAt != nil }
    var isPending: Bool { isHolding || !pending.isEmpty }

    mutating func enqueue(_ stroke: HP50gStroke, at now: Double) {
        if !isPending { deadline = now + 2 }
        pending.append(.stroke(stroke))
    }

    /// A digit arriving between ALPHA and a letter must not consume the prefix.
    /// Releases of keys already on the matrix still go straight through.
    mutating func deferChange(source: String, targets: Set<KeyboardMatrixKey>, pressed: Bool) -> Bool {
        guard isPending else { return false }
        if pressed {
            guard !targets.isEmpty, !targets.contains(where: \.isON) else { return false }
            pending.append(.native(source: source, targets: targets, released: false))
            return true
        }
        guard let index = pending.lastIndex(where: {
            if case .native(source, _, false) = $0 { return true }
            return false
        }), case let .native(_, down, _) = pending[index] else { return false }
        pending[index] = .native(source: source, targets: down, released: true)
        return true
    }

    mutating func advance(at now: Double, state: inout KeyboardInputState,
                          readModifiers: () -> UInt8?) -> [KeyboardMatrixChange] {
        if let releaseAt {
            guard now >= releaseAt else { return [] }
            self.releaseAt = nil
            // The ROM must see a break between two identical contacts, including repeated ALPHA.
            readyAt = now + 0.09
            deadline = now + 2
            return state.change(source: "keyboard", targets: [], pressed: false, at: now)
        }
        guard let entry = pending.first, now >= readyAt else { return [] }
        // Never replay stale input when a busy or switched-off calculator returns to idle.
        guard now < deadline else {
            self = Self()
            return []
        }
        guard state.heldKeys.isEmpty else { return [] }
        let stroke: HP50gStroke
        switch entry {
        case .native(let source, let targets, let released):
            pending.removeFirst()
            // A completed click needs its own timed break. A held key returns to its original source.
            if released { releaseAt = now + max(0.06, state.minimumHold) }
            return state.change(source: released ? "keyboard" : source, targets: targets, pressed: true, at: now)
        case .stroke(let value): stroke = value
        }
        guard let modifiers = readModifiers() else { return [] }
        let next = stroke.nextKey(annunciators: modifiers)
        if next == stroke.key {
            pending.removeFirst()
            prefixes = 0
        } else {
            // At most: clear Shift, leave one-shot and locked ALPHA, then select Shift.
            guard prefixes < 4 else {
                self = Self()
                return []
            }
            prefixes += 1
        }
        releaseAt = now + max(0.06, state.minimumHold)
        return state.change(source: "keyboard", targets: KeyboardMatrixKey.targets(for: next),
                            pressed: true, at: now)
    }
}
