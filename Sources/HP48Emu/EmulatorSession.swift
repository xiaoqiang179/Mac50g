import Emu48LegacyCore
import Foundation
import HP48EmuHost
import OSLog

private let emulatorLogger = Logger(
    subsystem: "com.sunyongqiang.HP48Emu",
    category: "EmulatorCore"
)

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
    private let stateStore: MachineStateStore?
    private var generation: UInt64 = 0
    private var loadedROMData: Data?

    init() {
        do {
            stateStore = try MachineStateStore()
        } catch {
            stateStore = nil
            emulatorLogger.error(
                "state store unavailable error=\(error.localizedDescription, privacy: .public)"
            )
        }
    }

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
        loadedROMData = data

        var restoredState = false
        if let stateStore {
            do {
                if let snapshot = try stateStore.loadPayload(forROM: data) {
                    let restoreStatus = worker.restoreStorageSnapshot(snapshot)
                    if restoreStatus == HPEmu48LegacyStatusOK {
                        restoredState = true
                        emulatorLogger.info(
                            "storage state restored bytes=\(snapshot.count, privacy: .public)"
                        )
                    } else {
                        emulatorLogger.error(
                            "storage state rejected status=\(restoreStatus.rawValue, privacy: .public)"
                        )
                    }
                }
            } catch {
                emulatorLogger.error(
                    "storage state load failed error=\(error.localizedDescription, privacy: .public)"
                )
            }
        }

        let nibbleCount = data.count * 2
        let stateText = restoredState ? "stored memory restored" : "fresh memory"
        return "Loaded \(data.count) packed bytes / \(nibbleCount) ROM nibbles · \(stateText)"
    }

    func start(
        onStatus: @escaping @MainActor @Sendable (EmulatorRuntimeStatus) -> Void
    ) {
        generation &+= 1
        worker.stop()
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
        saveStorageState()
    }

    func setKey(_ key: HP50gKey, pressed: Bool) {
        worker.enqueueKey(key, pressed: pressed)
    }

    private func saveStorageState() {
        guard let stateStore, let loadedROMData else { return }
        guard let snapshot = worker.copyStorageSnapshot() else {
            emulatorLogger.error("storage state export failed")
            return
        }
        do {
            try stateStore.save(payload: snapshot, forROM: loadedROMData)
            emulatorLogger.info(
                "storage state saved bytes=\(snapshot.count, privacy: .public)"
            )
        } catch {
            emulatorLogger.error(
                "storage state save failed error=\(error.localizedDescription, privacy: .public)"
            )
        }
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
        let status = queue.sync {
            data.withUnsafeBytes { rawBuffer in
                hpemu48_legacy_load_packed_rom(
                    rawBuffer.bindMemory(to: UInt8.self).baseAddress,
                    rawBuffer.count
                )
            }
        }
        emulatorLogger.info(
            "ROM load bytes=\(data.count, privacy: .public) status=\(status.rawValue, privacy: .public)"
        )
        return status
    }

    func unloadROM() {
        stop()
        performSynchronously {
            hpemu48_legacy_unload_rom()
        }
    }

    func copyStorageSnapshot() -> Data? {
        performSynchronously {
            let size = hpemu48_legacy_storage_snapshot_size()
            guard size != 0 else { return nil }
            var snapshot = Data(count: size)
            var written = 0
            let status = snapshot.withUnsafeMutableBytes {
                hpemu48_legacy_copy_storage_snapshot(
                    $0.bindMemory(to: UInt8.self).baseAddress,
                    $0.count,
                    &written
                )
            }
            guard status == HPEmu48LegacyStatusOK, written == size else {
                return nil
            }
            return snapshot
        }
    }

    func restoreStorageSnapshot(_ snapshot: Data) -> HPEmu48LegacyStatus {
        performSynchronously {
            snapshot.withUnsafeBytes {
                hpemu48_legacy_restore_storage_snapshot(
                    $0.bindMemory(to: UInt8.self).baseAddress,
                    $0.count
                )
            }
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
        var diagnostics = RuntimeDiagnostics(startTime: pacingHostStart)

        emulatorLogger.info(
            "core start pc=0x\(String(state.programCounter, radix: 16, uppercase: true), privacy: .public) cycles=\(state.cycles, privacy: .public) shutdown=\(sleeping, privacy: .public)"
        )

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
                diagnostics.observe(programCounter: state.programCounter)
                if diagnostics.shouldRecord(at: now) {
                    diagnostics.record(
                        state: state,
                        executedInstructions: executedInstructions,
                        sleeping: state.shutdown != 0,
                        pixels: captureLCDFrame(),
                        at: now
                    )
                }

                if idleStatus != HPEmu48LegacyStatusOK {
                    emulatorLogger.error(
                        "idle failed status=\(idleStatus.rawValue, privacy: .public) pc=0x\(String(state.programCounter, radix: 16, uppercase: true), privacy: .public)"
                    )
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
                    emulatorLogger.info(
                        "core wake pc=0x\(String(state.programCounter, radix: 16, uppercase: true), privacy: .public) interrupt=\(idleResult.interruptTaken != 0, privacy: .public)"
                    )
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
            diagnostics.observe(programCounter: state.programCounter)
            if diagnostics.shouldRecord(at: now) {
                diagnostics.record(
                    state: state,
                    executedInstructions: executedInstructions,
                    sleeping: state.shutdown != 0,
                    pixels: captureLCDFrame(),
                    at: now
                )
            }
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
                emulatorLogger.error(
                    "core stopped status=\(coreStatus.rawValue, privacy: .public) pc=0x\(String(state.programCounter, radix: 16, uppercase: true), privacy: .public)"
                )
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
                emulatorLogger.info(
                    "core shutdown pc=0x\(String(state.programCounter, radix: 16, uppercase: true), privacy: .public) cycles=\(state.cycles, privacy: .public) instructions=\(executedInstructions, privacy: .public)"
                )
                continue
            }

            let emulatedSeconds = Double(state.cycles &- pacingCycles) / Self.cyclesPerSecond
            let hostSeconds = ProcessInfo.processInfo.systemUptime - pacingHostStart
            let pacingDelay = min(max(emulatedSeconds - hostSeconds, 0), 0.01)
            if pacingDelay > 0 {
                Thread.sleep(forTimeInterval: pacingDelay)
            }
        }
    }

    private func isActive(_ token: UInt64) -> Bool {
        stateLock.withLock { runToken == token }
    }

    private func performSynchronously<Result>(_ operation: () -> Result) -> Result {
        if DispatchQueue.getSpecific(key: queueKey) != nil {
            return operation()
        }
        return queue.sync(execute: operation)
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
            emulatorLogger.info(
                "key row=\(binding.row, privacy: .public) mask=0x\(String(binding.mask, radix: 16, uppercase: true), privacy: .public) pressed=\(pressed, privacy: .public)"
            )
            _ = hpemu48_legacy_keyboard_set_key(
                binding.row,
                binding.mask,
                pressed ? 1 : 0
            )
        } else {
            emulatorLogger.info("key ON pressed=\(pressed, privacy: .public)")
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

private struct RuntimeDiagnostics {
    private static let heartbeatInterval = 1.0
    private static let unchangedDisplayWarningInterval = 5.0

    private var nextHeartbeatTime: TimeInterval
    private var lastLCDHash: UInt64?
    private var lcdChangedAt: TimeInterval
    private var nextDisplayWarningTime: TimeInterval
    private var warningInstructionBaseline: UInt64 = 0
    private var sampledProgramCounters: [UInt32: Int] = [:]

    init(startTime: TimeInterval) {
        nextHeartbeatTime = startTime
        lcdChangedAt = startTime
        nextDisplayWarningTime =
            startTime + Self.unchangedDisplayWarningInterval
    }

    mutating func observe(programCounter: UInt32) {
        sampledProgramCounters[programCounter, default: 0] += 1
    }

    func shouldRecord(at now: TimeInterval) -> Bool {
        now >= nextHeartbeatTime
    }

    mutating func record(
        state: HPEmu48LegacyProbeState,
        executedInstructions: UInt64,
        sleeping: Bool,
        pixels: [UInt8]?,
        at now: TimeInterval
    ) {
        let frame = pixels ?? []
        let ink = frame.reduce(into: 0) { count, pixel in
            count += pixel == 0 ? 0 : 1
        }
        let hash = Self.hash(frame)
        let hashText = String(hash, radix: 16, uppercase: true)
        let pcText = String(state.programCounter, radix: 16, uppercase: true)
        let hotspots = sampledProgramCounters
            .sorted { lhs, rhs in
                lhs.value == rhs.value
                    ? lhs.key < rhs.key
                    : lhs.value > rhs.value
            }
            .prefix(3)
            .map { "0x\(String($0.key, radix: 16, uppercase: true)):\($0.value)" }
            .joined(separator: ",")

        emulatorLogger.info(
            "heartbeat pc=0x\(pcText, privacy: .public) cycles=\(state.cycles, privacy: .public) instructions=\(executedInstructions, privacy: .public) shutdown=\(sleeping, privacy: .public) lcdInk=\(ink, privacy: .public) lcdHash=\(hashText, privacy: .public) sampledHotPC=\(hotspots, privacy: .public)"
        )

        if lastLCDHash != hash {
            lastLCDHash = hash
            lcdChangedAt = now
            nextDisplayWarningTime =
                now + Self.unchangedDisplayWarningInterval
            warningInstructionBaseline = executedInstructions
        } else if !sleeping && now >= nextDisplayWarningTime {
            let unchangedSeconds = now - lcdChangedAt
            let advancedInstructions =
                executedInstructions &- warningInstructionBaseline
            emulatorLogger.warning(
                "display unchanged seconds=\(unchangedSeconds, format: .fixed(precision: 1), privacy: .public) coreAdvancedInstructions=\(advancedInstructions, privacy: .public) pc=0x\(pcText, privacy: .public); recovery may still be scanning memory"
            )
            nextDisplayWarningTime =
                now + Self.unchangedDisplayWarningInterval
            warningInstructionBaseline = executedInstructions
        }

        sampledProgramCounters.removeAll(keepingCapacity: true)
        nextHeartbeatTime = now + Self.heartbeatInterval
    }

    private static func hash(_ pixels: [UInt8]) -> UInt64 {
        pixels.reduce(14_695_981_039_346_656_037) { hash, pixel in
            (hash ^ UInt64(pixel)) &* 1_099_511_628_211
        }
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
