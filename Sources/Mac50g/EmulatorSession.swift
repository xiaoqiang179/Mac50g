import AppKit
import Emu48LegacyCore
import Foundation
import Mac50gHost
import OSLog

private let emulatorLogger = Logger(
    subsystem: "com.sunyongqiang.Mac50g",
    category: "EmulatorCore"
)

struct SaturnRegisterSnapshot: Sendable, Equatable {
    let registerA: [UInt8]
    let registerB: [UInt8]
    let registerC: [UInt8]
    let registerD: [UInt8]
    let registerR0: [UInt8]
    let registerR1: [UInt8]
    let registerR2: [UInt8]
    let registerR3: [UInt8]
    let registerR4: [UInt8]
    let dataPointer0: UInt32
    let dataPointer1: UInt32
    let programCounter: UInt32
    let nibblePointer: UInt8
    let statusRegister: [UInt8]
    let hardwareStatus: UInt8
    let outputRegister: UInt16
    let inputRegister: UInt16
    let carry: Bool
    let decimalMode: Bool
    let returnStackPointer: UInt32
    let returnStack: [UInt32]

    init(state: HPEmu48LegacyProbeState) {
        registerA = Self.bytes(state.registerA, count: 16)
        registerB = Self.bytes(state.registerB, count: 16)
        registerC = Self.bytes(state.registerC, count: 16)
        registerD = Self.bytes(state.registerD, count: 16)
        registerR0 = Self.bytes(state.registerR0, count: 16)
        registerR1 = Self.bytes(state.registerR1, count: 16)
        registerR2 = Self.bytes(state.registerR2, count: 16)
        registerR3 = Self.bytes(state.registerR3, count: 16)
        registerR4 = Self.bytes(state.registerR4, count: 16)
        dataPointer0 = state.dataPointer0
        dataPointer1 = state.dataPointer1
        programCounter = state.programCounter
        nibblePointer = state.nibblePointer
        statusRegister = Self.bytes(state.statusRegister, count: 4)
        hardwareStatus = state.hardwareStatus
        outputRegister = state.outputRegister
        inputRegister = state.inputRegister
        carry = state.carry != 0
        decimalMode = state.decimalMode != 0
        returnStackPointer = state.returnStackPointer
        returnStack = Self.words(state.returnStack, count: 8)
    }

    private static func bytes<T>(_ value: T, count: Int) -> [UInt8] {
        withUnsafeBytes(of: value) { Array($0.prefix(count)) }
    }

    private static func words<T>(_ value: T, count: Int) -> [UInt32] {
        withUnsafeBytes(of: value) {
            Array($0.bindMemory(to: UInt32.self).prefix(count))
        }
    }
}

struct EmulatorRuntimeStatus: Sendable {
    let programCounter: UInt32
    let cycles: UInt64
    let executedInstructions: UInt64
    let shutdown: Bool
    let failureCode: Int32?
    let lcdPixels: [UInt8]?
    let lcdContrast: UInt8
    let lcdDisplayOn: Bool
    let annunciators: UInt8
    let registers: SaturnRegisterSnapshot
    let beeperActive: Bool
}

@MainActor
final class EmulatorSession {
    struct ROMLoadResult {
        enum Memory { case fresh, restored, reset }
        let packedBytes: Int
        let memory: Memory
    }

    struct ROMSizeError: LocalizedError {
        let expectedBytes: Int

        var errorDescription: String? {
            "The selected calculator requires a packed ROM of \(expectedBytes) bytes."
        }
    }

    enum ReplacementError: LocalizedError {
        case snapshotUnavailable
        case invalidSavedState
        case rollbackFailed

        var errorDescription: String? {
            switch self {
            case .snapshotUnavailable: "Could not save the current calculator state."
            case .invalidSavedState: "The saved calculator state is invalid or incompatible."
            case .rollbackFailed: "Could not restore the previous calculator state."
            }
        }
    }

    enum SessionError: LocalizedError {
        case legacyCoreFailure(HPEmu48LegacyStatus)
        case invalidROMNibble
        case noROMLoaded
        case printerDataUnavailable

        var errorDescription: String? {
            switch self {
            case .legacyCoreFailure(let status):
                return "Emu48 rejected the operation (status \(status.rawValue))."
            case .invalidROMNibble:
                return "The unpacked ROM contains an invalid nibble."
            case .noROMLoaded:
                return "Load a compatible ROM before resetting calculator memory."
            case .printerDataUnavailable:
                return "The HP 82240B printer data could not be exported."
            }
        }
    }

    let model: HPEmu48LegacyModel
    let documentMode: Bool
    private let persistenceEnabled: Bool
    private let audioEnabled: Bool
    private let headless: Bool
    private let applicationSupport: URL?
    private let worker: Emu48Worker
    private let stateStore: MachineStateStore?
    private let printerStateStore: PrinterStateStore?
    private var generation: UInt64 = 0
    private var loadedROMData: Data?
    private var latestPrinterSnapshot: HP82240PrinterSnapshot?
    private var printerStatusHandler:
        (@MainActor (HP82240PrinterSnapshot) -> Void)?
    private var autosaveTimer: Timer?

    var hasLoadedROM: Bool {
        loadedROMData != nil
    }

    // Use original packed bytes, never the document, live RAM or modified flash.
    var sandboxROM: Data? {
        guard let data = loadedROMData, CalculatorSessionIdentity.isHP50g215(model: model, packedROM: data) else {
            return nil
        }
        return data
    }

    static func headless(rom: Data, snapshot: Data? = nil) throws -> EmulatorSession {
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                      applicationSupport: nil, headless: true)
        return try session.replacingDocument(rom, model: HPEmu48LegacyModel50g, snapshot: snapshot).session
    }

    func captureSandboxMachine(sessionID: UUID) throws -> SandboxMachineImage {
        guard let rom = loadedROMData else { throw SandboxError.wrongSession }
        return try worker.captureSandboxMachine(sessionID: sessionID, rom: rom).get().image
    }

    func saveSandboxState(sessionID: UUID) throws -> SandboxSavedState {
        guard headless, let rom = loadedROMData else { throw SandboxError.wrongSession }
        return try worker.saveSandboxState(sessionID: sessionID, rom: rom).get()
    }

    func restoringSandboxState(_ state: SandboxSavedState) throws -> EmulatorSession {
        guard headless, let rom = loadedROMData else { throw SandboxError.wrongSession }
        let bytes = try MachineStateStore.decodeEnvelope(state.machine.envelope, expectedROM: rom)
        // Replacement retires the old input queue and creates a fresh ROM session. Restore printer transport last.
        let restored = try replacingDocument(rom, model: model, snapshot: bytes).session
        guard try restored.captureDocumentSnapshot() == bytes,
              case let .captured(oldRoll, expected) = state.readback.paper,
              restored.worker.restoreSandboxPrinter(state.printer, expected: expected) else {
            throw SandboxError.invalidSnapshot
        }
        let sample = restored.copyCalculatorReadback()
        guard state.machine.matches(sample), case let .captured(roll, data) = sample.paper,
              oldRoll != roll, data == expected else {
            throw SandboxError.invalidSnapshot
        }
        return restored
    }

    /// Earlier versions emulated only the 50g, so a legacy save identifies the original configuration for a shared image.
    var existing50gStates: MachineStateStore? {
        guard persistenceEnabled else { return nil }
        if model == HPEmu48LegacyModel50g, let stateStore { return stateStore }
        return try? Self.stateStores(for: HPEmu48LegacyModel50g, applicationSupport: applicationSupport).machine
    }

    /// Read only for explicit migration. Keep document recovery points separate from state saved by ROM.
    func legacySnapshot(for rom: Data, model: HPEmu48LegacyModel) throws -> Data? {
        guard persistenceEnabled else { return nil }
        let stores = try Self.stateStores(for: model, applicationSupport: applicationSupport)
        do {
            return try stores.machine.loadPayload(forROM: rom)
        } catch is MachineStateStore.StoreError {
            throw ReplacementError.invalidSavedState
        }
    }

    func captureDocumentSnapshot() throws -> Data {
        guard hasLoadedROM else { throw SessionError.noROMLoaded }
        guard let snapshot = worker.copyMachineSnapshot() else {
            throw ReplacementError.snapshotUnavailable
        }
        return snapshot
    }

    func isCurrentROM(_ data: Data, model: HPEmu48LegacyModel) -> Bool {
        self.model == model && loadedROMData == data
    }

    /// Set the emulation speed multiplier.
    /// - Parameter multiplier: 1.0 = real calculator speed; 2.0 = double speed, etc.
    ///   Values below 0.1 are clamped.
    func setSpeedMultiplier(_ multiplier: Double) {
        worker.setSpeedMultiplier(max(multiplier, 0.1))
    }

    /// Set the beeper audio volume (0…1).
    func setAudioVolume(_ volume: Float) {
        worker.setAudioVolume(volume)
    }

    /// Enable or disable beeper audio output at runtime.
    func setAudioEnabled(_ enabled: Bool) {
        worker.setAudioEnabled(enabled)
    }

    func setPrinterStatusHandler(
        _ handler: (@MainActor (HP82240PrinterSnapshot) -> Void)?
    ) {
        printerStatusHandler = handler
        if let latestPrinterSnapshot {
            handler?(latestPrinterSnapshot)
        }
    }

    func setPrinterPower(_ poweredOn: Bool) {
        worker.enqueuePrinterPower(poweredOn)
    }

    func advancePrinterPaper() {
        worker.enqueuePrinterAdvance()
    }

    func clearPrinterPaper() {
        worker.enqueuePrinterClear()
    }

    func replacePrinterRawData(_ data: Data) {
        worker.enqueuePrinterRawDataReplacement(data)
    }

    func loadPrinterRawData(at url: URL) throws {
        let data = try Data(contentsOf: url, options: [.mappedIfSafe])
        worker.enqueuePrinterRawDataReplacement(data)
    }

    func savePrinterRawData(to url: URL) async throws {
        let data = try await copyPrinterRawData()
        try data.write(to: url, options: .atomic)
    }

    func copyPrinterRawData() async throws -> Data {
        guard let data = await worker.copyPrinterRawData() else {
            throw SessionError.printerDataUnavailable
        }
        return data
    }

    init(
        persistenceEnabled: Bool = true,
        audioEnabled: Bool = true,
        model: HPEmu48LegacyModel = HPEmu48LegacyModel50g,
        applicationSupport: URL? = FileManager.default.urls(
            for: .applicationSupportDirectory, in: .userDomainMask
        ).first,
        documentMode: Bool = false,
        headless: Bool = false
    ) {
        self.model = model
        self.documentMode = documentMode
        self.persistenceEnabled = persistenceEnabled
        self.audioEnabled = audioEnabled
        self.headless = headless
        self.applicationSupport = applicationSupport
        worker = Emu48Worker(model: model, audioEnabled: audioEnabled, logPrinterPayloads: !headless)
        var configuredStateStore: MachineStateStore?
        var configuredPrinterStateStore: PrinterStateStore?
        if persistenceEnabled {
            do {
                (configuredStateStore, configuredPrinterStateStore) = try Self.stateStores(
                    for: model, applicationSupport: applicationSupport
                )
            } catch {
                emulatorLogger.error(
                    "state store unavailable error=\(error.localizedDescription, privacy: .public)"
                )
            }
        }
        // The window coordinates document saves and restores. Skip legacy machine state and persist the printer separately.
        stateStore = documentMode ? nil : configuredStateStore
        printerStateStore = configuredPrinterStateStore
        worker.setPrinterPublisher { [weak self] snapshot in
            Task { @MainActor [weak self] in
                guard let self, !worker.isRetired else { return }
                latestPrinterSnapshot = snapshot
                printerStatusHandler?(snapshot)
            }
        }
        if let printerStateStore {
            do {
                if let rawData = try printerStateStore.loadRawData() {
                    worker.enqueuePrinterRawDataReplacement(rawData)
                    emulatorLogger.info(
                        "printer state restored bytes=\(rawData.count, privacy: .public)"
                    )
                }
            } catch {
                emulatorLogger.error(
                    "printer state load failed error=\(error.localizedDescription, privacy: .public)"
                )
            }
        }

        guard !headless else { return }
        let wakeWorker = worker
        _ = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didWakeNotification,
            object: nil,
            queue: .main
        ) { [weak wakeWorker] _ in
            wakeWorker?.handleHostWake()
        }
    }

    deinit {
        if loadedROMData != nil {
            worker.unloadROM()
        }
    }

    /// The 50g keeps its existing directory. Other models must supply their own state and paper roll directories.
    static func stateStores(
        for model: HPEmu48LegacyModel,
        applicationSupport: URL?
    ) throws -> (machine: MachineStateStore, printer: PrinterStateStore) {
        guard let applicationSupport else { throw CocoaError(.fileNoSuchFile) }
        var root = applicationSupport.appendingPathComponent("Mac50g", isDirectory: true)
        switch model {
        case HPEmu48LegacyModel50g:
            break
        case HPEmu48LegacyModel48GX:
            root.appendPathComponent("48GX", isDirectory: true)
        default:
            throw SessionError.legacyCoreFailure(HPEmu48LegacyStatusInvalidArgument)
        }
        return (
            try MachineStateStore(directoryURL: root.appendingPathComponent("States", isDirectory: true)),
            try PrinterStateStore(directoryURL: root.appendingPathComponent("Printer", isDirectory: true))
        )
    }

    func loadROM(at url: URL, patches: [URL] = []) throws -> ROMLoadResult {
        let data = try Self.prepareROM(at: url, patches: patches, model: model)
        return try replacePreparedROM(data, model: model, reuseSession: true).result
    }

    static func prepareROM(
        at url: URL, patches: [URL] = [], model: HPEmu48LegacyModel
    ) throws -> Data {
        try prepareROM(Data(contentsOf: url), patches: patches, model: model)
    }

    static func prepareROM(
        _ fileData: Data, patches: [URL] = [], model: HPEmu48LegacyModel
    ) throws -> Data {
        guard let info = hpemu48_legacy_model_info(model)?.pointee, info.canLoad != 0 else {
            throw SessionError.legacyCoreFailure(HPEmu48LegacyStatusInvalidArgument)
        }
        let expected = Int(info.packedROMBytes)
        // Known model sizes disambiguate packed files that happen to contain only low-nibble values.
        if fileData.count == expected && patches.isEmpty { return fileData }
        var nibbles: [UInt8]
        if fileData.count == expected * 2 {
            guard fileData.allSatisfy({ $0 <= 0x0F }) else { throw SessionError.invalidROMNibble }
            nibbles = Array(fileData)
        } else if fileData.count == expected {
            nibbles = [UInt8](repeating: 0, count: fileData.count * 2)
            for (index, byte) in fileData.enumerated() {
                nibbles[index * 2] = byte & 0x0F
                nibbles[index * 2 + 1] = byte >> 4
            }
        } else {
            throw ROMSizeError(expectedBytes: expected)
        }
        for patchURL in patches {
            try applyLegacyPatch(at: patchURL, to: &nibbles)
        }
        var packed = Data(count: nibbles.count / 2)
        packed.withUnsafeMutableBytes { rawBuffer in
            let destination = rawBuffer.bindMemory(to: UInt8.self)
            for index in stride(from: 0, to: nibbles.count, by: 2) {
                destination[index / 2] = nibbles[index] | (nibbles[index + 1] << 4)
            }
        }
        return packed
    }

    /// Follow Emu48 OpenDocument by backing up the old machine and handing off to the window only after success.
    func replacingROM(
        _ data: Data, model: HPEmu48LegacyModel
    ) throws -> (session: EmulatorSession, result: ROMLoadResult) {
        try replacePreparedROM(data, model: model, reuseSession: model == self.model && !hasLoadedROM)
    }

    func replacingDocument(
        _ data: Data, model: HPEmu48LegacyModel, snapshot: Data?
    ) throws -> (session: EmulatorSession, result: ROMLoadResult) {
        try replacePreparedROM(data, model: model, reuseSession: model == self.model && !hasLoadedROM,
                               source: .document(snapshot))
    }

    private enum LoadSource {
        case rom
        case document(Data?)
    }

    private func replacePreparedROM(
        _ data: Data, model: HPEmu48LegacyModel, reuseSession: Bool, source: LoadSource = .rom
    ) throws -> (session: EmulatorSession, result: ROMLoadResult) {
        guard !worker.isRetired, let info = hpemu48_legacy_model_info(model)?.pointee,
              info.canLoad != 0 else {
            throw SessionError.legacyCoreFailure(HPEmu48LegacyStatusInvalidArgument)
        }
        guard data.count == Int(info.packedROMBytes) else {
            throw ROMSizeError(expectedBytes: Int(info.packedROMBytes))
        }
        // Read files and validate the envelope before stopping. A corrupt save must never be overwritten as a new machine.
        let targetSnapshot: Data?
        switch source {
        case .rom:
            if isCurrentROM(data, model: model) {
                cancelKeyboardInput()
                return (self, ROMLoadResult(packedBytes: data.count, memory: .restored))
            }
            targetSnapshot = documentMode ? nil : try legacySnapshot(for: data, model: model)
        case .document(let snapshot):
            // The same ROM can back multiple documents. Nil explicitly requests a fresh machine with empty memory.
            targetSnapshot = snapshot
        }

        pause()
        let oldROM = loadedROMData
        let backup: Data?
        do {
            backup = try oldROM.map { rom in
                guard let snapshot = worker.copyMachineSnapshot() else {
                    throw ReplacementError.snapshotUnavailable
                }
                try stateStore?.save(payload: snapshot, forROM: rom)
                return snapshot
            }
            if !reuseSession || oldROM != nil { try persistPrinterState() }
        } catch {
            if oldROM != nil { scheduleAutosave() }
            throw error
        }

        // The core and serial queues are global. Wait for the old worker to release them before adding a printer.
        if oldROM != nil { worker.unloadROM() }
        loadedROMData = nil
        if !reuseSession { worker.setRetired(true) }
        let target = reuseSession ? self : EmulatorSession(
            persistenceEnabled: persistenceEnabled, audioEnabled: audioEnabled,
            model: model, applicationSupport: applicationSupport, documentMode: documentMode, headless: headless
        )
        do {
            let result = try target.activateROM(data, snapshot: targetSnapshot)
            if case .document(.some) = source { target.worker.releaseRestoredKeys() }
            if !reuseSession { printerStatusHandler = nil }
            return (target, result)
        } catch {
            if !reuseSession {
                target.worker.setRetired(true)
                worker.setRetired(false)
            }
            if let oldROM, let backup {
                do {
                    _ = try activateROM(oldROM, snapshot: backup)
                } catch {
                    throw ReplacementError.rollbackFailed
                }
            }
            throw error
        }
    }

    private func activateROM(_ data: Data, snapshot: Data?) throws -> ROMLoadResult {
        let status = worker.loadROM(data)
        guard status == HPEmu48LegacyStatusOK else {
            throw SessionError.legacyCoreFailure(status)
        }
        if let snapshot, worker.restoreMachineSnapshot(snapshot) != HPEmu48LegacyStatusOK {
            worker.unloadROM()
            throw ReplacementError.invalidSavedState
        }
        loadedROMData = data
        seedRealTimeClock(for: snapshot == nil ? .freshMemory : .restoredMachineState)
        scheduleAutosave()
        return ROMLoadResult(packedBytes: data.count, memory: snapshot == nil ? .fresh : .restored)
    }

    private func seedRealTimeClock(for context: RTCSeedContext) {
        guard context.shouldWritePort0 else {
            emulatorLogger.info(
                "rtc seed skipped to preserve restored machine state"
            )
            return
        }
        worker.seedRealTimeClock()
    }

    private func scheduleAutosave() {
        autosaveTimer?.invalidate()
        autosaveTimer = nil
        guard stateStore != nil else { return }
        let interval = AppSettings.shared.autosaveInterval
        guard interval > 0 else { return }
        autosaveTimer = Timer.scheduledTimer(
            withTimeInterval: interval,
            repeats: true
        ) { [weak self] _ in
            guard let self else { return }
            Task { await self.saveMachineStateAsync() }
        }
        emulatorLogger.info(
            "autosave scheduled interval=\(interval, privacy: .public)s"
        )
    }

    func start(
        onStatus: @escaping @MainActor @Sendable (EmulatorRuntimeStatus) -> Void
    ) {
        guard hasLoadedROM else { return }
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

    private func pause() {
        generation &+= 1
        autosaveTimer?.invalidate()
        autosaveTimer = nil
        worker.stop()
    }

    func stop() {
        guard !worker.isRetired else { return }
        pause()
        savePrinterState()
        saveMachineState()
    }

    func resetMachineMemory() throws -> ROMLoadResult {
        guard let loadedROMData else {
            throw SessionError.noROMLoaded
        }

        generation &+= 1
        worker.stop()
        savePrinterState()
        try stateStore?.removePayload(forROM: loadedROMData)

        let status = worker.loadROM(loadedROMData)
        guard status == HPEmu48LegacyStatusOK else {
            throw SessionError.legacyCoreFailure(status)
        }

        seedRealTimeClock(for: .machineReset)

        emulatorLogger.info(
            "machine memory reset romBytes=\(loadedROMData.count, privacy: .public)"
        )
        return ROMLoadResult(packedBytes: loadedROMData.count, memory: .reset)
    }

    func setKey(_ key: HP50gKey, pressed: Bool, source: String? = nil) {
        worker.enqueueKey(key, pressed: pressed, source: source ?? "native/\(key.rawValue)")
    }

    func enqueueUserStroke(_ stroke: HP50gStroke) {
        worker.enqueueUserStroke(stroke)
    }

    func setMatrixKey(output: Int, input: Int, pressed: Bool, source: String? = nil) {
        worker.enqueueMatrixKey(output: output, input: input, pressed: pressed,
                                source: source ?? "matrix/\(output)/\(input)")
    }

    nonisolated func cancelKeyboardInput() {
        worker.cancelKeyboardInput()
    }

    /// Release only AI/control and tap sources. Preserve keys the user is currently holding.
    nonisolated func cancelControlKeyboardInput() {
        worker.cancelControlKeyboardInput()
    }

    nonisolated func confirmKeyboardRelease() -> Bool {
        worker.confirmKeyboardRelease()
    }

    nonisolated func prepareAgentUndo(task: UUID, sessionID: UUID?, previous: AgentUndo?) throws -> AgentUndo {
        try worker.prepareAgentUndo(task: task, sessionID: sessionID, previous: previous).get()
    }

    func restoreAgentUndo(_ undo: AgentUndo, restart: () -> Void) throws {
        guard let rom = loadedROMData else { throw AgentUndo.Failure.unavailable }
        // Check before stopping the worker. Stopping clears pending input and must never discard a user's key.
        try worker.canUndo(undo).get()
        generation &+= 1
        worker.stop()
        defer { restart() }
        try worker.restoreAgentUndo(undo, rom: rom).get()
    }

    /// Release only user keyboard sources to lock normal input without disturbing the AI sequence.
    nonisolated func cancelUserKeyboardInput() {
        worker.cancelUserKeyboardInput()
    }

    /// Inject a tap measured in calculator milliseconds (`holdMilliseconds`), equal to wall milliseconds at 1×.
    /// The worker scales wall time by the current execution speed so the hold tracks calculator time.
    nonisolated func enqueueKeyTap(
        _ key: HP50gKey,
        holdMilliseconds: UInt64
    ) -> UInt64 {
        worker.enqueueTap(
            key,
            holdDuration: Double(holdMilliseconds) / 1_000
        )
    }

    nonisolated var controlSpeedMultiplier: Double { worker.controlSpeedMultiplier }

    nonisolated func enqueueControlTap(
        _ key: HP50gKey, holdMilliseconds: UInt64, sessionID: UUID?
    ) -> Bool {
        worker.enqueueControlTap(
            key, holdDuration: Double(holdMilliseconds) / 1_000, sessionID: sessionID)
    }

    /// Give each held key a separate `control/<key>` source so several keys can form a chord.
    /// `cancelControlKeyboardInput` releases only AI sources. `cancelKeyboardInput` releases all sources.
    /// Repeated presses and releases are idempotent and create no extra edges.
    nonisolated func holdKey(_ key: HP50gKey, down: Bool) {
        worker.enqueueKey(key, pressed: down, source: "control/\(key.rawValue)")
    }

    func takeKeyTapResult(_ identifier: UInt64) -> Bool? {
        worker.takeTapResult(identifier)
    }

    /// Only the private helper and isolated evaluations install this hook. Never infer acceptance from enqueueing.
    func setMatrixObserver(_ observer: (@Sendable (KeyboardMatrixChange) -> Void)?) {
        #if !DEBUG
        guard headless else { return }
        #endif
        worker.setMatrixObserver(observer)
    }

    var sandboxKeyboardReleased: Bool { headless && worker.keyboardReleased() }

    func installSandboxBudget(_ budget: SandboxBudget) throws {
        guard headless else { throw SandboxError.accessDenied }
        worker.installSandboxBudget(budget)
    }

    func sandboxBudget(starting keys: Int? = nil, observing: Bool = false) throws -> SandboxBudget {
        guard headless, let budget = worker.sandboxBudget(starting: keys, observing: observing) else { throw SandboxError.wrongSession }
        return budget
    }

    func peekMemory(at address: UInt32) -> UInt8? {
        worker.peekMemory(at: address)
    }

    // Thread-safe, worker-backed accessors for the external control interface.
    // Each method only touches the immutable worker (a lock/queue-serialized
    // @unchecked Sendable type), so it is safe to call from any queue.
    nonisolated func isROMLoaded() -> Bool {
        worker.isROMLoaded()
    }

    nonisolated func copyControlState() -> (state: HPEmu48LegacyProbeState, keyboardPending: Bool) {
        worker.copyProbeState()
    }

    nonisolated func copyLCDPixels() -> [UInt8]? {
        worker.copyLCDPixels()
    }

    nonisolated func readStackDepth() -> (HPEmu48LegacyStatus, UInt32) {
        worker.readStackDepth()
    }

    nonisolated func copyCalculatorReadback() -> CalculatorReadback {
        worker.copyCalculatorReadback()
    }

    nonisolated func copyCalculatorReadback(includingProtection: Bool) -> CalculatorReadback {
        worker.copyCalculatorReadback(includingProtection: includingProtection)
    }

    nonisolated func readStackLevel(
        _ level: UInt32,
        capacity: Int
    ) -> (HPEmu48LegacyStatus, [UInt8]) {
        worker.readStackLevel(level, capacity: capacity)
    }

    nonisolated func copyPrinterRawDataForControl() -> Data? {
        worker.copyPrinterRawDataViaControlQuery()
    }

    private static func applyLegacyPatch(at url: URL, to nibbles: inout [UInt8]) throws {
        let data = try Data(contentsOf: url)
        guard let text = String(data: data, encoding: .utf8)
                ?? String(data: data, encoding: .windowsCP1252)
                ?? String(data: data, encoding: .isoLatin1) else {
            throw CocoaError(.fileReadInapplicableStringEncoding, userInfo: [NSFilePathErrorKey: url.path])
        }
        for sourceLine in text.split(whereSeparator: { $0 == "\n" || $0 == "\r" }) {
            let line = sourceLine.drop(while: { $0 == " " || $0 == "\t" })
            if line.isEmpty || line.first == ";" { continue }
            guard let colon = line.firstIndex(of: ":"),
                  let address = Int(line[..<colon], radix: 16) else { continue }
            var destination = address
            for character in line[line.index(after: colon)...] {
                guard let value = character.hexDigitValue else { break }
                guard nibbles.indices.contains(destination) else { break }
                nibbles[destination] = UInt8(value)
                destination += 1
            }
        }
    }

    private func saveMachineState() {
        guard let stateStore, let loadedROMData else { return }
        guard let snapshot = worker.copyMachineSnapshot() else {
            emulatorLogger.error("machine state export failed")
            return
        }
        do {
            try stateStore.save(payload: snapshot, forROM: loadedROMData)
            emulatorLogger.info(
                "machine state saved bytes=\(snapshot.count, privacy: .public)"
            )
        } catch {
            emulatorLogger.error(
                "machine state save failed error=\(error.localizedDescription, privacy: .public)"
            )
        }
    }

    /// Export autosaves asynchronously while the core runs to avoid blocking the caller in queue.sync.
    private func saveMachineStateAsync() async {
        guard let stateStore, let loadedROMData else { return }
        let requestedGeneration = generation
        guard let snapshot = await worker.copyMachineSnapshotAsync() else {
            emulatorLogger.error("machine state export failed")
            return
        }
        guard generation == requestedGeneration else { return }
        do {
            try stateStore.save(payload: snapshot, forROM: loadedROMData)
            emulatorLogger.info(
                "machine state saved bytes=\(snapshot.count, privacy: .public)"
            )
        } catch {
            emulatorLogger.error(
                "machine state save failed error=\(error.localizedDescription, privacy: .public)"
            )
        }
    }

    private func persistPrinterState() throws {
        // The welcome screen has no open calculator. Its placeholder session must never overwrite the 50g paper roll.
        guard !documentMode || hasLoadedROM else { return }
        guard let printerStateStore else { return }
        guard let rawData = worker.copyPrinterRawDataSynchronously() else {
            throw SessionError.printerDataUnavailable
        }
        try printerStateStore.save(rawData: rawData)
    }

    private func savePrinterState() {
        do {
            try persistPrinterState()
        } catch {
            emulatorLogger.error(
                "printer state save failed error=\(error.localizedDescription, privacy: .public)"
            )
        }
    }
}

private final class Emu48Worker: @unchecked Sendable {
    let modelInfo: HPEmu48LegacyModelInfo?
    private let cyclesPerSecond: Double
    private static let batchSize = 512
    private static let audioDrainInterval = 32
    /// Publish emulator status at ~60 Hz so LCD updates land on
    /// every display-refresh cycle instead of every third.
    private static let statusInterval = 1.0 / 60.0

    private let queue = DispatchQueue(label: "Mac50g.Emu48Core")
    private let queueKey = DispatchSpecificKey<UInt8>()
    private let stateLock = NSLock()
    private let inputMailbox = KeyboardInputMailbox()
    private let printerExportMailbox = PrinterExportMailbox()
    private let machineExportMailbox = PrinterExportMailbox()
    private let controlQueryMailbox = ControlQueryMailbox()
    private let beeperAudio: BeeperAudioOutput?
    private let printerPipeline: HP82240PrinterPipeline?
    private var beeperActivity = BeeperActivityTracker()
    private var audioEdges = [HPEmu48LegacyAudioEdge](repeating: .init(), count: 64)
    private var tones = [HPEmu48LegacyTone](repeating: .init(), count: 16)
    private var runToken: UInt64 = 0
    private var runLoopActive = false
    private var retired = false
    private var controlIdentity: CalculatorSessionIdentity?
    private var inputProgress = ControlInputProgress()
    private var keyboardInput = KeyboardInputPipeline()
    private var budget: SandboxBudget?
    private var matrixObserver: (@Sendable (KeyboardMatrixChange) -> Void)?

    func setMatrixObserver(_ observer: (@Sendable (KeyboardMatrixChange) -> Void)?) {
        stateLock.withLock { matrixObserver = observer }
    }
    private var nextTapIdentifier: UInt64 = 0
    private var tapResults: [UInt64: Bool] = [:]
    private var lastLCDContrast: UInt8 = 0
    private var lastLCDDisplayOn = false
    private var lastAnnunciators: UInt8 = 0
    private var speedMultiplier: Double = 1.0
    private var hostWakeGeneration: UInt64 = 0
    private var printerPublisher:
        (@Sendable (HP82240PrinterSnapshot) -> Void)?
    private var lastPrinterPublicationKey: PrinterPublicationKey?

    init(model: HPEmu48LegacyModel, audioEnabled: Bool, logPrinterPayloads: Bool) {
        modelInfo = hpemu48_legacy_model_info(model)?.pointee
        cyclesPerSecond = Double(modelInfo?.cyclesPerSample ?? 0) * 16_384
        beeperAudio = audioEnabled && cyclesPerSecond > 0
            ? BeeperAudioOutput(cyclesPerSecond: cyclesPerSecond) : nil
        printerPipeline = HP82240PrinterPipeline(logPayloads: logPrinterPayloads)
        if printerPipeline == nil {
            emulatorLogger.error("HP82240 printer core allocation failed")
        }
        queue.setSpecific(key: queueKey, value: 1)
    }

    var isRetired: Bool { stateLock.withLock { retired } }

    /// Install a barrier on the old queue. Finish queued reads and return no-ROM results for new requests.
    func setRetired(_ value: Bool) {
        performSynchronously {
            stateLock.withLock { retired = value }
            inputMailbox.removeAll()
        }
    }

    func loadROM(_ data: Data) -> HPEmu48LegacyStatus {
        guard let modelInfo else { return HPEmu48LegacyStatusInvalidArgument }
        // Invalidate before draining the queue. Old commands arriving between these steps must stay out of the new ROM.
        stateLock.withLock { controlIdentity = nil }
        stop()
        let status = queue.sync {
            let result = data.withUnsafeBytes { rawBuffer in
                hpemu48_legacy_load_packed_rom_for_model(
                    modelInfo.model,
                    rawBuffer.bindMemory(to: UInt8.self).baseAddress,
                    rawBuffer.count
                )
            }
            if result == HPEmu48LegacyStatusOK {
                let identity = CalculatorSessionIdentity(model: modelInfo.model, packedROM: data)
                inputProgress = ControlInputProgress()
                stateLock.withLock { controlIdentity = identity }
            }
            return result
        }
        emulatorLogger.info(
            "ROM load bytes=\(data.count, privacy: .public) status=\(status.rawValue, privacy: .public)"
        )
        return status
    }

    func unloadROM() {
        stateLock.withLock { controlIdentity = nil }
        stop()
        performSynchronously {
            hpemu48_legacy_unload_rom()
        }
    }

    /// Snapshot at an instruction boundary, even while paused. Preserve held keys and active sequences.
    func copyMachineSnapshot() -> Data? {
        performControlQuery(or: nil) {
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

    func installSandboxBudget(_ initial: SandboxBudget) {
        // The helper stops the worker before installing limits at boot, restore or a task boundary.
        performSynchronously {
            budget = initial
            printerPipeline?.remainingInputBytes = initial.paperRemaining
        }
    }

    func sandboxBudget(starting keys: Int?, observing: Bool) -> SandboxBudget? {
        performControlQuery(or: nil) {
            if let keys {
                self.budget?.begin(keys: keys)
                self.printerPipeline?.remainingInputBytes = self.budget?.paperRemaining
            } else if observing, self.copyProbeState().state.shutdown == 0, self.keyboardReleased() {
                self.budget?.observeRunning()
            }
            return self.budget
        }
    }

    func keyboardReleased() -> Bool {
        performControlQuery(or: false) {
            var peripheral = HPEmu48LegacyPeripheralState()
            hpemu48_legacy_copy_peripheral_state(&peripheral)
            return !self.keyboardInput.hasActiveInput && !self.inputMailbox.hasPendingEvents &&
                peripheral.onKeyMask == 0 && withUnsafeBytes(of: peripheral.keyboardRows) { $0.allSatisfy { $0 == 0 } }
        }
    }

    func confirmKeyboardRelease() -> Bool {
        performControlQuery(or: false) {
            // The query mailbox can run ahead of the input mailbox. Apply its pending cancellation
            // before checking the pipeline and the ROM matrix, including the separate ON line.
            self.drainKeyboardInput(at: ProcessInfo.processInfo.systemUptime)
            return self.keyboardReleased()
        }
    }

    func prepareAgentUndo(task: UUID, sessionID: UUID?, previous: AgentUndo?) -> Result<AgentUndo, AgentUndo.Failure> {
        performControlQuery(or: .failure(.unavailable)) {
            self.drainKeyboardInput(at: ProcessInfo.processInfo.systemUptime)
            guard let identity = self.stateLock.withLock({ self.controlIdentity }),
                  sessionID == nil || sessionID == identity.id else { return .failure(.changed) }
            guard hpemu48_legacy_sd_is_mounted() == 0 else { return .failure(.card) }
            guard self.keyboardReleased(), self.copyProbeState().state.shutdown != 0 else { return .failure(.busy) }
            let presses = self.inputProgress.presses
            // A human edit between leases starts a new undo segment, even if the LCD looks unchanged.
            if let previous, previous.task == task, previous.session == identity.id, previous.lastPresses == presses {
                return .success(previous)
            }
            guard let snapshot = self.copyMachineSnapshot() else { return .failure(.unavailable) }
            return .success(AgentUndo(task: task, session: identity.id, snapshot: snapshot,
                                      initialPresses: presses, lastPresses: presses))
        }
    }

    func canUndo(_ undo: AgentUndo) -> Result<Void, AgentUndo.Failure> {
        performControlQuery(or: .failure(.unavailable)) {
            guard self.stateLock.withLock({ self.controlIdentity?.id }) == undo.session,
                  self.inputProgress.presses == undo.lastPresses else { return .failure(.changed) }
            guard hpemu48_legacy_sd_is_mounted() == 0 else { return .failure(.card) }
            guard self.keyboardReleased(), self.copyProbeState().state.shutdown != 0 else { return .failure(.busy) }
            return .success(())
        }
    }

    func restoreAgentUndo(_ undo: AgentUndo, rom: Data) -> Result<Void, AgentUndo.Failure> {
        performSynchronously {
            if case .failure(let error) = canUndo(undo) { return .failure(error) }
            // Settle transport before restoring CPU and memory. Keep the existing physical printer pipeline.
            processPrinterPipeline()
            guard printerPipeline?.makeCheckpoint() != nil else { return .failure(.busy) }
            guard let backup = copyMachineSnapshot() else { return .failure(.unavailable) }
            guard restoreMachineSnapshot(undo.snapshot) == HPEmu48LegacyStatusOK else { return .failure(.invalid) }
            guard copyMachineSnapshot() == undo.snapshot, keyboardReleased() else {
                guard restoreMachineSnapshot(backup) == HPEmu48LegacyStatusOK, copyMachineSnapshot() == backup else {
                    return .failure(.invalid)
                }
                return .failure(.unavailable)
            }
            // A restored machine can have the same pixels and input count. Invalidate every old receipt.
            let identity = CalculatorSessionIdentity(model: HPEmu48LegacyModel50g, packedROM: rom)
            stateLock.withLock { controlIdentity = identity }
            inputProgress = ControlInputProgress()
            return .success(())
        }
    }

    func captureSandboxMachine(
        sessionID: UUID, rom: Data
    ) -> Result<(image: SandboxMachineImage, sample: CalculatorReadback), SandboxError> {
        performControlQuery(or: .failure(.wrongSession)) {
            guard let identity = self.stateLock.withLock({ self.controlIdentity }),
                  identity.id == sessionID, identity.rom == "2.15" else { return .failure(.wrongSession) }
            // The snapshot contains internal ports only. A live card cannot follow a private copy.
            guard hpemu48_legacy_sd_is_mounted() == 0 else { return .failure(.externalCard) }
            guard self.copyProbeState().state.shutdown != 0, self.keyboardReleased() else {
                return .failure(.busy)
            }
            // Export settles the timer phase. Sample again in the same mailbox turn before another instruction.
            guard let bytes = self.copyMachineSnapshot() else { return .failure(.invalidSnapshot) }
            let readback = self.copyCalculatorReadback()
            guard readback.identity?.id == sessionID else { return .failure(.wrongSession) }
            guard let image = SandboxMachineImage(bytes, rom: rom, readback: readback) else { return .failure(.busy) }
            return .success((image, readback))
        }
    }

    func saveSandboxState(sessionID: UUID, rom: Data) -> Result<SandboxSavedState, SandboxError> {
        performControlQuery(or: .failure(.wrongSession)) {
            // Both snapshots belong to this instruction boundary, including bytes the ROM just emitted.
            self.processPrinterPipeline()
            let machine = self.captureSandboxMachine(sessionID: sessionID, rom: rom)
            return machine.flatMap { image, sample in
                guard case .captured = sample.paper, let printer = self.printerPipeline?.makeCheckpoint() else {
                    return .failure(.busy)
                }
                return .success(SandboxSavedState(machine: image, printer: printer, readback: sample))
            }
        }
    }

    func restoreSandboxPrinter(_ checkpoint: HP82240PrinterPipeline.Checkpoint, expected: Data) -> Bool {
        performSynchronously {
            // Read the restored C++ printer directly. The published Swift cache also belongs to the checkpoint.
            guard let printerPipeline, printerPipeline.restoreCheckpoint(checkpoint),
                  printerPipeline.copyRawData() == expected else { return false }
            processPrinterPipeline(forcePublication: true)
            return true
        }
    }

    /// Send snapshot exports through the mailbox for the run loop to process at an idle point.
    /// This keeps queue.sync from blocking the caller on the main thread while the core runs.
    func copyMachineSnapshotAsync() async -> Data? {
        await withCheckedContinuation { continuation in
            machineExportMailbox.append { snapshot in
                continuation.resume(returning: snapshot)
            }
            scheduleMachineExport()
        }
    }

    func restoreMachineSnapshot(_ snapshot: Data) -> HPEmu48LegacyStatus {
        performSynchronously {
            snapshot.withUnsafeBytes {
                hpemu48_legacy_restore_storage_snapshot(
                    $0.bindMemory(to: UInt8.self).baseAddress,
                    $0.count
                )
            }
        }
    }

    /// Release keys held at the periodic checkpoint because the reopened document lacks matching host sources.
    func releaseRestoredKeys() {
        performSynchronously {
            var state = HPEmu48LegacyPeripheralState()
            hpemu48_legacy_copy_peripheral_state(&state)
            if state.onKeyMask != 0 { hpemu48_legacy_keyboard_set_on_key(0) }
            withUnsafeBytes(of: state.keyboardRows) { rows in
                for (row, mask) in rows.enumerated() where mask != 0 {
                    _ = hpemu48_legacy_keyboard_set_key(UInt8(row), UInt16(mask), 0)
                }
            }
        }
    }

    /// Seed the RTC in Port0 from local host time on the core queue.
    func seedRealTimeClock() {
        performSynchronously {
            let components = WallClockComponents(
                date: Date(),
                calendar: Calendar.current
            )
            var clock = HPEmu48LegacyWallClock(
                year: UInt32(components.year),
                month: UInt8(components.month),
                day: UInt8(components.day),
                hour: UInt8(components.hour),
                minute: UInt8(components.minute),
                second: UInt8(components.second),
                millisecond: UInt16(components.millisecond)
            )
            let status = hpemu48_legacy_rtc_write_time(&clock)
            if status != HPEmu48LegacyStatusOK {
                emulatorLogger.error(
                    "rtc seed failed status=\(status.rawValue, privacy: .public)"
                )
            }
        }
    }

    /// On host wake, reset only the run loop’s wall-clock pacing baseline and preserve the exact snapshot and RAM.
    /// Write the RTC directly only on fresh or reset memory. An out-of-band Port0 write here could make
    /// a sleeping ROM mistake the restored state for corrupt card data on its first wake by key press.
    func handleHostWake() {
        stateLock.withLock { hostWakeGeneration &+= 1 }
        emulatorLogger.info("host system wake; pacing rebase requested")
    }

    func start(
        publish: @escaping @Sendable (EmulatorRuntimeStatus) -> Void
    ) {
        stop()
        let token = stateLock.withLock {
            runToken &+= 1
            runLoopActive = true
            return runToken
        }
        queue.async { [weak self] in
            self?.run(token: token, publish: publish)
        }
    }

    func stop() {
        stateLock.withLock { runToken &+= 1 }
        performSynchronously {
            processPrinterPipeline()
            cancelQueuedKeyboardInput()
            discardAudioEdges()
            discardTones()
            beeperAudio?.stop()
            beeperActivity.reset()
        }
    }

    func enqueueKey(_ key: HP50gKey, pressed: Bool, source: String) {
        guard !isRetired, modelInfo?.model == HPEmu48LegacyModel50g else { return }
        inputMailbox.append(.change(source: source, targets: KeyboardMatrixKey.targets(for: key),
                                    pressed: pressed))
    }

    func enqueueUserStroke(_ stroke: HP50gStroke) {
        stateLock.withLock {
            guard !retired, runLoopActive, modelInfo?.model == HPEmu48LegacyModel50g else { return }
            inputMailbox.append(.userStroke(stroke))
        }
    }

    func enqueueMatrixKey(output: Int, input: Int, pressed: Bool, source: String) {
        guard !isRetired else { return }
        inputMailbox.append(.change(source: source,
            targets: KeyboardMatrixKey.targets(output: output, input: input), pressed: pressed))
    }

    func cancelKeyboardInput() {
        inputMailbox.append(.cancel)
        if stateLock.withLock({ !runLoopActive }) {
            queue.async { [weak self] in self?.cancelQueuedKeyboardInput() }
        }
    }

    func cancelControlKeyboardInput() {
        inputMailbox.append(.cancelControl)
        if stateLock.withLock({ !runLoopActive }) {
            queue.async { [weak self] in self?.cancelQueuedControlKeyboardInput() }
        }
    }

    func cancelUserKeyboardInput() {
        inputMailbox.append(.cancelUser)
        if stateLock.withLock({ !runLoopActive }) {
            queue.async { [weak self] in self?.cancelQueuedUserKeyboardInput() }
        }
    }

    /// `holdDuration` uses calculator seconds, equal to wall seconds at 1×. For a tap the worker
    /// converts this to a wall-clock hold using the current speed.
    func enqueueTap(_ key: HP50gKey, holdDuration: TimeInterval) -> UInt64 {
        let identifier = stateLock.withLock {
            nextTapIdentifier &+= 1
            return nextTapIdentifier
        }
        guard !isRetired, modelInfo?.model == HPEmu48LegacyModel50g else {
            stateLock.withLock { tapResults[identifier] = false }
            return identifier
        }
        inputMailbox.append(.tap(.init(identifier: identifier,
            targets: KeyboardMatrixKey.targets(for: key), holdDuration: holdDuration)))
        return identifier
    }

    func takeTapResult(_ identifier: UInt64) -> Bool? {
        stateLock.withLock { tapResults.removeValue(forKey: identifier) }
    }

    func enqueueControlTap(_ key: HP50gKey, holdDuration: TimeInterval, sessionID: UUID?) -> Bool {
        stateLock.withLock {
            // Share the invalidation lock for session checks and mailbox writes to prevent an intervening ROM swap.
            // MCP gets only enqueue receipts. Reserve tap ID 0 to avoid retaining unclaimed results in the dictionary.
            guard !retired, modelInfo?.model == HPEmu48LegacyModel50g,
                  sessionID == nil || (runLoopActive && controlIdentity?.id == sessionID)
            else { return false }
            inputMailbox.append(.tap(.init(identifier: 0,
                targets: KeyboardMatrixKey.targets(for: key), holdDuration: holdDuration)))
            return true
        }
    }

    func peekMemory(at address: UInt32) -> UInt8? {
        performControlQuery(or: nil) {
            var nibble: UInt8 = 0
            let status = hpemu48_legacy_probe_peek_memory(address, &nibble, 1)
            return status == HPEmu48LegacyStatusOK ? nibble : nil
        }
    }

    var controlSpeedMultiplier: Double { stateLock.withLock { speedMultiplier } }

    func setSpeedMultiplier(_ multiplier: Double) {
        stateLock.withLock { speedMultiplier = multiplier }
        emulatorLogger.info(
            "speed multiplier changed multiplier=\(multiplier, format: .fixed(precision: 1), privacy: .public)"
        )
    }

    func setAudioVolume(_ volume: Float) {
        beeperAudio?.setAmplitude(volume)
    }

    func setAudioEnabled(_ enabled: Bool) {
        beeperAudio?.isEnabled = enabled
        if !enabled {
            beeperAudio?.stop()
        }
    }

    func setPrinterPublisher(
        _ publish: @escaping @Sendable (HP82240PrinterSnapshot) -> Void
    ) {
        stateLock.withLock {
            printerPublisher = publish
        }
        queue.async { [weak self] in
            self?.processPrinterPipeline(forcePublication: true)
        }
    }

    func enqueuePrinterPower(_ poweredOn: Bool) {
        printerPipeline?.enqueuePower(poweredOn)
        schedulePrinterProcessing()
    }

    func enqueuePrinterAdvance() {
        printerPipeline?.enqueueAdvance()
        schedulePrinterProcessing()
    }

    func enqueuePrinterClear() {
        printerPipeline?.enqueueClear()
        schedulePrinterProcessing()
    }

    func enqueuePrinterRawDataReplacement(_ data: Data) {
        printerPipeline?.enqueueRawDataReplacement(data)
        schedulePrinterProcessing()
    }

    func copyPrinterRawData() async -> Data? {
        await withCheckedContinuation { continuation in
            guard printerPipeline != nil else {
                continuation.resume(returning: nil)
                return
            }
            printerExportMailbox.append { data in
                continuation.resume(returning: data)
            }
            schedulePrinterProcessing()
        }
    }

    func copyPrinterRawDataSynchronously() -> Data? {
        performSynchronously {
            processPrinterPipeline()
            return printerPipeline?.copyRawData()
        }
    }

    private func run(
        token: UInt64,
        publish: @escaping @Sendable (EmulatorRuntimeStatus) -> Void
    ) {
        defer {
            stateLock.withLock { runLoopActive = false }
            cancelQueuedKeyboardInput()
            processPrinterPipeline()
            // Complete pending snapshots and read-only requests before the current ROM becomes invalid at shutdown.
            processMachineExport()
            processControlQueries()
        }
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
        var multiplier = stateLock.withLock { speedMultiplier }
        var lastHostWakeGeneration = stateLock.withLock { hostWakeGeneration }

        emulatorLogger.info(
            "core start pc=0x\(String(state.programCounter, radix: 16, uppercase: true), privacy: .public) cycles=\(state.cycles, privacy: .public) shutdown=\(sleeping, privacy: .public)"
        )

        while isActive(token) {
            let currentWakeGeneration = stateLock.withLock { self.hostWakeGeneration }
            if currentWakeGeneration != lastHostWakeGeneration {
                lastHostWakeGeneration = currentWakeGeneration
                let now = ProcessInfo.processInfo.systemUptime
                pacingCycles = state.cycles
                pacingHostStart = now
                idleHostTime = now
                idleCycleFraction = 0
                emulatorLogger.info("host wake; pacing rebased")
            }
            processPrinterPipeline()
            // Do not depend on a busy UserRPL program executing SHUTDN or on the host polling its screen.
            if budget != nil {
                budget?.checkTime()
                if budget?.stop != nil { break }
            }
            processMachineExport()
            processControlQueries()
            drainKeyboardInput(at: ProcessInfo.processInfo.systemUptime)
            if sleeping {
                let now = ProcessInfo.processInfo.systemUptime
                let elapsed = max(now - idleHostTime, 0)
                idleHostTime = now
                let effectiveCPS = cyclesPerSecond * multiplier
                let exactCycles = elapsed * effectiveCPS + idleCycleFraction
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
                        lcdPixels: captureLCDFrame(),
                        lcdContrast: lastLCDContrast,
                        lcdDisplayOn: lastLCDDisplayOn,
                        annunciators: lastAnnunciators,
                        registers: SaturnRegisterSnapshot(state: state),
                        beeperActive: beeperActivity.isActive(at: now)
                    ))
                    stateLock.withLock {
                        if runToken == token { runToken &+= 1 }
                    }
                    break
                }

                if idleResult.woke != 0 {
                    sleeping = false
                    multiplier = stateLock.withLock { speedMultiplier }
                    pacingCycles = state.cycles
                    pacingHostStart = now
                    publish(EmulatorRuntimeStatus(
                        programCounter: state.programCounter,
                        cycles: state.cycles,
                        executedInstructions: executedInstructions,
                        shutdown: false,
                        failureCode: nil,
                        lcdPixels: captureLCDFrame(),
                        lcdContrast: lastLCDContrast,
                        lcdDisplayOn: lastLCDDisplayOn,
                        annunciators: lastAnnunciators,
                        registers: SaturnRegisterSnapshot(state: state),
                        beeperActive: beeperActivity.isActive(at: now)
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
                        lcdPixels: captureLCDFrame(),
                        lcdContrast: lastLCDContrast,
                        lcdDisplayOn: lastLCDDisplayOn,
                        annunciators: lastAnnunciators,
                        registers: SaturnRegisterSnapshot(state: state),
                        beeperActive: beeperActivity.isActive(at: now)
                    ))
                    nextStatusTime = now + Self.statusInterval
                }
                Thread.sleep(forTimeInterval: 0.001)
                continue
            }

            var lastResult = HPEmu48LegacyStepResult()
            var coreStatus = HPEmu48LegacyStatusOK
            let before = executedInstructions
            let count = min(Self.batchSize, budget?.instructionsRemaining ?? Self.batchSize)
            for instructionIndex in 0..<count {
                guard isActive(token) else { break }
                coreStatus = hpemu48_legacy_step(&lastResult)
                if coreStatus == HPEmu48LegacyStatusOK {
                    executedInstructions &+= 1
                }
                if (instructionIndex + 1).isMultiple(of: Self.audioDrainInterval) {
                    drainAudioEdges()
                    drainTones()
                }
                if coreStatus != HPEmu48LegacyStatusOK || lastResult.shutdown != 0 {
                    break
                }
            }

            budget?.record(instructions: Int(executedInstructions - before))
            drainAudioEdges()
            drainTones()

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
                    lcdPixels: captureLCDFrame(),
                    lcdContrast: lastLCDContrast,
                    lcdDisplayOn: lastLCDDisplayOn,
                    annunciators: lastAnnunciators,
                    registers: SaturnRegisterSnapshot(state: state),
                    beeperActive: beeperActivity.isActive(at: now)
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

            let effectiveCPS = cyclesPerSecond * multiplier
            let emulatedSeconds = Double(state.cycles &- pacingCycles) / effectiveCPS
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

    private func schedulePrinterProcessing() {
        let shouldSchedule = stateLock.withLock { !runLoopActive }
        guard shouldSchedule else { return }
        queue.async { [weak self] in
            self?.processPrinterPipeline()
        }
    }

    private func scheduleMachineExport() {
        let shouldSchedule = stateLock.withLock { !runLoopActive }
        guard shouldSchedule else { return }
        queue.async { [weak self] in
            self?.processMachineExport()
        }
    }

    private func processMachineExport() {
        let requests = machineExportMailbox.takeAll()
        guard !requests.isEmpty else { return }
        let snapshot = copyMachineSnapshot()
        for request in requests {
            request(snapshot)
        }
    }

    private func scheduleControlQueries() {
        let shouldSchedule = stateLock.withLock { !runLoopActive }
        guard shouldSchedule else { return }
        queue.async { [weak self] in
            self?.processControlQueries()
        }
    }

    private func processControlQueries() {
        let requests = controlQueryMailbox.takeAll()
        guard !requests.isEmpty else { return }
        for request in requests {
            request()
        }
    }

    private func processPrinterPipeline(forcePublication: Bool = false) {
        guard !isRetired, let printerPipeline else {
            for request in printerExportMailbox.takeAll() { request(nil) }
            return
        }
        printerPipeline.processPendingInput()
        if let remaining = printerPipeline.remainingInputBytes {
            budget?.record(paperRemaining: remaining)
        }
        let snapshot = printerPipeline.takeSnapshot()
        let exportRequests = printerExportMailbox.takeAll()
        if !exportRequests.isEmpty {
            let rawData = printerPipeline.copyRawData()
            for request in exportRequests {
                request(rawData)
            }
        }
        let key = PrinterPublicationKey(snapshot: snapshot)
        if key.transportDroppedByteCount >
            (lastPrinterPublicationKey?.transportDroppedByteCount ?? 0) {
            emulatorLogger.error(
                "printer transport dropped bytes=\(key.transportDroppedByteCount, privacy: .public)"
            )
        }
        if key.serialDroppedByteCount >
            (lastPrinterPublicationKey?.serialDroppedByteCount ?? 0) {
            emulatorLogger.error(
                "printer serial dropped bytes=\(key.serialDroppedByteCount, privacy: .public)"
            )
        }
        if let failureCode = key.failureCode,
           failureCode != lastPrinterPublicationKey?.failureCode {
            emulatorLogger.error(
                "printer pipeline failed status=\(failureCode, privacy: .public)"
            )
        }
        if key.lastInputCycle != lastPrinterPublicationKey?.lastInputCycle {
            emulatorLogger.info(
                "printer transport input cycle=\(key.lastInputCycle, privacy: .public) rawBytes=\(snapshot.rawByteCount, privacy: .public) corrected=\(key.correctedByteCount, privacy: .public) errors=\(key.errorByteCount, privacy: .public) lines=\(snapshot.paperLineCount, privacy: .public)"
            )
        }
        guard forcePublication || key != lastPrinterPublicationKey else {
            return
        }
        lastPrinterPublicationKey = key
        let publisher = stateLock.withLock { printerPublisher }
        publisher?(snapshot)
    }

    private func performSynchronously<Result>(_ operation: () -> Result) -> Result {
        if DispatchQueue.getSpecific(key: queueKey) != nil {
            return operation()
        }
        return queue.sync(execute: operation)
    }

    /// Route read-only queries through the mailbox for the run loop to process at idle points.
    /// Wait on a semaphore for the result. `queue.sync` would block behind a run block that never returns.
    private func performControlQuery<Result>(
        or fallback: Result,
        _ operation: @escaping @Sendable () -> Result
    ) -> Result {
        if DispatchQueue.getSpecific(key: queueKey) != nil {
            return isRetired ? fallback : operation()
        }
        let box = SynchronousResultBox<Result>()
        let semaphore = DispatchSemaphore(value: 0)
        controlQueryMailbox.append {
            if !self.isRetired { box.value = operation() }
            semaphore.signal()
        }
        scheduleControlQueries()
        semaphore.wait()
        return box.value ?? fallback
    }

    private func drainAudioEdges() {
        while true {
            let count = audioEdges.withUnsafeMutableBufferPointer {
                hpemu48_legacy_drain_audio_edges($0.baseAddress, $0.count)
            }
            guard count != 0 else { return }
            beeperActivity.observeEdge(at: ProcessInfo.processInfo.systemUptime)
            beeperAudio?.consume(audioEdges[..<Int(count)])
            if count < audioEdges.count { return }
        }
    }

    private func discardAudioEdges() {
        while true {
            let count = audioEdges.withUnsafeMutableBufferPointer {
                hpemu48_legacy_drain_audio_edges($0.baseAddress, $0.count)
            }
            if count < audioEdges.count { return }
        }
    }

    private func drainTones() {
        while true {
            let count = tones.withUnsafeMutableBufferPointer {
                hpemu48_legacy_drain_tones($0.baseAddress, $0.count)
            }
            guard count != 0 else { return }
            let now = ProcessInfo.processInfo.systemUptime
            for tone in tones[..<Int(count)] {
                beeperActivity.observeTone(
                    duration: min(
                        Double(tone.durationMilliseconds) / 1_000,
                        BeeperAudioOutput.maximumToneDuration
                    ),
                    at: now
                )
            }
            beeperAudio?.consume(tones[..<Int(count)])
            if count < tones.count { return }
        }
    }

    private func discardTones() {
        while true {
            let count = tones.withUnsafeMutableBufferPointer {
                hpemu48_legacy_drain_tones($0.baseAddress, $0.count)
            }
            if count < tones.count { return }
        }
    }

    private func drainKeyboardInput(at now: TimeInterval) {
        let multiplier = stateLock.withLock { speedMultiplier }
        processKeyboardInput(inputMailbox.takeAll(), at: now, speedMultiplier: multiplier)
    }

    private func cancelQueuedKeyboardInput() {
        // The final barrier discards queued presses, instead of briefly waking ON then releasing.
        applyQueuedCancellation(.cancel)
    }

    private func cancelQueuedControlKeyboardInput() {
        applyQueuedCancellation(.cancelControl)
    }

    private func cancelQueuedUserKeyboardInput() {
        applyQueuedCancellation(.cancelUser)
    }

    /// A stopped run loop cannot drain the mailbox. Follow the queued cancellation with a barrier on the worker queue.
    /// The pipeline handles duplicate cancellations in order, preserving earlier user and AI key events.
    private func applyQueuedCancellation(_ command: KeyboardInputCommand) {
        let commands = inputMailbox.takeAll() + [command]
        guard !isRetired else { return }
        let multiplier = stateLock.withLock { speedMultiplier }
        processKeyboardInput(commands, at: ProcessInfo.processInfo.systemUptime, speedMultiplier: multiplier)
    }

    private func processKeyboardInput(
        _ commands: [KeyboardInputCommand], at now: TimeInterval, speedMultiplier: Double
    ) {
        let output = keyboardInput.process(commands, at: now, speedMultiplier: speedMultiplier) {
            // A rendered frame can lag behind the preceding ALPHA or Shift contact.
            var state = HPEmu48LegacyProbeState()
            hpemu48_legacy_probe_copy_state(&state)
            guard state.shutdown != 0, self.captureLCDFrame() != nil, self.lastLCDDisplayOn else { return nil }
            return self.lastAnnunciators & 7
        }
        inputProgress.record(commands, output: output)
        applyMatrixChanges(output.changes)
        stateLock.withLock {
            for (identifier, result) in output.tapResults where identifier != 0 {
                tapResults[identifier] = result
            }
        }
    }

    private func applyMatrixChanges(_ changes: [KeyboardMatrixChange]) {
        for change in changes {
            if change.key.isON {
                hpemu48_legacy_keyboard_set_on_key(change.pressed ? 1 : 0)
            } else {
                let status = hpemu48_legacy_keyboard_set_key(change.key.row, change.key.mask,
                                                              change.pressed ? 1 : 0)
                // Exclude rejected matrix changes even in Release builds so the count reflects only accepted input.
                guard status == HPEmu48LegacyStatusOK else {
                    inputProgress.recordMatrix(change, accepted: false)
                    continue
                }
            }
            inputProgress.recordMatrix(change, accepted: true)
            let observer = stateLock.withLock { matrixObserver }
            observer?(change)
        }
    }

    private func captureLCDFrame() -> [UInt8]? {
        guard let modelInfo else { return nil }
        var pixels = [UInt8](
            repeating: 0,
            count: Int(modelInfo.lcdWidth) * Int(modelInfo.lcdHeight)
        )
        var display = HPEmu48LegacyDisplayState()
        let status = pixels.withUnsafeMutableBufferPointer {
            hpemu48_legacy_copy_lcd_frame(
                $0.baseAddress,
                $0.count,
                &display
            )
        }
        if status == HPEmu48LegacyStatusOK {
            lastLCDContrast = display.contrast
            lastLCDDisplayOn = display.displayOn != 0
            lastAnnunciators = display.annunciators
        }
        return status == HPEmu48LegacyStatusOK ? pixels : nil
    }

    // Read-only queries used by the external control interface. Each runs on
    // the worker serial queue at a quiescent instruction boundary via the
    // control mailbox, so it never blocks behind the run loop's `queue.sync`.
    func isROMLoaded() -> Bool {
        performControlQuery(or: false) { hpemu48_legacy_is_rom_loaded() != 0 }
    }

    func copyProbeState() -> (state: HPEmu48LegacyProbeState, keyboardPending: Bool) {
        performControlQuery(or: (HPEmu48LegacyProbeState(), false)) {
            var state = HPEmu48LegacyProbeState()
            hpemu48_legacy_probe_copy_state(&state)
            return (state, self.keyboardInput.hasPendingTaps || self.inputMailbox.hasPendingEvents)
        }
    }

    func copyLCDPixels() -> [UInt8]? {
        performControlQuery(or: nil) { self.captureLCDFrame() }
    }

    func copyCalculatorReadback(includingProtection: Bool = false) -> CalculatorReadback {
        // No next ROM instruction, keyboard event, or paper queue update can run inside this closure.
        performControlQuery(or: .unavailable) {
            var state = HPEmu48LegacyProbeState()
            hpemu48_legacy_probe_copy_state(&state)
            let loaded = hpemu48_legacy_is_rom_loaded() != 0
            let pending = self.keyboardInput.hasActiveInput || self.inputMailbox.hasPendingEvents
            let stack = ControlStackReadback.capture(
                romLoaded: loaded,
                state: state,
                keyboardPending: pending
            )
            // ANNCTRL’s low three bits are left Shift, right Shift, ALPHA. Never reuse a frame after capture fails.
            let pixels = self.captureLCDFrame()
            let identity = loaded ? self.stateLock.withLock { self.controlIdentity } : nil
            // The same mailbox query binds protection to the stack and LCD.
            // Routine display and keyboard polling never scans user memory.
            let protection = includingProtection && !pending && identity?.rom == "2.15"
                ? CalculatorProtection.capture(state: state) : nil
            return CalculatorReadback(
                stack: stack,
                pixels: pixels,
                paper: self.printerPipeline?.readPaperForControl(
                    maximumBytes: CalculatorReadback.maximumPaperBytes
                ) ?? .unavailable,
                identity: identity,
                modifiers: loaded && pixels != nil ? self.lastAnnunciators & 0x07 : nil,
                inputProgress: loaded ? self.inputProgress : nil,
                status: loaded && pixels != nil ? .init(
                    cpuIdle: state.shutdown != 0, keyboardPending: pending, cycles: state.cycles,
                    displayOn: self.lastLCDDisplayOn, contrast: self.lastLCDContrast, annunciators: self.lastAnnunciators
                ) : nil,
                protectedState: protection
            )
        }
    }

    func readStackDepth() -> (HPEmu48LegacyStatus, UInt32) {
        performControlQuery(or: (HPEmu48LegacyStatusROMNotLoaded, 0)) {
            var depth: UInt32 = 0
            return (hpemu48_legacy_rpl_depth(&depth), depth)
        }
    }

    func copyPrinterRawDataViaControlQuery() -> Data? {
        performControlQuery(or: nil) {
            self.processPrinterPipeline()
            return self.printerPipeline?.copyRawData()
        }
    }

    func readStackLevel(
        _ level: UInt32,
        capacity: Int
    ) -> (HPEmu48LegacyStatus, [UInt8]) {
        performControlQuery(or: (HPEmu48LegacyStatusROMNotLoaded, [])) {
            var buffer = [UInt8](repeating: 0, count: capacity)
            var written = 0
            let status = buffer.withUnsafeMutableBufferPointer {
                hpemu48_legacy_rpl_pick(
                    level, $0.baseAddress, $0.count, &written
                )
            }
            return (status, Array(buffer.prefix(written)))
        }
    }
}

private struct PrinterPublicationKey: Equatable {
    let generation: UInt64
    let hasTransportWarning: Bool
    let transportQueuedByteCount: UInt32
    let transportDroppedByteCount: UInt64
    let serialQueuedByteCount: UInt32
    let serialDroppedByteCount: UInt64
    let correctedByteCount: UInt64
    let errorByteCount: UInt64
    let lastInputCycle: UInt64
    let failureCode: Int32?

    init(snapshot: HP82240PrinterSnapshot) {
        generation = snapshot.generation
        hasTransportWarning = snapshot.hasTransportWarning
        transportQueuedByteCount = snapshot.transportQueuedByteCount
        transportDroppedByteCount = snapshot.transportDroppedByteCount
        serialQueuedByteCount = snapshot.serialQueuedByteCount
        serialDroppedByteCount = snapshot.serialDroppedByteCount
        correctedByteCount = snapshot.correctedByteCount
        errorByteCount = snapshot.errorByteCount
        lastInputCycle = snapshot.lastInputCycle
        failureCode = snapshot.failureCode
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

private final class KeyboardInputMailbox: @unchecked Sendable {
    private let lock = NSLock()
    private var events: [KeyboardInputCommand] = []

    var hasPendingEvents: Bool {
        lock.withLock { !events.isEmpty }
    }

    func append(_ event: KeyboardInputCommand) {
        lock.withLock { events.append(event) }
    }

    func takeAll() -> [KeyboardInputCommand] {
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

private final class PrinterExportMailbox: @unchecked Sendable {
    typealias Request = @Sendable (Data?) -> Void

    private let lock = NSLock()
    private var requests: [Request] = []

    func append(_ request: @escaping Request) {
        lock.withLock { requests.append(request) }
    }

    func takeAll() -> [Request] {
        lock.withLock {
            let pending = requests
            requests.removeAll(keepingCapacity: true)
            return pending
        }
    }
}

/// The run loop drains this mailbox for read-only external control queries at idle points.
private final class ControlQueryMailbox: @unchecked Sendable {
    private let lock = NSLock()
    private var requests: [@Sendable () -> Void] = []

    func append(_ request: @escaping @Sendable () -> Void) {
        lock.withLock { requests.append(request) }
    }

    func takeAll() -> [@Sendable () -> Void] {
        lock.withLock {
            let pending = requests
            requests.removeAll(keepingCapacity: true)
            return pending
        }
    }
}

/// Pass synchronous results across threads only within the lifetime of a paired semaphore wait and signal.
private final class SynchronousResultBox<Value>: @unchecked Sendable {
    var value: Value?
}
