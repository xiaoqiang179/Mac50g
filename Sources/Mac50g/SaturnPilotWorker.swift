#if MAC50G_SATURNCORE
import Foundation
import Mac50gHost

/// After initialization the serial queue owns the machine, pacing, audio and input pipeline.
final class SaturnPilotWorker: @unchecked Sendable {
    private static let cyclesPerSecond = 6_045_696.0
    private let queue = DispatchQueue(label: "Mac50g.SaturnCore", qos: .userInitiated)
    private let mailbox = KeyboardInputMailbox()
    private let machine: SaturnMachine
    private var input = KeyboardInputPipeline()
    private var audio: BeeperAudioOutput?
    private var timer: DispatchSourceTimer?
    private var speed = 1.0
    private var lastTick = 0.0
    private var nextFrame = 0.0
    private var deadline: UInt64 = 0

    init(rom: Data) throws {
        machine = try SaturnMachine(rom: rom)
        machine.onTone = { [weak self] frequency, duration in
            self?.audio?.consumeTone(frequency: frequency, milliseconds: duration)
        }
    }

    func configure(speed: Double, volume: Float, audioEnabled: Bool) {
        queue.sync {
            self.speed = speed.isFinite ? max(0.1, speed) : 1
            if audioEnabled {
                if audio == nil { audio = BeeperAudioOutput(cyclesPerSecond: Self.cyclesPerSecond) }
                audio?.setAmplitude(volume)
            } else {
                audio?.stop()
                audio = nil
            }
        }
    }

    func start(_ publish: @escaping @MainActor @Sendable (Result<SaturnMachine.Frame, Error>) -> Void) {
        queue.sync {
            guard timer == nil else { return }
            lastTick = ProcessInfo.processInfo.systemUptime
            let source = DispatchSource.makeTimerSource(queue: queue)
            timer = source
            source.schedule(deadline: .now(), repeating: .milliseconds(4))
            source.setEventHandler { [weak self] in
                guard let self, self.timer != nil else { return }
                do {
                    guard let frame = try self.tick() else { return }
                    DispatchQueue.main.async { publish(.success(frame)) }
                } catch {
                    self.halt()
                    DispatchQueue.main.async { publish(.failure(error)) }
                }
            }
            source.activate()
        }
    }

    private func tick() throws -> SaturnMachine.Frame? {
        let now = ProcessInfo.processInfo.systemUptime
        // Device time already includes speed, instruction overshoot and time spent asleep.
        let contacts = input.process(mailbox.takeAll(), at: Double(machine.deviceCycles) / Self.cyclesPerSecond) {
            guard self.machine.sleeping, let frame = try? self.machine.frame(), frame.powered else { return nil }
            return frame.annunciators & 7
        }
        for change in contacts.changes { try machine.set(change.key, pressed: change.pressed) }

        // Allow a 4 ms tick at 20×, but bound catch-up after stalls so the queue can drain cancellations.
        let elapsed = max(0, now - lastTick)
        lastTick = now
        let cycles = UInt64(min(500_000, elapsed * speed * Self.cyclesPerSecond))
        deadline = min(deadline + cycles, machine.deviceCycles + 500_000)
        for _ in 0..<16 {
            if machine.deviceCycles >= deadline { break }
            try machine.advance(to: deadline)
        }
        guard now >= nextFrame else { return nil }
        nextFrame = now + 1.0 / 60.0
        return try machine.frame()
    }

    func read(at address: UInt32, count: Int) throws -> [UInt8] {
        try queue.sync { try machine.read(at: address, count: count) }
    }

    func stop() { queue.sync { halt() } }

    private func halt() {
        timer?.cancel()
        timer = nil
        audio?.stop()
        // Drop pending presses before releasing the matrix so a queued ON cannot wake a retiring session.
        mailbox.removeAll()
        let releases = input.process([.cancel], at: Double(machine.deviceCycles) / Self.cyclesPerSecond)
        for change in releases.changes { try? machine.set(change.key, pressed: false) }
    }
}

extension SaturnPilotWorker: CalculatorKeyboardSession {
    var hasLoadedROM: Bool { queue.sync { timer != nil } }

    func setKey(_ key: HP50gKey, pressed: Bool, source: String?) {
        mailbox.append(.change(source: source ?? "native/\(key.rawValue)",
                               targets: KeyboardMatrixKey.targets(for: key), pressed: pressed))
    }

    func setMatrixKey(output: Int, input: Int, pressed: Bool, source: String?) {
        mailbox.append(.change(source: source ?? "matrix/\(output)/\(input)",
                               targets: KeyboardMatrixKey.targets(output: output, input: input), pressed: pressed))
    }

    func enqueueUserStroke(_ stroke: HP50gStroke) { mailbox.append(.userStroke(stroke)) }
    func cancelUserKeyboardInput() { mailbox.append(.cancelUser) }
    func cancelKeyboardInput() { mailbox.append(.cancel) }
}
#endif
