import Emu48LegacyCore
import Foundation
import Mac50gHost

/// 三份数据必须由同一次 worker 查询产生。识字、压图和 Base64 留给控制队列。
struct CalculatorReadback: Sendable {
    let stack: ControlStackReadback
    let pixels: [UInt8]?
    let paper: HP82240PaperReadback

    static let maximumPaperBytes = 1 << 20
    static let unavailable = Self(stack: .unavailable("unavailable"), pixels: nil, paper: .unavailable)
}

enum ControlStackReadback: Sendable, Equatable {
    case captured([Data])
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
        guard state.displayOn != 0 else { return .unavailable("shutdown") }
        guard state.shutdown != 0, !keyboardPending else { return .unavailable("busy") }
        var count: UInt32 = 0
        guard readDepth(&count) == HPEmu48LegacyStatusOK else { return .unavailable("invalid_depth") }
        let depth = Int(count)
        guard depth <= maximumDepth else { return .unavailable("depth_limit", depth: depth) }
        guard depth > 0 else { return .captured([]) }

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
        return .captured(levels)
    }
}
