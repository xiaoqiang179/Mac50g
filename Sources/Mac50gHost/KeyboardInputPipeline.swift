import Foundation

public struct KeyboardTapRequest: Sendable {
    public let identifier: UInt64
    public let targets: Set<KeyboardMatrixKey>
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

/// Worker mailbox 的确定性处理边界；调用方提供单调时间，并应用返回的矩阵边沿。
public struct KeyboardInputPipeline: Sendable {
    private var inputState = KeyboardInputState()
    private var pendingTaps: [KeyboardTapRequest] = []
    private var activeTap: (request: KeyboardTapRequest, releaseAt: TimeInterval)?

    public init() {}

    public mutating func process(
        _ commands: [KeyboardInputCommand], at now: TimeInterval
    ) -> KeyboardInputOutput {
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
                    source: "host/\(source)", targets: targets, pressed: pressed, at: now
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

        changes += inputState.advance(to: now)

        if let activeTap, now >= activeTap.releaseAt {
            let tap = activeTap.request
            changes += inputState.change(
                source: "tap/\(tap.identifier)", targets: tap.targets, pressed: false, at: now
            )
            tapResults[tap.identifier] = true
            self.activeTap = nil
        }

        if activeTap == nil, !pendingTaps.isEmpty {
            let tap = pendingTaps.removeFirst()
            changes += inputState.change(
                source: "tap/\(tap.identifier)", targets: tap.targets, pressed: true, at: now
            )
            activeTap = (tap, now + max(tap.holdDuration, inputState.minimumHold))
        }

        return KeyboardInputOutput(changes: changes, tapResults: tapResults)
    }
}
