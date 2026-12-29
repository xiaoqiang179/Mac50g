import Foundation

public struct KeyboardTapRequest: Sendable {
    public let identifier: UInt64
    public let targets: Set<KeyboardMatrixKey>
    /// Hold time in calculator seconds, equal to wall seconds at 1× and independent of the speed setting.
    public let holdDuration: TimeInterval

    public init(identifier: UInt64, targets: Set<KeyboardMatrixKey>, holdDuration: TimeInterval) {
        self.identifier = identifier
        self.targets = targets
        self.holdDuration = holdDuration
    }
}

public enum KeyboardInputCommand: Sendable {
    case change(source: String, targets: Set<KeyboardMatrixKey>, pressed: Bool)
    case tap(KeyboardTapRequest)
    case userStroke(HP50gStroke)
    /// Release all sources and discard unapplied keys in this batch.
    case cancel
    /// Release AI taps and `control/` sources only. Pending user keys in the same batch still apply.
    case cancelControl
    /// Release user keyboard sources only. Pending AI taps and `control/` keys in the same batch still apply.
    case cancelUser
}

public struct KeyboardInputOutput: Sendable {
    public let changes: [KeyboardMatrixChange]
    public let tapResults: [UInt64: Bool]
}

/// Deterministic worker mailbox boundary. The caller supplies monotonic wall time and the current speed,
/// then applies the returned matrix edges.
///
/// `minimumHold` and tap `holdDuration` use calculator seconds, equal to wall seconds at 1×.
/// Integrate wall-time deltas with `speedMultiplier` so each press lasts the same number of
/// calculator seconds at every speed. Otherwise a fast ROM can generate excessive repeats.
public struct KeyboardInputPipeline: Sendable {
    private var inputState = KeyboardInputState()
    private var pendingTaps: [KeyboardTapRequest] = []
    private var activeTap: (request: KeyboardTapRequest, releaseAt: TimeInterval)?
    private var strokes = UserStrokeQueue()
    /// Anchor conversion at the previous process call and scale the elapsed wall time by the current speed.
    private var lastWallTime: TimeInterval?
    private var machineNow: TimeInterval = 0

    public init() {}

    public var hasPendingTaps: Bool {
        activeTap != nil || !pendingTaps.isEmpty || strokes.isPending
    }

    // Held chords and matrix bits awaiting their minimum hold time also affect the next frame.
    package var hasActiveInput: Bool {
        hasPendingTaps || !inputState.heldKeys.isEmpty
    }

    public mutating func process(
        _ commands: [KeyboardInputCommand], at now: TimeInterval,
        speedMultiplier: Double = 1.0, readModifiers: () -> UInt8? = { nil }
    ) -> KeyboardInputOutput {
        advanceClock(to: now, speedMultiplier: speedMultiplier)
        var changes: [KeyboardMatrixChange] = []
        var tapResults: [UInt64: Bool] = [:]
        var cursor = commands.startIndex
        var index = commands.startIndex

        // Each cancellation is a barrier. Filter pending keys before it according to the cancellation type.
        // Pressing and then releasing a canceled key could already latch a ROM interrupt or wake the calculator.
        while index < commands.endIndex {
            let command = commands[index]
            let next = commands.index(after: index)
            switch command {
            case .cancel:
                strokes = UserStrokeQueue()
                failQueuedTaps(commands[cursor..<index], tapResults: &tapResults)
                failOutstandingTaps(&tapResults)
                changes += inputState.cancel()
                cursor = next
            case .cancelControl:
                changes += apply(
                    commands[cursor..<index], preserving: .user, tapResults: &tapResults)
                failOutstandingTaps(&tapResults)
                changes += inputState.cancelSources { isAIKeyboardSource($0) }
                cursor = next
            case .cancelUser:
                strokes = UserStrokeQueue()
                changes += apply(
                    commands[cursor..<index], preserving: .ai, tapResults: &tapResults)
                changes += inputState.cancelSources { !isAIKeyboardSource($0) }
                cursor = next
            case .change, .tap, .userStroke:
                break
            }
            index = next
        }

        for command in commands[cursor...] {
            switch command {
            case .change(let source, let targets, let pressed):
                changes += applyChange(source: source, targets: targets, pressed: pressed)
            case .tap(let tap):
                enqueue(tap, tapResults: &tapResults)
            case .userStroke(let stroke):
                strokes.enqueue(stroke, at: machineNow)
            case .cancel, .cancelControl, .cancelUser:
                break
            }
        }

        changes += inputState.advance(to: machineNow)

        if let activeTap, machineNow >= activeTap.releaseAt {
            let tap = activeTap.request
            changes += inputState.change(
                source: "tap/\(tap.identifier)", targets: tap.targets, pressed: false,
                at: machineNow
            )
            tapResults[tap.identifier] = true
            self.activeTap = nil
        }

        if activeTap == nil, !strokes.isHolding, !pendingTaps.isEmpty {
            let tap = pendingTaps.removeFirst()
            changes += inputState.change(
                source: "tap/\(tap.identifier)", targets: tap.targets, pressed: true,
                at: machineNow
            )
            activeTap = (tap, machineNow + max(tap.holdDuration, inputState.minimumHold))
        }

        if strokes.isPending {
            changes += strokes.advance(at: machineNow, state: &inputState, readModifiers: readModifiers)
        }

        return KeyboardInputOutput(changes: changes, tapResults: tapResults)
    }

    private enum PreservedInput {
        case user
        case ai
    }

    /// External sources gain the `host/` prefix. An AI hold originally arrives as `control/<key>`.
    private func isControlHold(_ source: String) -> Bool {
        source == "control" || source.hasPrefix("control/")
    }

    private mutating func applyChange(
        source: String, targets: Set<KeyboardMatrixKey>, pressed: Bool
    ) -> [KeyboardMatrixChange] {
        // An external source named "tap/1" must never take over the internal tap namespace.
        let host = "host/\(source)"
        if !isControlHold(source), strokes.deferChange(source: host, targets: targets, pressed: pressed) {
            return []
        }
        return inputState.change(source: host, targets: targets, pressed: pressed, at: machineNow)
    }

    private mutating func enqueue(
        _ tap: KeyboardTapRequest, tapResults: inout [UInt64: Bool]
    ) {
        guard !tap.targets.isEmpty, tap.holdDuration.isFinite else {
            tapResults[tap.identifier] = false
            return
        }
        pendingTaps.append(tap)
    }

    private func failQueuedTaps(
        _ commands: ArraySlice<KeyboardInputCommand>,
        tapResults: inout [UInt64: Bool]
    ) {
        for command in commands {
            if case .tap(let tap) = command { tapResults[tap.identifier] = false }
        }
    }

    private mutating func failOutstandingTaps(_ tapResults: inout [UInt64: Bool]) {
        for tap in pendingTaps { tapResults[tap.identifier] = false }
        if let activeTap { tapResults[activeTap.request.identifier] = false }
        pendingTaps.removeAll(keepingCapacity: true)
        activeTap = nil
    }

    /// Apply retained commands before the barrier. Dropped taps fail and dropped changes never reach the matrix.
    private mutating func apply(
        _ commands: ArraySlice<KeyboardInputCommand>,
        preserving: PreservedInput,
        tapResults: inout [UInt64: Bool]
    ) -> [KeyboardMatrixChange] {
        var changes: [KeyboardMatrixChange] = []
        for command in commands {
            switch command {
            case .change(let source, let targets, let pressed):
                let keep: Bool
                switch preserving {
                case .user: keep = !isControlHold(source)
                case .ai: keep = isControlHold(source)
                }
                if keep {
                    changes += applyChange(source: source, targets: targets, pressed: pressed)
                }
            case .tap(let tap):
                switch preserving {
                case .user:
                    tapResults[tap.identifier] = false
                case .ai:
                    enqueue(tap, tapResults: &tapResults)
                }
            case .userStroke(let stroke):
                if case .user = preserving { strokes.enqueue(stroke, at: machineNow) }
            case .cancel, .cancelControl, .cancelUser:
                break
            }
        }
        return changes
    }

    /// Convert elapsed wall time to calculator time. The first call sets the wall-clock baseline.
    /// Each subsequent process call advances the calculator clock by elapsed wall time times the current speed.
    private mutating func advanceClock(to wallNow: TimeInterval, speedMultiplier: Double) {
        let multiplier = max(speedMultiplier, 0)
        if let lastWallTime {
            machineNow += max(wallNow - lastWallTime, 0) * multiplier
        } else {
            machineNow = wallNow
        }
        lastWallTime = wallNow
    }
}

/// Matrix sources use `tap/<id>` for internal taps and prefix held control keys with `host/`.
private func isAIKeyboardSource(_ source: String) -> Bool {
    source.hasPrefix("tap/") || source == "host/control" || source.hasPrefix("host/control/")
}
