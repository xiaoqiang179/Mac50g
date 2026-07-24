public struct BeeperTransition: Equatable, Sendable {
    public let cycle: UInt64
    public let levelAfter: Bool

    public init(cycle: UInt64, levelAfter: Bool) {
        self.cycle = cycle
        self.levelAfter = levelAfter
    }
}

public struct BeeperWaveformSynthesizer: Sendable {
    private let sampleRate: Double
    private let cyclesPerSecond: Double
    private let amplitude: Float
    private let maximumGapCycles: UInt64

    private var previousCycle: UInt64?
    private var fractionalSampleCount = 0.0

    public init(
        sampleRate: Double,
        cyclesPerSecond: Double,
        amplitude: Float = 0.18,
        maximumGap: Double = 0.5
    ) {
        precondition(sampleRate > 0)
        precondition(cyclesPerSecond > 0)
        precondition(amplitude >= 0 && amplitude <= 1)
        precondition(maximumGap > 0)

        self.sampleRate = sampleRate
        self.cyclesPerSecond = cyclesPerSecond
        self.amplitude = amplitude
        maximumGapCycles = UInt64(cyclesPerSecond * maximumGap)
    }

    /// Return a copy of the synthesizer with a different amplitude,
    /// preserving all other parameters and resetting internal phase state.
    public func withAmplitude(_ newAmplitude: Float) -> Self {
        Self(
            sampleRate: sampleRate,
            cyclesPerSecond: cyclesPerSecond,
            amplitude: newAmplitude
        )
    }

    public mutating func render(_ transitions: [BeeperTransition]) -> [Float] {
        var samples: [Float] = []

        for transition in transitions {
            guard let previousCycle else {
                self.previousCycle = transition.cycle
                continue
            }
            self.previousCycle = transition.cycle

            guard transition.cycle >= previousCycle else {
                fractionalSampleCount = 0
                continue
            }
            let cycleCount = transition.cycle - previousCycle
            guard cycleCount <= maximumGapCycles else {
                fractionalSampleCount = 0
                continue
            }

            let exactSampleCount =
                Double(cycleCount) * sampleRate / cyclesPerSecond
                + fractionalSampleCount
            let sampleCount = Int(exactSampleCount)
            fractionalSampleCount = exactSampleCount - Double(sampleCount)

            if sampleCount != 0 {
                let level = transition.levelAfter ? amplitude : -amplitude
                samples.append(contentsOf: repeatElement(level, count: sampleCount))
            }
        }

        return samples
    }

    public func renderTone(frequency: Double, duration: Double) -> [Float] {
        guard frequency > 0, duration > 0 else { return [] }

        let sampleCount = Int(sampleRate * duration)
        let phaseIncrement = min(frequency, sampleRate / 2) / sampleRate
        var phase = 0.0
        return (0..<sampleCount).map { _ in
            let sample = phase < 0.5 ? amplitude : -amplitude
            phase += phaseIncrement
            if phase >= 1 { phase -= 1 }
            return sample
        }
    }

    public mutating func reset() {
        previousCycle = nil
        fractionalSampleCount = 0
    }
}
