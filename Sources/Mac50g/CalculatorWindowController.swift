import AppKit
import Mac50gHost

@MainActor
final class CalculatorWindowController: NSWindowController {
    private let calculatorViewController: CalculatorViewController
    private var registerInspectorWindowController: RegisterInspectorWindowController?
    private var latestRuntimeStatus: EmulatorRuntimeStatus?
    private var latestRuntimeSequence: UInt64 = 0
    private var latestRuntimeReceivedAt: TimeInterval = 0

    init(isDebugSession: Bool = false) {
        calculatorViewController = CalculatorViewController(
            isDebugSession: isDebugSession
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

    func stopEmulation() {
        calculatorViewController.stopEmulation()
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
