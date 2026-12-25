import Emu48LegacyCore
import Foundation
import Mac50gHost

/// 同一份 ROM 重载或复位也会重建内存，旧快照不能授权新会话的按键。
struct CalculatorSessionIdentity: Sendable {
    let id = UUID()
    let model: String?
    let rom: String?

    init(model: HPEmu48LegacyModel, packedROM: Data) {
        switch model {
        case HPEmu48LegacyModel50g: self.model = "HP50g"
        case HPEmu48LegacyModel49G: self.model = "HP49G"
        case HPEmu48LegacyModel48GX: self.model = "HP48GX"
        case HPEmu48LegacyModel48SX: self.model = "HP48SX"
        default: self.model = nil
        }
        // 与隔离评测的 2.15 基线一致。只信任实际加载的字节（含补丁），不按文件名或机型猜测。
        let baseline = "b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca"
        rom = model == HPEmu48LegacyModel50g && MachineStateStore.hexDigest(of: packedROM) == baseline
            ? "2.15" : nil
    }
}

/// 只观察已有键盘管线。矩阵边沿、正常完成的控制 tap 及其它输入都在 worker 上记账。
struct ControlInputProgress: Sendable {
    private(set) var presses: UInt64 = 0
    private var completed: UInt64 = 0
    private var interference: UInt64 = 0

    mutating func record(_ commands: [KeyboardInputCommand], output: KeyboardInputOutput) {
        // 仅控制 tap 保留编号 0。同键被外部来源按住时，管线可能合并边沿，故还要检查输入来源。
        if commands.contains(where: { command in
            switch command {
            case let .change(_, _, pressed): return pressed
            case let .tap(tap): return tap.identifier != 0
            case .cancel, .cancelControl, .cancelUser: return false
            }
        }) { interference += 1 }
        if output.tapResults[0] == true { completed += 1 }
    }

    mutating func recordMatrix(_ change: KeyboardMatrixChange, accepted: Bool) {
        if !accepted { interference += 1 }
        else if change.pressed { presses += 1 }
    }

    func confirms(_ count: Int, since start: Self) -> Bool {
        // 末键已入队却被撤销时，稍后的手动输入即使补足按下数，也不能补出控制 tap 的完成记录。
        count > 0 && interference == start.interference &&
            presses >= start.presses && presses - start.presses == UInt64(count) &&
            completed >= start.completed && completed - start.completed == UInt64(count)
    }
}

/// 三份数据必须由同一次 worker 查询产生。识字、压图和 Base64 留给控制队列。
struct CalculatorReadback: Sendable {
    let stack: ControlStackReadback
    let pixels: [UInt8]?
    let paper: HP82240PaperReadback
    var identity: CalculatorSessionIdentity?
    var modifiers: UInt8?
    var inputProgress: ControlInputProgress?

    static let maximumPaperBytes = 1 << 20
    static let unavailable = Self(stack: .unavailable("unavailable"), pixels: nil, paper: .unavailable)
}

enum ControlStackReadback: Sendable, Equatable {
    case captured([Data])
    // 关机时只能核对唤醒前后的对象身份，不能把内存中的栈当作可操作的主屏。
    case poweredOff([Data])
    case unavailable(String, depth: Int? = nil)

    static let maximumDepth = 256
    static let maximumNibbles = 262_144

    /// 仅在 worker 内调用。Emu48 的 Pick 每次重读 DSKTOP，分次入队即使深度不变
    /// 也可能混入另一时刻的对象。这里的 available 只证明原始对象齐全，主屏另验。
    static func capture(
        romLoaded: Bool,
        state: HPEmu48LegacyProbeState,
        keyboardPending: Bool,
        readDepth: (UnsafeMutablePointer<UInt32>?) -> HPEmu48LegacyStatus = hpemu48_legacy_rpl_depth,
        pick: (UInt32, UnsafeMutablePointer<UInt8>?, Int, UnsafeMutablePointer<Int>?) -> HPEmu48LegacyStatus
            = hpemu48_legacy_rpl_pick
    ) -> Self {
        guard romLoaded else { return .unavailable("unavailable") }
        guard state.shutdown != 0, !keyboardPending else { return .unavailable("busy") }
        func complete(_ levels: [Data]) -> Self {
            state.displayOn == 0 ? .poweredOff(levels) : .captured(levels)
        }
        var count: UInt32 = 0
        guard readDepth(&count) == HPEmu48LegacyStatusOK else { return .unavailable("invalid_depth") }
        let depth = Int(count)
        guard depth <= maximumDepth else { return .unavailable("depth_limit", depth: depth) }
        guard depth > 0 else { return complete([]) }

        // 预算按全栈累计。复用同一个临时缓冲区，任意一层失败都不能把前缀当作完整栈。
        var buffer = [UInt8](repeating: 0, count: maximumNibbles)
        var remaining = maximumNibbles
        var levels: [Data] = []
        for level in 1...count {
            guard remaining >= 5 else { return .unavailable("nibble_limit", depth: depth) }
            var written = 0
            let status = buffer.withUnsafeMutableBufferPointer {
                pick(level, $0.baseAddress, remaining, &written)
            }
            if status == HPEmu48LegacyStatusBufferTooSmall || written > remaining {
                return .unavailable("nibble_limit", depth: depth)
            }
            guard status == HPEmu48LegacyStatusOK, written >= 5,
                  buffer.prefix(written).allSatisfy({ $0 <= 0x0F }) else {
                return .unavailable("invalid_level", depth: depth)
            }
            levels.append(Data(buffer.prefix(written)))
            remaining -= written
        }
        return complete(levels)
    }
}
