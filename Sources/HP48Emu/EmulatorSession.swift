import Emu48LegacyCore
import Foundation

struct EmulatorRuntimeStatus: Sendable {
    let programCounter: UInt32
    let cycles: UInt64
    let executedInstructions: UInt64
    let shutdown: Bool
    let failureCode: Int32?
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
}

private final class Emu48Worker: @unchecked Sendable {
    private static let cyclesPerSecond = 10_747_904.0
    private static let batchSize = 512
    private static let statusInterval = 0.05

    private let queue = DispatchQueue(label: "HP48Emu.Emu48Core")
    private let queueKey = DispatchSpecificKey<UInt8>()
    private let stateLock = NSLock()
    private var runToken: UInt64 = 0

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
        performSynchronously {}
    }

    private func run(
        token: UInt64,
        publish: @escaping @Sendable (EmulatorRuntimeStatus) -> Void
    ) {
        var executedInstructions: UInt64 = 0
        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        let initialCycles = state.cycles
        let hostStart = ProcessInfo.processInfo.systemUptime
        var nextStatusTime = hostStart

        while isActive(token) {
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
            let stopped = coreStatus != HPEmu48LegacyStatusOK || lastResult.shutdown != 0
            if now >= nextStatusTime || stopped {
                publish(EmulatorRuntimeStatus(
                    programCounter: state.programCounter,
                    cycles: state.cycles,
                    executedInstructions: executedInstructions,
                    shutdown: lastResult.shutdown != 0,
                    failureCode: coreStatus == HPEmu48LegacyStatusOK
                        ? nil
                        : Int32(coreStatus.rawValue)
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

            let emulatedSeconds = Double(state.cycles &- initialCycles) / Self.cyclesPerSecond
            let hostSeconds = ProcessInfo.processInfo.systemUptime - hostStart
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
}
