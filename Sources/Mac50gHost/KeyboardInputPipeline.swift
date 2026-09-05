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
    case cancel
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

    public mutating func process(
        _ commands: [KeyboardInputCommand], at now: TimeInterval,
        speedMultiplier: Double = 1.0
    ) -> KeyboardInputOutput {
        advanceClock(to: now, speedMultiplier: speedMultiplier)
        var changes: [KeyboardMatrixChange] = []
        var tapResults: [UInt64: Bool] = [:]
        var firstCommand = commands.startIndex

        if let cancellation = commands.lastIndex(where: {
            if case .cancel = $0 { return true }
            return false
        }) {
            // 未应用的 press 不得短暂进入核心：释放不能撤销其已锁存的中断/唤醒。
            for command in commands[...cancellation] {
                if case .tap(let tap) = command { tapResults[tap.identifier] = false }
            }
            for tap in pendingTaps { tapResults[tap.identifier] = false }
            if let activeTap { tapResults[activeTap.request.identifier] = false }
            pendingTaps.removeAll(keepingCapacity: true)
            activeTap = nil
            changes += inputState.cancel()
            firstCommand = commands.index(after: cancellation)
        }

        for command in commands[firstCommand...] {
            switch command {
            case .change(let source, let targets, let pressed):
                // 外部来源不能占用内部 tap 命名空间，即便其原始名称为 "tap/1"。
                changes += inputState.change(
                    source: "host/\(source)", targets: targets, pressed: pressed, at: machineNow
                )
            case .tap(let tap):
                guard !tap.targets.isEmpty, tap.holdDuration.isFinite else {
                    tapResults[tap.identifier] = false
                    continue
                }
                pendingTaps.append(tap)
            case .cancel:
                break // 最后一次 cancel 已在上方处理，后缀不会包含此项。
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
