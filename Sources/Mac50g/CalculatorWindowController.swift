import AppKit
import Emu48LegacyCore
import Mac50gL10n
import Mac50gHost

@MainActor
final class CalculatorWindowController: NSWindowController {
    let workspace: CalculatorWorkspace
    private var calculatorViewController: CalculatorViewController
    var session: EmulatorSession { calculatorViewController.session }
    var willReplaceCalculator: (() -> Void)?
    var didReplaceCalculator: ((_ success: Bool) -> Void)?
    var didOpenROM: ((URL) -> Void)?
    var onTakeover: ((NSWindow?) -> Bool)?
    var permitsManualInput: (() -> Bool)?

    #if MAC50G_SATURNCORE
    private(set) var saturnPilot: SaturnPilotViewController?

    func startSaturnPilot(rom: Data) throws {
        guard saturnPilot == nil, session.documentMode, !calculatorViewController.hasSkin,
              session.isCurrentROM(rom, model: HPEmu48LegacyModel50g) else {
            throw SaturnMachine.Failure.incompatibleROM
        }
        // Load first. A failed candidate leaves the document, panels and control service running.
        let pilot = try SaturnPilotViewController(rom: rom)
        cancelKeyboardInput()
        willReplaceCalculator?()
        session.pause()
        registerInspectorWindowController?.window?.orderOut(nil)
        saturnPilot = pilot
        workspace.assistantAvailable = false
        workspace.keyboardAvailable = false
        workspace.controls.printer.isEnabled = false
        workspace.controls.isHidden = true
        workspace.replaceCalculator(with: pilot, native: true)
        window?.representedURL = nil
        window?.title = L10n.app("menu.saturnPilot")
        pilot.applySettings(AppSettings.shared)
        pilot.start()
    }

    func stopSaturnPilot() {
        guard let pilot = saturnPilot else { return }
        pilot.stop()
        saturnPilot = nil
        workspace.replaceCalculator(with: calculatorViewController, native: true)
        workspace.controls.isHidden = false
        workspace.controls.printer.isEnabled = true
        workspace.keyboardAvailable = true
        applySettings(AppSettings.shared)
        didReplaceCalculator?(true)
        workspace.restorePanels()
        calculatorViewController.startSession()
        calculatorViewController.focusKeyboard()
    }
    #endif

    func undoAgentOperation(using control: CalculatorControlService) throws {
        try control.undoLastAgentOperation(in: session) { calculatorViewController.startSession() }
        returnKeyboardFocus()
    }

    func updateControl(_ phase: ForegroundControlPhase) {
        calculatorViewController.updateControl(phase)
    }

    func returnKeyboardFocus() {
        window?.makeKeyAndOrderFront(nil)
        calculatorViewController.focusKeyboard()
    }

    func makeKeyboardPanel() -> WorkspacePanel? {
        calculatorViewController.makeKeyboardPanel()
    }

    private let sdCardManager = SDCardManager()
    private var registerInspectorWindowController: RegisterInspectorWindowController?
    private var latestRuntimeStatus: EmulatorRuntimeStatus?
    private var latestRuntimeSequence: UInt64 = 0
    private var latestRuntimeReceivedAt: TimeInterval = 0

    init(session: EmulatorSession, restoreLayout: Bool = true) {
        calculatorViewController = CalculatorViewController(
            session: session
        )

        workspace = CalculatorWorkspace(calculator: calculatorViewController,
                                        defaults: restoreLayout ? .standard : nil)
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 560, height: 1020),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = session.model == HPEmu48LegacyModel48GX ? "Mac50g — HP 48GX" : "Mac50g — HP 50g"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.isOpaque = true
        workspace.install(in: window)

        super.init(window: window)
        shouldCascadeWindows = false
        workspace.focusCalculator = { [weak self] in self?.calculatorViewController.focusKeyboard() }
        bindRuntimeStatus()

        // React to preference changes in real time.
        NotificationCenter.default.addObserver(
            forName: AppSettings.didChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.applySettings(AppSettings.shared)
            }
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func bindRuntimeStatus() {
        workspace.keyboardAvailable = session.model == HPEmu48LegacyModel50g
        calculatorViewController.onTakeover = { [weak self] window in self?.onTakeover?(window) ?? false }
        calculatorViewController.permitsManualInput = { [weak self] in self?.permitsManualInput?() ?? true }
        calculatorViewController.onRuntimeStatus = { [weak self] runtime in
            self?.latestRuntimeStatus = runtime
            self?.latestRuntimeSequence &+= 1
            self?.latestRuntimeReceivedAt = ProcessInfo.processInfo.systemUptime
            self?.registerInspectorWindowController?.update(with: runtime)
        }
    }

    func loadROM(at url: URL) {
        do { try open(CalculatorFile(at: url, existing50gStates: session.existing50gStates)) }
        catch { presentCalculatorError(error) }
    }

    func loadKML(at url: URL, romOverride: URL? = nil) {
        do { try open(CalculatorFile(at: url, asKML: true, romOverride: romOverride)) }
        catch { presentCalculatorError(error) }
    }

    /// Legacy ROM/KML debug entry points retain the original per-image reuse behavior.
    func open(_ file: CalculatorFile) throws {
        try activate(rom: file.packedROM, model: file.model, file: file, snapshot: nil)
        if file.skinView == nil { didOpenROM?(file.url) }
    }

    func activateDocument(rom: Data, model: HPEmu48LegacyModel, snapshot: Data?) throws {
        try activate(rom: rom, model: model, file: nil, snapshot: snapshot)
    }

    private func activate(rom: Data, model: HPEmu48LegacyModel, file: CalculatorFile?, snapshot: Data?) throws {
        #if MAC50G_SATURNCORE
        guard saturnPilot == nil else { throw CalculatorDocumentCoordinator.DocumentIssue.pilotActive }
        #endif
        let current = session
        // Documents sharing a ROM must still hand off the core, keyboard, external media, and control service.
        let initial = !current.hasLoadedROM
        let sameMachine = file != nil && current.isCurrentROM(rom, model: model)
        let rebuild = file == nil || current.model != model || (current.hasLoadedROM && !sameMachine)
            || (calculatorViewController.hasSkin && file?.skinView == nil)
        let mountedPath = sdCardManager.mountedPath
        cancelKeyboardInput()
        if rebuild { willReplaceCalculator?() }
        let loaded: (session: EmulatorSession, result: EmulatorSession.ROMLoadResult)
        do {
            if file == nil {
                loaded = try current.replacingDocument(rom, model: model, snapshot: snapshot)
            } else {
                loaded = try current.replacingROM(rom, model: model)
            }
        } catch {
            if let mountedPath, current.hasLoadedROM, hpemu48_legacy_sd_is_mounted() == 0 {
                sdCardManager.mountDirectory(at: URL(fileURLWithPath: mountedPath))
            }
            if rebuild { didReplaceCalculator?(false) }
            if current.hasLoadedROM {
                calculatorViewController.startSession()
                calculatorViewController.focusKeyboard()
            }
            throw error
        }

        latestRuntimeStatus = nil
        latestRuntimeReceivedAt = 0
        if rebuild {
            if mountedPath != nil && !sameMachine { sdCardManager.unmount() }
            calculatorViewController.onRuntimeStatus = nil
            calculatorViewController = CalculatorViewController(session: loaded.session)
            workspace.replaceCalculator(with: calculatorViewController, native: file?.skinView == nil, initial: initial)
            bindRuntimeStatus()
            applySettings(AppSettings.shared)
            didReplaceCalculator?(true)
        }
        calculatorViewController.display(loaded.result, skin: file?.skinView)
        if let file, let skin = file.skinView?.skin {
            let title = skin.title ?? file.url.deletingPathExtension().lastPathComponent
            window?.title = "Mac50g — \(title)"
            let size = skin.preferredSize
            workspace.applySkin(size: NSSize(width: max(CGFloat(size.width), 320),
                                             height: max(CGFloat(size.height), 320)))
        } else {
            window?.title = model == HPEmu48LegacyModel48GX ? "Mac50g — HP 48GX" : "Mac50g — HP 50g"
        }
        if rebuild { workspace.restorePanels() }
        calculatorViewController.focusKeyboard()
    }

    func showDocumentName(_ name: String, url: URL?) {
        let model = session.model == HPEmu48LegacyModel48GX ? "HP 48GX" : "HP 50g"
        window?.representedURL = url
        window?.title = L10n.calculator("document.title", name, model)
        calculatorViewController.documentName = name
    }

    var canResetCalculatorMemory: Bool {
        calculatorViewController.canResetCalculatorMemory
    }

    func confirmAndResetCalculatorMemory() {
        guard canResetCalculatorMemory, let window else { return }

        let alert = NSAlert()
        alert.messageText = L10n.calculator("reset.title")
        alert.informativeText = L10n.calculator("reset.details")
        alert.alertStyle = .critical
        alert.addButton(withTitle: L10n.calculator("reset.confirm"))
        alert.addButton(withTitle: L10n.calculator("action.cancel"))
        alert.beginSheetModal(for: window) { [weak self] response in
            guard response == .alertFirstButtonReturn else { return }
            Task { @MainActor [weak self] in
                do {
                    try self?.resetCalculatorMemory()
                } catch {
                    self?.presentCalculatorError(error)
                }
            }
        }
    }

    func resetCalculatorMemory() throws {
        try calculatorViewController.resetCalculatorMemory()
    }

    // MARK: SD Card

    /// Present an open panel, then mount the chosen directory as Port 3.
    func chooseAndInsertSDCard() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.title = L10n.calculator("sd.insert")
        panel.message = L10n.calculator("sd.insertDetails")
        panel.begin { [weak self] response in
            guard response == .OK, let url = panel.url else { return }
            Task { @MainActor [weak self] in
                self?.insertSDCard(at: url)
            }
        }
    }

    func insertSDCard(at url: URL) {
        guard sdCardManager.mountDirectory(at: url) else {
            presentSDCardError(sdCardManager.errorMessage ?? L10n.calculator("sd.mountError"))
            return
        }
    }

    /// Present a save panel, create a dedicated card directory, then mount it.
    func chooseAndCreateSDCard() {
        let panel = NSSavePanel()
        panel.title = L10n.calculator("sd.new")
        panel.message = L10n.calculator("sd.newDetails")
        panel.nameFieldStringValue = L10n.calculator("sd.filename")
        panel.begin { [weak self] response in
            guard response == .OK, let url = panel.url else { return }
            Task { @MainActor [weak self] in
                self?.createSDCard(at: url)
            }
        }
    }

    func createSDCard(at url: URL) {
        guard sdCardManager.createDirectory(at: url) else {
            presentSDCardError(
                sdCardManager.errorMessage ?? L10n.calculator("sd.createError")
            )
            return
        }
        insertSDCard(at: url)
    }

    func ejectSDCard() {
        sdCardManager.unmount()
    }

    private func presentSDCardError(_ message: String) {
        let alert = NSAlert()
        alert.messageText = L10n.calculator("sd.error")
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: L10n.calculator("action.ok"))
        alert.beginSheetModal(for: window!)
    }

    func presentCalculatorError(_ error: Error) {
        let alert = CalculatorErrorMessage.alert(for: error)
        if let window {
            alert.beginSheetModal(for: window)
        } else {
            alert.runModal()
        }
        NSSound.beep()
    }

    func setSpeedMultiplier(_ multiplier: Double) {
        calculatorViewController.setSpeedMultiplier(multiplier)
    }

    /// Apply all persisted settings to the running session.
    /// Called on launch and whenever the user changes preferences.
    func applySettings(_ settings: AppSettings) {
        #if MAC50G_SATURNCORE
        if let saturnPilot { return saturnPilot.applySettings(settings) }
        #endif
        calculatorViewController.setSpeedMultiplier(settings.speedMultiplier)
        calculatorViewController.setAudioVolume(settings.audioVolume)
        calculatorViewController.setAudioEnabled(settings.audioEnabled)
        calculatorViewController.applyKeyboardConfiguration(settings.keyboardConfiguration)
    }

    func cancelKeyboardInput() {
        #if MAC50G_SATURNCORE
        if let saturnPilot { return saturnPilot.keyboard.cancelInput() }
        #endif
        calculatorViewController.cancelKeyboardInput()
    }
    var keyboardInterfaceDescription: String { calculatorViewController.keyboardInterfaceDescription }

    func performHostKeyboardScript(_ script: HostKeyboardDebugScript, timeoutAt: TimeInterval) async throws {
        let configuration = script.configuration ?? AppSettings.shared.keyboardConfiguration
        guard configuration.mode == .custom else { throw HostKeyboardDebugScript.ValidationError.customModeRequired }
        calculatorViewController.applyKeyboardConfiguration(configuration)
        defer { calculatorViewController.cancelKeyboardInput() }
        for event in script.events {
            guard ProcessInfo.processInfo.systemUptime < timeoutAt else { throw CalculatorDebugError.timeout }
            switch event.kind {
            case .down:
                calculatorViewController.debugHostKeyDown(.init(keyCode: event.keyCode!, modifiers: event.modifiers ?? []))
            case .up:
                calculatorViewController.debugHostKeyUp(event.keyCode!)
            case .modifiers:
                calculatorViewController.debugHostModifiers(event.modifiers!)
            case .cancel:
                calculatorViewController.cancelKeyboardInput()
            case .wait:
                let milliseconds = event.milliseconds!
                guard Double(milliseconds) / 1_000 < timeoutAt - ProcessInfo.processInfo.systemUptime else {
                    throw CalculatorDebugError.timeout
                }
                try await Task.sleep(nanoseconds: milliseconds * 1_000_000)
            }
        }
    }

    func performDebugKeyTap(
        _ key: HP50gKey,
        timeoutAt: TimeInterval
    ) async throws {
        let identifier = calculatorViewController.enqueueDebugKeyTap(key)
        while ProcessInfo.processInfo.systemUptime < timeoutAt {
            if let completed = calculatorViewController
                .takeDebugKeyTapResult(identifier) {
                guard completed else {
                    throw CalculatorDebugError.keyTapCancelled
                }
                return
            }
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        throw CalculatorDebugError.timeout
    }

    func waitForLCDFrame(
        receivedAfter earliestTime: TimeInterval,
        timeoutAt: TimeInterval
    ) async throws {
        while ProcessInfo.processInfo.systemUptime < timeoutAt {
            if let failureCode = latestRuntimeStatus?.failureCode {
                throw CalculatorDebugError.coreFailed(failureCode)
            }
            if latestRuntimeReceivedAt >= earliestTime,
               latestRuntimeStatus?.lcdPixels != nil {
                return
            }
            try? await Task.sleep(nanoseconds: 5_000_000)
        }
        throw CalculatorDebugError.timeout
    }

    func writeLCDDump(to url: URL) throws {
        #if MAC50G_SATURNCORE
        if let saturnPilot {
            guard let frame = saturnPilot.lastFrame else { throw CalculatorDebugError.lcdFrameUnavailable }
            let data = try LCDFrameDump.encode(
                pixels: frame.pixels, width: SaturnMachine.width, height: SaturnMachine.height,
                contrast: frame.contrast, displayOn: frame.powered, annunciators: frame.annunciators,
                publicationSequence: frame.deviceCycles, format: try LCDFrameDumpFormat(pathExtension: url.pathExtension)
            )
            return try data.write(to: url, options: .atomic)
        }
        #endif
        guard let latestRuntimeStatus,
              let pixels = latestRuntimeStatus.lcdPixels else {
            throw CalculatorDebugError.lcdFrameUnavailable
        }
        let geometry = LCDView.geometry(for: session.model)
        let data = try LCDFrameDump.encode(
            pixels: pixels,
            width: geometry.pixelWidth,
            height: geometry.pixelHeight,
            contrast: latestRuntimeStatus.lcdContrast,
            displayOn: latestRuntimeStatus.lcdDisplayOn,
            annunciators: latestRuntimeStatus.annunciators,
            publicationSequence: latestRuntimeSequence,
            format: try LCDFrameDumpFormat(pathExtension: url.pathExtension)
        )
        try data.write(to: url, options: .atomic)
    }

    func showRegisterInspector() {
        let controller: RegisterInspectorWindowController
        if let existing = registerInspectorWindowController {
            controller = existing
        } else {
            controller = RegisterInspectorWindowController()
            registerInspectorWindowController = controller
        }
        if let latestRuntimeStatus {
            controller.update(with: latestRuntimeStatus)
        }
        controller.showWindow(nil)
        controller.window?.makeKeyAndOrderFront(nil)
    }
}

private enum CalculatorDebugError: LocalizedError {
    case lcdFrameUnavailable
    case keyTapCancelled
    case coreFailed(Int32)
    case timeout

    var errorDescription: String? {
        switch self {
        case .lcdFrameUnavailable:
            return "No LCD frame has been published; load a ROM and increase --debug-wait-ms."
        case .keyTapCancelled:
            return "The worker cancelled the debug key tap."
        case .coreFailed(let code):
            return "The emulation core failed with status \(code)."
        case .timeout:
            return "The debug command timed out while waiting for the worker or a fresh LCD frame."
        }
    }
}
