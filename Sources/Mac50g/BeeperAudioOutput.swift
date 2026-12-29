import AVFoundation
import Emu48LegacyCore
import Mac50gHost
import OSLog

private let beeperLogger = Logger(
    subsystem: "com.sunyongqiang.Mac50g",
    category: "BeeperAudio"
)

final class BeeperAudioOutput: @unchecked Sendable {
    private static let sampleRate = 48_000.0
    static let maximumToneDuration = 10.0

    private let engine = AVAudioEngine()
    private let sampleBuffer = AudioSampleRingBuffer(capacity: 480_000)
    private var sourceNode: AVAudioSourceNode!
    private let synthLock = NSLock()
    private var synthesizer: BeeperWaveformSynthesizer
    private var nextStartAttempt = 0.0

    /// When `false`, ``consume(_:)`` and ``consume(_:)`` drain audio
    /// data without rendering, effectively muting the output.
    var isEnabled = true

    init(cyclesPerSecond: Double) {
        synthesizer = BeeperWaveformSynthesizer(
            sampleRate: Self.sampleRate,
            cyclesPerSecond: cyclesPerSecond,
            amplitude: 0.25
        )
        let format = AVAudioFormat(
            commonFormat: .pcmFormatFloat32,
            sampleRate: Self.sampleRate,
            channels: 1,
            interleaved: false
        )!
        let sampleBuffer = self.sampleBuffer
        sourceNode = AVAudioSourceNode(format: format) {
            _, _, frameCount, audioBufferList -> OSStatus in
            let buffers = UnsafeMutableAudioBufferListPointer(audioBufferList)
            let requestedFrames = Int(frameCount)

            for index in buffers.indices {
                guard let data = buffers[index].mData else { continue }
                let output = data.assumingMemoryBound(to: Float.self)
                output.update(repeating: 0, count: requestedFrames)
                if index == buffers.startIndex {
                    _ = sampleBuffer.read(into: output, count: requestedFrames)
                }
            }
            return noErr
        }

        engine.attach(sourceNode)
        engine.connect(sourceNode, to: engine.mainMixerNode, format: format)
        engine.prepare()
    }

    func consume(_ edges: ArraySlice<HPEmu48LegacyAudioEdge>) {
        guard isEnabled else { return }
        let transitions = edges.map {
            BeeperTransition(
                cycle: $0.cycles,
                levelAfter: $0.nextLevel != 0
            )
        }
        var synth = synthLock.withLock { synthesizer }
        let samples = synth.render(transitions)
        guard !samples.isEmpty else { return }

        sampleBuffer.write(samples)
        startIfNeeded()
    }

    func consume(_ tones: ArraySlice<HPEmu48LegacyTone>) {
        guard isEnabled, !tones.isEmpty else { return }
        let synth = synthLock.withLock { synthesizer }
        for tone in tones {
            appendTone(tone.frequency, tone.durationMilliseconds, with: synth)
        }
        startIfNeeded()
    }

    func consumeTone(frequency: UInt32, milliseconds: UInt32) {
        guard isEnabled else { return }
        appendTone(frequency, milliseconds, with: synthLock.withLock { synthesizer })
        startIfNeeded()
    }

    private func appendTone(_ frequency: UInt32, _ milliseconds: UInt32, with synth: BeeperWaveformSynthesizer) {
        let duration = min(Double(milliseconds) / 1_000, Self.maximumToneDuration)
        sampleBuffer.write(synth.renderTone(frequency: Double(frequency), duration: duration))
    }

    func stop() {
        engine.stop()
        sampleBuffer.removeAll()
        synthLock.withLock { synthesizer.reset() }
        nextStartAttempt = 0
    }

    /// Update the audio output amplitude (0…1).  Thread-safe.
    func setAmplitude(_ amplitude: Float) {
        let clamped = min(max(amplitude, 0), 1)
        synthLock.withLock {
            synthesizer = synthesizer.withAmplitude(clamped)
        }
    }

    private func startIfNeeded() {
        guard !engine.isRunning else { return }

        let now = ProcessInfo.processInfo.systemUptime
        guard now >= nextStartAttempt else { return }
        do {
            engine.prepare()
            try engine.start()
            nextStartAttempt = 0
            beeperLogger.info("audio output started sampleRate=\(Self.sampleRate, privacy: .public)")
        } catch {
            nextStartAttempt = now + 1
            beeperLogger.error(
                "audio output unavailable error=\(error.localizedDescription, privacy: .public)"
            )
        }
    }
}

private final class AudioSampleRingBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [Float]
    private var readIndex = 0
    private var sampleCount = 0

    init(capacity: Int) {
        precondition(capacity > 0)
        storage = [Float](repeating: 0, count: capacity)
    }

    func write(_ samples: [Float]) {
        lock.withLock {
            for sample in samples {
                if sampleCount == storage.count {
                    readIndex = (readIndex + 1) % storage.count
                    sampleCount -= 1
                }
                let writeIndex = (readIndex + sampleCount) % storage.count
                storage[writeIndex] = sample
                sampleCount += 1
            }
        }
    }

    func read(into output: UnsafeMutablePointer<Float>, count: Int) -> Int {
        lock.withLock {
            let readableCount = min(count, sampleCount)
            for offset in 0..<readableCount {
                output[offset] = storage[(readIndex + offset) % storage.count]
            }
            readIndex = (readIndex + readableCount) % storage.count
            sampleCount -= readableCount
            return readableCount
        }
    }

    func removeAll() {
        lock.withLock {
            readIndex = 0
            sampleCount = 0
        }
    }
}
