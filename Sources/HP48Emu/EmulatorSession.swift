import Emu48LegacyCore
import Foundation

struct EmulatorRuntimeStatus: Sendable {
    let programCounter: UInt32
    let cycles: UInt64
    let executedInstructions: UInt64
    let shutdown: Bool
    let failureCode: Int32?
    let lcdPixels: [UInt8]?
}

@MainActor
final class EmulatorSession {
    enum SessionError: LocalizedError {
        case legacyCoreFailure(HPEmu48LegacyStatus)

        var errorDescription: String? {
            switch self {
            case .legacyCoreFailure(let status):
                return "Emu48 rejected the operation (status \(status.rawValue))."
            }
        }
    }

    private let worker = Emu48Worker()
    private var generation: UInt64 = 0

    deinit {
        worker.stop()
        worker.unloadROM()
    }

    func loadROM(at url: URL) throws -> String {
        stop()
        let data = try Data(contentsOf: url, options: [.mappedIfSafe])
        let status = worker.loadROM(data)
        guard status == HPEmu48LegacyStatusOK else {
            throw SessionError.legacyCoreFailure(status)
        }

        let nibbleCount = data.count * 2
        return "Loaded \(data.count) packed bytes / \(nibbleCount) ROM nibbles · Emu48 core ready"
    }

    func start(
        onStatus: @escaping @MainActor @Sendable (EmulatorRuntimeStatus) -> Void
    ) {
        stop()
        generation &+= 1
        let activeGeneration = generation
        worker.start { [weak self] status in
            Task { @MainActor [weak self] in
                guard let self, generation == activeGeneration else { return }
                onStatus(status)
            }
        }
    }

    func stop() {
        generation &+= 1
        worker.stop()
    }

    func setKey(_ key: HP50gKey, pressed: Bool) {
        worker.enqueueKey(key, pressed: pressed)
    }
}

private final class Emu48Worker: @unchecked Sendable {
    private static let cyclesPerSecond = 6_045_696.0
    private static let batchSize = 512
    private static let statusInterval = 0.05

    private let queue = DispatchQueue(label: "HP48Emu.Emu48Core")
    private let queueKey = DispatchSpecificKey<UInt8>()
    private let stateLock = NSLock()
    private let inputMailbox = KeyboardInputMailbox()
    private var runToken: UInt64 = 0
    private var pressedAt: [HP50gKey: TimeInterval] = [:]
    private var deferredReleases: [HP50gKey: TimeInterval] = [:]

    init() {
        queue.setSpecific(key: queueKey, value: 1)
    }

    func loadROM(_ data: Data) -> HPEmu48LegacyStatus {
        stop()
        return queue.sync {
            data.withUnsafeBytes { rawBuffer in
                hpemu48_legacy_load_packed_rom(
                    rawBuffer.bindMemory(to: UInt8.self).baseAddress,
                    rawBuffer.count
                )
            }
        }
    }

    func unloadROM() {
        stop()
        performSynchronously {
            hpemu48_legacy_unload_rom()
        }
    }

    func start(
        publish: @escaping @Sendable (EmulatorRuntimeStatus) -> Void
    ) {
        stop()
        let token = stateLock.withLock {
            runToken &+= 1
            return runToken
        }
        queue.async { [weak self] in
            self?.run(token: token, publish: publish)
        }
    }

    func stop() {
        stateLock.withLock { runToken &+= 1 }
        performSynchronously {
            releaseAllAppliedKeys()
            inputMailbox.removeAll()
        }
    }

    func enqueueKey(_ key: HP50gKey, pressed: Bool) {
        inputMailbox.append(.init(key: key, pressed: pressed))
    }

    private func run(
        token: UInt64,
        publish: @escaping @Sendable (EmulatorRuntimeStatus) -> Void
    ) {
        var executedInstructions: UInt64 = 0
        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        var pacingCycles = state.cycles
        var pacingHostStart = ProcessInfo.processInfo.systemUptime
        var nextStatusTime = pacingHostStart
        var sleeping = state.shutdown != 0
        var idleHostTime = pacingHostStart
        var idleCycleFraction = 0.0

        while isActive(token) {
            drainKeyboardInput(at: ProcessInfo.processInfo.systemUptime)
            if sleeping {
                let now = ProcessInfo.processInfo.systemUptime
                let elapsed = max(now - idleHostTime, 0)
                idleHostTime = now
                let exactCycles = elapsed * Self.cyclesPerSecond + idleCycleFraction
                let deviceCycles = UInt64(exactCycles)
                idleCycleFraction = exactCycles - Double(deviceCycles)

                var idleResult = HPEmu48LegacyIdleResult()
                var idleStatus = HPEmu48LegacyStatusOK
                if deviceCycles != 0 {
                    idleStatus = hpemu48_legacy_idle(deviceCycles, &idleResult)
                }
                hpemu48_legacy_probe_copy_state(&state)

                if idleStatus != HPEmu48LegacyStatusOK {
                    publish(EmulatorRuntimeStatus(
                        programCounter: state.programCounter,
                        cycles: state.cycles,
                        executedInstructions: executedInstructions,
                        shutdown: state.shutdown != 0,
                        failureCode: Int32(idleStatus.rawValue),
                        lcdPixels: captureLCDFrame()
                    ))
                    stateLock.withLock {
                        if runToken == token { runToken &+= 1 }
                    }
                    break
                }

                if idleResult.woke != 0 {
                    sleeping = false
                    pacingCycles = state.cycles
                    pacingHostStart = now
                    publish(EmulatorRuntimeStatus(
                        programCounter: state.programCounter,
                        cycles: state.cycles,
                        executedInstructions: executedInstructions,
                        shutdown: false,
                        failureCode: nil,
                        lcdPixels: captureLCDFrame()
                    ))
                    nextStatusTime = now + Self.statusInterval
                } else if now >= nextStatusTime {
                    publish(EmulatorRuntimeStatus(
                        programCounter: state.programCounter,
                        cycles: state.cycles,
                        executedInstructions: executedInstructions,
                        shutdown: true,
                        failureCode: nil,
                        lcdPixels: captureLCDFrame()
                    ))
                    nextStatusTime = now + Self.statusInterval
                }
                Thread.sleep(forTimeInterval: 0.001)
                continue
            }

            var lastResult = HPEmu48LegacyStepResult()
            var coreStatus = HPEmu48LegacyStatusOK
            for _ in 0..<Self.batchSize {
                guard isActive(token) else { break }
                coreStatus = hpemu48_legacy_step(&lastResult)
                if coreStatus == HPEmu48LegacyStatusOK {
                    executedInstructions &+= 1
                }
                if coreStatus != HPEmu48LegacyStatusOK || lastResult.shutdown != 0 {
                    break
                }
            }

            hpemu48_legacy_probe_copy_state(&state)
            let now = ProcessInfo.processInfo.systemUptime
            let stopped = coreStatus != HPEmu48LegacyStatusOK
            let enteredShutdown = coreStatus == HPEmu48LegacyStatusOK && state.shutdown != 0
            if now >= nextStatusTime || stopped || enteredShutdown {
                publish(EmulatorRuntimeStatus(
                    programCounter: state.programCounter,
                    cycles: state.cycles,
                    executedInstructions: executedInstructions,
                    shutdown: state.shutdown != 0,
                    failureCode: coreStatus == HPEmu48LegacyStatusOK
                        ? nil
                        : Int32(coreStatus.rawValue),
                    lcdPixels: captureLCDFrame()
                ))
                nextStatusTime = now + Self.statusInterval
            }

            if stopped {
                stateLock.withLock {
                    if runToken == token {
                        runToken &+= 1
                    }
                }
                break
            }

            if enteredShutdown {
                sleeping = true
                idleHostTime = now
                idleCycleFraction = 0
                continue
            }

            let emulatedSeconds = Double(state.cycles &- pacingCycles) / Self.cyclesPerSecond
            let hostSeconds = ProcessInfo.processInfo.systemUptime - pacingHostStart
            let pacingDelay = min(max(emulatedSeconds - hostSeconds, 0), 0.01)
            Thread.sleep(forTimeInterval: max(pacingDelay, 0.001))
        }
    }

    private func isActive(_ token: UInt64) -> Bool {
        stateLock.withLock { runToken == token }
    }

    private func performSynchronously(_ operation: () -> Void) {
        if DispatchQueue.getSpecific(key: queueKey) != nil {
            operation()
        } else {
            queue.sync(execute: operation)
        }
    }

    private func drainKeyboardInput(at now: TimeInterval) {
        for event in inputMailbox.takeAll() {
            if event.pressed {
                if pressedAt[event.key] != nil {
                    deferredReleases[event.key] = nil
                    continue
                }
                applyKey(event.key, pressed: true)
                pressedAt[event.key] = now
                deferredReleases[event.key] = nil
            } else if let pressedTime = pressedAt[event.key] {
                let releaseTime = pressedTime + 0.05
                if now >= releaseTime {
                    applyKey(event.key, pressed: false)
                    pressedAt[event.key] = nil
                    deferredReleases[event.key] = nil
                } else {
                    deferredReleases[event.key] = releaseTime
                }
            }
        }

        let dueKeys = deferredReleases.compactMap { key, releaseTime in
            now >= releaseTime ? key : nil
        }
        for key in dueKeys {
            applyKey(key, pressed: false)
            pressedAt[key] = nil
            deferredReleases[key] = nil
        }
    }

    private func applyKey(_ key: HP50gKey, pressed: Bool) {
        if let binding = key.matrixBinding {
            _ = hpemu48_legacy_keyboard_set_key(
                binding.row,
                binding.mask,
                pressed ? 1 : 0
            )
        } else {
            hpemu48_legacy_keyboard_set_on_key(pressed ? 1 : 0)
        }
    }

    private func releaseAllAppliedKeys() {
        for key in Array(pressedAt.keys) {
            applyKey(key, pressed: false)
        }
        pressedAt.removeAll()
        deferredReleases.removeAll()
    }

    private func captureLCDFrame() -> [UInt8]? {
        var pixels = [UInt8](
            repeating: 0,
            count: Int(HPEmu48LegacyLCDPixelCount)
        )
        var display = HPEmu48LegacyDisplayState()
        let status = pixels.withUnsafeMutableBufferPointer {
            hpemu48_legacy_copy_lcd_frame(
                $0.baseAddress,
                $0.count,
                &display
            )
        }
        return status == HPEmu48LegacyStatusOK ? pixels : nil
    }
}

private struct KeyboardInputEvent: Sendable {
    let key: HP50gKey
    let pressed: Bool
}

private final class KeyboardInputMailbox: @unchecked Sendable {
    private let lock = NSLock()
    private var events: [KeyboardInputEvent] = []

    func append(_ event: KeyboardInputEvent) {
        lock.withLock { events.append(event) }
    }

    func takeAll() -> [KeyboardInputEvent] {
        lock.withLock {
            let pending = events
            events.removeAll(keepingCapacity: true)
            return pending
        }
    }

    func removeAll() {
        lock.withLock { events.removeAll(keepingCapacity: true) }
    }
}
