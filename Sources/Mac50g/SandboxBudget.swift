import Foundation

enum SandboxStop: String, Codable, Sendable {
    case interrupted, input, instructions, elapsed, paper
}

/// The worker enforces the initial slice even without polling. Explicitly lowered limits remain hard caps.
struct SandboxLimits: Codable, Sendable, Equatable {
    var instructions = 4_000_000
    var paperBytes = 8_192
    var seconds = 8

    // Allow a pair of stable samples after the last CPU slice. A batch also has its own absolute deadline.
    static let bootSlices = 2
    static let computationSlices = 3
    static let bootRead: Duration = .seconds(bootSlices * Self().seconds + 2)
    static let computationRead: Duration = .seconds(computationSlices * Self().seconds + 2)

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
    private var remainingSlices = 0
    private var lastObserved = 0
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
        lastObserved = usage.instructions
        remainingSlices = (keys == 0 ? SandboxLimits.bootSlices : SandboxLimits.computationSlices) - 1
        paperRemaining = min(maximum.paperBytes - usage.paperBytes, limits.paperBytes)
        checkTime(now)
    }

    /// Polling may extend a busy, released worker without replaying input. Executed instructions
    /// prove liveness only. A finite ceiling still stops a loop with no useful result.
    mutating func observeRunning(now: ContinuousClock.Instant = .now) {
        checkTime(now)
        guard stop == nil, usage.instructions > lastObserved, limits == SandboxLimits() else { return }
        lastObserved = usage.instructions
        let maximum = SandboxUsage.maximum.instructions
        guard remainingSlices > 0, instructionEnd < maximum,
              instructionsRemaining <= limits.instructions / 2 || deadline - now <= .seconds(2) else { return }
        remainingSlices -= 1
        instructionEnd = min(maximum, instructionEnd + limits.instructions)
        deadline += .seconds(limits.seconds)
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
