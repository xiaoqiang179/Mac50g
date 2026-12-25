import Foundation

public struct KeyboardTapRequest: Sendable {
    public let identifier: UInt64
    public let targets: Set<KeyboardMatrixKey>
    /// 保持时长，以“计算器时间”秒计（1× 下等于墙钟秒，倍速无关）。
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
    /// 释放全部来源，并丢弃同一批里尚未应用的按键。
    case cancel
    /// 只释放 AI 的 tap 与 `control/` 来源。同一批里尚未应用的用户按键仍会应用。
    case cancelControl
    /// 只释放用户键盘来源。同一批里尚未应用的 AI tap 与 `control/` 按键仍会应用。
    case cancelUser
}

public struct KeyboardInputOutput: Sendable {
    public let changes: [KeyboardMatrixChange]
    public let tapResults: [UInt64: Bool]
}

/// Worker mailbox 的确定性处理边界；调用方提供单调墙钟时间与当前运行倍速，
/// 并应用返回的矩阵边沿。
///
/// 时间语义：`minimumHold` 与 tap 的 `holdDuration` 均按“计算器时间”计（1× 墙钟秒）；
/// 内部把墙钟增量按 `speedMultiplier` 积分成计算器时间，使一次按键在任意运行倍速下
/// 保持相同长度的计算器时间，避免高倍速时被 ROM 当作过长按住而触发过量重复键。
public struct KeyboardInputPipeline: Sendable {
    private var inputState = KeyboardInputState()
    private var pendingTaps: [KeyboardTapRequest] = []
    private var activeTap: (request: KeyboardTapRequest, releaseAt: TimeInterval)?
    /// 墙钟→计算器时间换算基准：以上一次 process 的墙钟为锚，按当前倍速积分增量。
    private var lastWallTime: TimeInterval?
    private var machineNow: TimeInterval = 0

    public init() {}

    public var hasPendingTaps: Bool {
        activeTap != nil || !pendingTaps.isEmpty
    }

    // 按住的组合键以及最短按压时间内延迟释放的矩阵位也会影响下一帧。
    package var hasActiveInput: Bool {
        hasPendingTaps || !inputState.heldKeys.isEmpty
    }

    public mutating func process(
        _ commands: [KeyboardInputCommand], at now: TimeInterval,
        speedMultiplier: Double = 1.0
    ) -> KeyboardInputOutput {
        advanceClock(to: now, speedMultiplier: speedMultiplier)
        var changes: [KeyboardMatrixChange] = []
        var tapResults: [UInt64: Bool] = [:]
        var cursor = commands.startIndex
        var index = commands.startIndex

        // 每个取消命令都是屏障：屏障前尚未应用的按键按取消种类取舍，
        // 不能先按下再释放，否则 ROM 可能已经锁存中断或唤醒。
        while index < commands.endIndex {
            let command = commands[index]
            let next = commands.index(after: index)
            switch command {
            case .cancel:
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
                changes += apply(
                    commands[cursor..<index], preserving: .ai, tapResults: &tapResults)
                changes += inputState.cancelSources { !isAIKeyboardSource($0) }
                cursor = next
            case .change, .tap:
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

        if activeTap == nil, !pendingTaps.isEmpty {
            let tap = pendingTaps.removeFirst()
            changes += inputState.change(
                source: "tap/\(tap.identifier)", targets: tap.targets, pressed: true,
                at: machineNow
            )
            activeTap = (tap, machineNow + max(tap.holdDuration, inputState.minimumHold))
        }

        return KeyboardInputOutput(changes: changes, tapResults: tapResults)
    }

    private enum PreservedInput {
        case user
        case ai
    }

    /// 管道内部把外部来源加上 `host/` 前缀。AI 按住键的原始来源是 `control/<key>`。
    private func isControlHold(_ source: String) -> Bool {
        source == "control" || source.hasPrefix("control/")
    }

    private mutating func applyChange(
        source: String, targets: Set<KeyboardMatrixKey>, pressed: Bool
    ) -> [KeyboardMatrixChange] {
        // 外部来源不能占用内部 tap 命名空间，即便其原始名称为 "tap/1"。
        inputState.change(
            source: "host/\(source)", targets: targets, pressed: pressed, at: machineNow)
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

    /// 应用屏障前要保留的命令。被丢掉的 tap 记为失败，被丢掉的 change 不进入矩阵。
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
            case .cancel, .cancelControl, .cancelUser:
                break
            }
        }
        return changes
    }

    /// 把墙钟增量按倍速积分成计算器时间。首次调用以该墙钟时刻为时间基准；
    /// 后续每次 process 用两次调用之间的墙钟差 × 当前倍速推进计算器时钟。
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

/// AI 注入进矩阵后的来源名：tap 用内部 `tap/<id>`，control 按住键被加上 `host/` 前缀。
private func isAIKeyboardSource(_ source: String) -> Bool {
    source.hasPrefix("tap/") || source == "host/control" || source.hasPrefix("host/control/")
}
