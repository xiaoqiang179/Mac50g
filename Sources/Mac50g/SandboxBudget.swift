import Foundation

enum SandboxStop: String, Codable, Sendable {
    case interrupted, input, instructions, elapsed, paper
}

/// The native host may lower a burst limit. Neither a key nor a restored machine supplies these values.
struct SandboxLimits: Codable, Sendable {
    var instructions = 4_000_000
    var paperBytes = 8_192
    var seconds = 8

    func validate() throws {
        let ceiling = Self()
        guard (1...ceiling.instructions).contains(instructions),
              (1...ceiling.paperBytes).contains(paperBytes),
              (1...ceiling.seconds).contains(seconds) else { throw SandboxError.invalidFrame }
    }
}

struct SandboxUsage: Codable, Equatable, Sendable {
    static let maximum = Self(keys: 1_024, instructions: 64_000_000, paperBytes: 65_536)

    var keys = 0
    var instructions = 0
    var paperBytes = 0

    func validate() throws {
        guard (0...Self.maximum.keys).contains(keys), (0...Self.maximum.instructions).contains(instructions),
              (0...Self.maximum.paperBytes).contains(paperBytes) else { throw SandboxError.invalidFrame }
    }
}

/// Worker-queue state. The per-gesture ceilings include work after key-up, even without a single LCD poll.
struct SandboxBudget: Sendable {
    private let limits: SandboxLimits
    private(set) var usage: SandboxUsage
    private(set) var stop: SandboxStop?
    private var deadline = ContinuousClock.now
    private var instructionEnd = 0
    private(set) var paperRemaining = 0
    var instructionsRemaining: Int { instructionEnd - usage.instructions }

    init(limits: SandboxLimits, usage: SandboxUsage) throws {
        try limits.validate()
        try usage.validate()
        self.limits = limits
        self.usage = usage
        begin(keys: 0)
    }

    mutating func begin(keys: Int, now: ContinuousClock.Instant = .now) {
        guard stop == nil else { return }
        // Charge all requested contacts before the first down. A cancellation cannot make a retry free.
        let maximum = SandboxUsage.maximum
        guard (0...(maximum.keys - usage.keys)).contains(keys) else { stop = .input; return }
        usage.keys += keys
        deadline = now + .seconds(limits.seconds)
        instructionEnd = min(maximum.instructions, usage.instructions + limits.instructions)
        paperRemaining = min(maximum.paperBytes - usage.paperBytes, limits.paperBytes)
        checkTime(now)
    }

    mutating func record(instructions count: Int) {
        usage.instructions += count
        if instructionsRemaining == 0 { stop = .instructions }
    }

    mutating func record(paperRemaining count: Int) {
        usage.paperBytes += paperRemaining - count
        paperRemaining = count
        if count == 0 { stop = .paper }
    }

    mutating func checkTime(_ now: ContinuousClock.Instant = .now) {
        guard stop == nil else { return }
        if instructionsRemaining == 0 { stop = .instructions }
        else if paperRemaining == 0 { stop = .paper }
        else if now >= deadline { stop = .elapsed }
    }
}
