import Emu48LegacyCore
import Foundation
import Mac50gHost

/// Even reloading or resetting the same ROM rebuilds memory. Old snapshots cannot authorize input in a new session.
struct CalculatorSessionIdentity: Codable, Sendable {
    let id: UUID
    let model: String?
    let rom: String?

    init(model: HPEmu48LegacyModel, packedROM: Data) {
        id = UUID()
        switch model {
        case HPEmu48LegacyModel50g: self.model = "HP50g"
        case HPEmu48LegacyModel49G: self.model = "HP49G"
        case HPEmu48LegacyModel48GX: self.model = "HP48GX"
        case HPEmu48LegacyModel48SX: self.model = "HP48SX"
        default: self.model = nil
        }
        rom = Self.isHP50g215(model: model, packedROM: packedROM) ? "2.15" : nil
    }

    // Check loaded bytes including patches against the isolated 2.15 baseline. Ignore filename and model guesses.
    static func isHP50g215(model: HPEmu48LegacyModel, packedROM: Data) -> Bool {
        let baseline = "b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca"
        return model == HPEmu48LegacyModel50g && MachineStateStore.hexDigest(of: packedROM) == baseline
    }
}

/// Observe the existing pipeline only. Count matrix edges, completed control taps, and other input on the worker.
struct ControlInputProgress: Codable, Sendable {
    private(set) var presses: UInt64 = 0
    private var completed: UInt64 = 0
    private var interference: UInt64 = 0

    mutating func record(_ commands: [KeyboardInputCommand], output: KeyboardInputOutput) {
        // Only control taps reserve ID 0. Check sources too, since another hold on the same key can merge edges.
        if commands.contains(where: { command in
            switch command {
            case let .change(_, _, pressed): return pressed
            case let .tap(tap): return tap.identifier != 0
            case .userStroke: return true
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
        // Manual input can replace a canceled tap in the press count but cannot supply its completion record.
        count > 0 && interference == start.interference &&
            presses >= start.presses && presses - start.presses == UInt64(count) &&
            completed >= start.completed && completed - start.completed == UInt64(count)
    }
}

/// Collect all three values in one worker query. Leave recognition, image compression, and Base64 to the control queue.
struct CalculatorReadback: Codable, Sendable {
    let stack: ControlStackReadback
    let pixels: [UInt8]?
    let paper: HP82240PaperReadback
    var identity: CalculatorSessionIdentity?
    var modifiers: UInt8?
    var inputProgress: ControlInputProgress?
    var status: Status?
    // Local preview evidence only. Missing evidence cannot prove an unchanged machine.
    var protectedState: String?

    /// Keep the frame and its timing and display metadata at the same worker boundary.
    struct Status: Codable, Equatable, Sendable {
        let cpuIdle: Bool
        let keyboardPending: Bool
        let cycles: UInt64
        let displayOn: Bool
        let contrast: UInt8
        let annunciators: UInt8
    }

    static let maximumPaperBytes = 1 << 20
    static let unavailable = Self(stack: .unavailable("unavailable"), pixels: nil, paper: .unavailable)
}

enum ControlStackReadback: Codable, Sendable, Equatable {
    case captured([Data])
    // When off, verify only object identity across wake. A stored stack cannot establish a usable main screen.
    case poweredOff([Data])
    case unavailable(String, depth: Int? = nil)

    static let maximumDepth = 256
    static let maximumNibbles = 262_144

    /// Worker only. Emu48 Pick rereads DSKTOP each time, so separate requests could mix objects even at a constant depth.
    /// Here available means all raw objects were read. Verify the main screen separately.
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

        // Share one budget and scratch buffer across the stack. A failed level invalidates the whole read.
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
