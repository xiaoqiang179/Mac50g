import AppKit
import Mac50gHost

@MainActor
final class CalculatorWindowController: NSWindowController {
    private let calculatorViewController: CalculatorViewController
    private let sdCardManager = SDCardManager()
    private var registerInspectorWindowController: RegisterInspectorWindowController?
    private var latestRuntimeStatus: EmulatorRuntimeStatus?
    private var latestRuntimeSequence: UInt64 = 0
    private var latestRuntimeReceivedAt: TimeInterval = 0

    init(session: EmulatorSession) {
        calculatorViewController = CalculatorViewController(
            session: session
        )

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 560, height: 1020),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Mac50g — HP 50g"
        window.isOpaque = true
        window.backgroundColor = .black
        window.contentMinSize = NSSize(width: 460, height: 940)
        window.contentViewController = calculatorViewController
        window.center()
        window.setFrameAutosaveName("Mac50gCalculatorWindow")
        calculatorViewController.onSkinChange = { [weak window] size, title in
            guard let window else { return }
            let contentSize = NSSize(
                width: max(CGFloat(size.width), 320),
                height: max(CGFloat(size.height), 320)
            )
            window.title = "Mac50g — \(title)"
            window.contentAspectRatio = contentSize
            window.contentMinSize = NSSize(
                width: min(contentSize.width, 420),
                height: min(contentSize.height, 420)
            )
            window.setContentSize(contentSize)
            window.center()
        }

        super.init(window: window)
        shouldCascadeWindows = false
        calculatorViewController.onRuntimeStatus = { [weak self] runtime in
            self?.latestRuntimeStatus = runtime
            self?.latestRuntimeSequence &+= 1
            self?.latestRuntimeReceivedAt = ProcessInfo.processInfo.systemUptime
            self?.registerInspectorWindowController?.update(with: runtime)
        }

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

    func chooseAndLoadROM() {
        calculatorViewController.chooseAndLoadROM()
    }

    func chooseAndLoadKML() {
        calculatorViewController.chooseAndLoadKML()
    }

    func loadROM(at url: URL) {
        calculatorViewController.loadROM(at: url)
    }

    func loadKML(at url: URL) {
        calculatorViewController.loadKML(at: url)
    }

    var canResetCalculatorMemory: Bool {
        calculatorViewController.canResetCalculatorMemory
    }

    func confirmAndResetCalculatorMemory() {
        guard canResetCalculatorMemory, let window else { return }

        let alert = NSAlert()
        alert.messageText = "Reset Calculator Memory?"
        alert.informativeText =
            "This permanently clears calculator RAM for the loaded ROM and reloads the ROM. " +
            "Printer paper and SD card files are kept."
        alert.alertStyle = .critical
        alert.addButton(withTitle: "Reset")
        alert.addButton(withTitle: "Cancel")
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
        panel.title = "Insert SD Card Folder"
        panel.message = "Choose a folder to expose as HP 50g Port 3."
        panel.begin { [weak self] response in
            guard response == .OK, let url = panel.url else { return }
            Task { @MainActor [weak self] in
                self?.insertSDCard(at: url)
            }
        }
    }

    func insertSDCard(at url: URL) {
        guard sdCardManager.mountDirectory(at: url) else {
            presentSDCardError(sdCardManager.errorMessage ?? "Unknown error.")
            return
        }
    }

    /// Present a save panel, create a dedicated card directory, then mount it.
    func chooseAndCreateSDCard() {
        let panel = NSSavePanel()
        panel.title = "New SD Card Folder"
        panel.message = "Choose a location and name for the new virtual SD card."
        panel.nameFieldStringValue = "HP50g SD Card"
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
                sdCardManager.errorMessage ?? "Failed to create SD card folder."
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
        alert.messageText = "SD Card Error"
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window!)
    }

    private func presentCalculatorError(_ error: Error) {
        let alert = NSAlert(error: error)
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
        calculatorViewController.setSpeedMultiplier(settings.speedMultiplier)
        calculatorViewController.setAudioVolume(settings.audioVolume)
        calculatorViewController.setAudioEnabled(settings.audioEnabled)
        calculatorViewController.applyKeyboardConfiguration(settings.keyboardConfiguration)
    }

    func cancelKeyboardInput() { calculatorViewController.cancelKeyboardInput() }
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
        guard let latestRuntimeStatus,
              let pixels = latestRuntimeStatus.lcdPixels else {
            throw CalculatorDebugError.lcdFrameUnavailable
        }
        let data = try LCDFrameDump.encode(
            pixels: pixels,
            width: 131,
            height: 80,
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
