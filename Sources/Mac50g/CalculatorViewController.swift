import AppKit
import Emu48LegacyCore
import Mac50gL10n
import Mac50gHost

@MainActor
final class CalculatorViewController: NSViewController {
    let session: EmulatorSession
    private let lcdView: LCDView
    private var gxPanel: HP48GXKeyboardPanel?
    private var isGX: Bool { session.model == HPEmu48LegacyModel48GX }
    private let statusLabel = NSTextField(labelWithString: "")
    var documentName: String? {
        didSet { refreshStatus() }
    }
    private enum Status {
        case waiting
        case loaded(EmulatorSession.ROMLoadResult)
        case running(EmulatorRuntimeStatus)
    }
    private var status: Status = .waiting {
        didSet { refreshStatus() }
    }
    private var userInputLocked = false
    private var defaultFace: CalculatorFaceView?
    private var skinView: Emu48KMLSkinView?
    private var keyboardCoordinator: CalculatorKeyboardCoordinator?
    private weak var qwertyPanel: QWERTYPanelView?
    private lazy var controlCover = AgentKeyboardCover()
    var onTakeover: ((NSWindow?) -> Bool)?
    var permitsManualInput: (() -> Bool)?
    var hasSkin: Bool { skinView != nil }
    var onRuntimeStatus: ((EmulatorRuntimeStatus) -> Void)?

    init(session: EmulatorSession) {
        self.session = session
        let geometry = LCDView.geometry(for: session.model)
        lcdView = LCDView(pixelWidth: geometry.pixelWidth, pixelHeight: geometry.pixelHeight)

        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func loadView() {
        let rootView: NSView
        let keyboardPanel: NSView
        if isGX {
            rootView = NSView()
            let panel = HP48GXKeyboardPanel(frame: .zero)
            panel.onKeyChange = { [weak session] key, pressed in
                guard let session, session.hasLoadedROM else { return }
                session.setMatrixKey(output: Int(key.row), input: Int(key.inputMask),
                                     pressed: pressed, source: "gx/\(key.rawValue)")
            }
            gxPanel = panel
            keyboardPanel = panel
        } else {
            let root = CalculatorKeyboardView()
            let panel = HP50gKeyboardPanel()
            rootView = root
            keyboardPanel = panel
            configure50gKeyboard(root: root, panel: panel)
        }
        rootView.wantsLayer = true
        rootView.layer?.backgroundColor = NSColor(calibratedWhite: 0.20, alpha: 1).cgColor
        view = rootView

        statusLabel.font = .systemFont(ofSize: 12, weight: .medium)
        statusLabel.alignment = .center
        statusLabel.textColor = NSColor(white: 0.86, alpha: 1)
        statusLabel.maximumNumberOfLines = 2
        statusLabel.lineBreakMode = .byWordWrapping
        NotificationCenter.default.addObserver(
            self, selector: #selector(refreshStatus), name: L10n.didChange, object: nil
        )
        refreshStatus()

        let face = CalculatorFaceView(lcd: lcdView, keyboard: keyboardPanel, status: statusLabel)
        face.frame = rootView.bounds
        rootView.addSubview(face)
        defaultFace = face
        if !isGX {
            face.controlCover = controlCover
            controlCover.onTakeover = { [weak self] in _ = self?.onTakeover?(self?.view.window) }
        }
    }

    private func configure50gKeyboard(root: CalculatorKeyboardView, panel: HP50gKeyboardPanel) {
        keyboardCoordinator = CalculatorKeyboardCoordinator(session: session, rootView: root, panel: panel)
        keyboardCoordinator?.onTakeover = { [weak self] window in self?.onTakeover?(window) ?? false }
        keyboardCoordinator?.permitsManualInput = { [weak self] in self?.permitsManualInput?() ?? true }
        keyboardCoordinator?.apply(AppSettings.shared.keyboardConfiguration)
        NotificationCenter.default.addObserver(
            self, selector: #selector(handleControlKeyVisualState(_:)),
            name: .mac50gControlKeyVisualState, object: nil
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(handleControlUserInputLock(_:)),
            name: .mac50gControlUserInputLock, object: nil
        )
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        focusKeyboard()
    }

    func focusKeyboard() {
        view.window?.makeFirstResponder(gxPanel ?? skinView ?? view)
    }

    func makeKeyboardPanel() -> WorkspacePanel? {
        guard let keyboardCoordinator else { return nil }
        let body = QWERTYPanelView(frame: .zero)
        keyboardCoordinator.connect(body)
        body.onHeaderChange = { [weak self] header in self?.defaultFace?.placeIndicators(in: header) }
        let content = NSViewController()
        content.view = body
        qwertyPanel = body
        updateKeyboardAvailability()
        return WorkspacePanel(tool: .keyboard, content: content)
    }

    private func updateKeyboardAvailability() {
        qwertyPanel?.isInputEnabled = !userInputLocked && controlCover.phase == .idle
    }

    func display(_ result: EmulatorSession.ROMLoadResult, skin: Emu48KMLSkinView?) {
        _ = view
        if let skin {
            skin.peekMemory = { [weak session] address in session?.peekMemory(at: address) ?? 0 }
            installSkinView(skin)
        }
        status = .loaded(result)
        startSession()
    }

    var canResetCalculatorMemory: Bool {
        session.hasLoadedROM
    }

    func resetCalculatorMemory() throws {
        do {
            cancelKeyboardInput()
            status = .loaded(try session.resetMachineMemory())
            startSession()
        } catch {
            startSession()
            throw error
        }
    }

    private func installSkinView(_ newSkinView: Emu48KMLSkinView) {
        cancelKeyboardInput()
        skinView?.removeFromSuperview()
        skinView = newSkinView
        if isGX {
            gxPanel = nil
            newSkinView.onInputCancellation = { [weak self] in self?.cancelKeyboardInput() }
            newSkinView.onButtonMatrixChange = { [weak session] id, output, input, pressed in
                session?.setMatrixKey(output: output, input: input, pressed: pressed,
                                      source: "kml/gx/\(id)")
            }
        } else {
            keyboardCoordinator?.installSkin(newSkinView)
            newSkinView.controlCover = controlCover
        }
        defaultFace?.placeIndicators(in: nil)
        defaultFace?.removeFromSuperview()
        defaultFace = nil
        view.layer?.backgroundColor = NSColor.black.cgColor
        view.window?.isOpaque = true
        newSkinView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(newSkinView)
        NSLayoutConstraint.activate([
            newSkinView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            newSkinView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            newSkinView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            newSkinView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        view.window?.makeFirstResponder(newSkinView)
    }

    func startSession() {
        session.start { [weak self] runtime in
            guard let self else { return }
            onRuntimeStatus?(runtime)
            if runtime.failureCode != nil { cancelKeyboardInput() }
            if let pixels = runtime.lcdPixels {
                if let skinView {
                    skinView.updateLCD(
                        pixels: pixels,
                        contrast: runtime.lcdContrast
                    )
                    for id in 1...6 {
                        skinView.setAnnunciator(
                            id,
                            on: runtime.annunciators & (1 << UInt8(id - 1)) != 0
                        )
                    }
                } else {
                    lcdView.update(pixels: pixels)
                    defaultFace?.indicators.update(runtime.annunciators)
                }
            }
            status = .running(runtime)
        }
    }

    @objc private func refreshStatus() {
        var tooltip: String?
        let message: String
        switch status {
        case .waiting:
            message = L10n.calculator("status.chooseROM")
        case .loaded(let result):
            let bytes = result.packedBytes.formatted()
            let nibbles = (result.packedBytes * 2).formatted()
            switch result.memory {
            case .fresh: message = L10n.calculator("status.fresh", bytes, nibbles)
            case .restored: message = L10n.calculator("status.restored", bytes, nibbles)
            case .reset: message = L10n.calculator("status.reset", bytes, nibbles)
            }
        case .running(let runtime):
            let pc = String(runtime.programCounter, radix: 16, uppercase: true)
            let state = runtime.localizedState
            tooltip = L10n.calculator("status.runtime", state, pc, runtime.cycles.formatted(),
                                      runtime.executedInstructions.formatted())
            if runtime.failureCode != nil || !runtime.lcdDisplayOn {
                message = state
            } else if let documentName {
                message = "\(documentName) · \(isGX ? "HP 48GX" : "HP 50g")"
            } else {
                message = isGX ? "HP 48GX" : ""
            }
        }
        statusLabel.toolTip = tooltip
        let visible = userInputLocked ? L10n.calculator("status.locked") : message
        if statusLabel.stringValue != visible { statusLabel.stringValue = visible }
    }

    func setSpeedMultiplier(_ multiplier: Double) {
        session.setSpeedMultiplier(multiplier)
    }

    func applyKeyboardConfiguration(_ configuration: KeyboardShortcutConfiguration) {
        _ = view
        keyboardCoordinator?.apply(configuration)
    }

    func cancelKeyboardInput() {
        qwertyPanel?.resetModifiers()
        if isGX {
            gxPanel?.cancelInput()
            skinView?.resetInput()
            session.cancelUserKeyboardInput()
        }
        keyboardCoordinator?.cancelInput()
    }

    func updateControl(_ phase: ForegroundControlPhase) {
        guard !isGX else { return }
        statusLabel.isHidden = phase != .idle
        controlCover.show(phase)
        updateKeyboardAvailability()
    }

    @objc private func handleControlUserInputLock(_ notification: Notification) {
        userInputLocked = notification.userInfo?["locked"] as? Bool ?? false
        updateKeyboardAvailability()
        refreshStatus()
    }

    var keyboardInterfaceDescription: String {
        keyboardCoordinator?.interfaceDescription ?? L10n.calculator(isGX ? "keyboard.gx" : "keyboard.default")
    }

    /// Forward external AI/MCP presses and releases to the coordinator to highlight on-screen keys.
    @objc private func handleControlKeyVisualState(_ notification: Notification) {
        if let clearAll = notification.userInfo?["clearAll"] as? Bool, clearAll {
            keyboardCoordinator?.clearAIVisual()
            return
        }
        guard let key = notification.userInfo?["key"] as? HP50gKey,
              let pressed = notification.userInfo?["pressed"] as? Bool else { return }
        keyboardCoordinator?.setAIKeyVisual(key, pressed: pressed)
    }

    func debugHostKeyDown(_ stroke: HostKeyStroke) { keyboardCoordinator?.debugKeyDown(stroke) }
    func debugHostKeyUp(_ code: UInt16) { keyboardCoordinator?.debugKeyUp(code) }
    func debugHostModifiers(_ modifiers: HostKeyModifiers) { keyboardCoordinator?.debugModifiers(modifiers) }

    func setAudioVolume(_ volume: Float) {
        session.setAudioVolume(volume)
    }

    func setAudioEnabled(_ enabled: Bool) {
        session.setAudioEnabled(enabled)
    }

    func enqueueDebugKeyTap(_ key: HP50gKey) -> UInt64 {
        session.enqueueKeyTap(key, holdMilliseconds: 60)
    }

    func takeDebugKeyTapResult(_ identifier: UInt64) -> Bool? {
        session.takeKeyTapResult(identifier)
    }
}

extension EmulatorRuntimeStatus {
    var localizedState: String {
        if let failureCode { return L10n.calculator("status.failure", String(failureCode)) }
        if !lcdDisplayOn { return L10n.calculator("status.off") }
        return shutdown ? L10n.calculator("status.sleeping") : L10n.calculator("status.running")
    }
}

/// Localize recognized errors at the AppKit boundary while preserving source paths, line numbers, and protocol error codes.
enum CalculatorErrorMessage {
    @MainActor static func alert(for error: Error) -> NSAlert {
        let alert = NSAlert()
        alert.messageText = describe(error)
        alert.addButton(withTitle: L10n.calculator("action.ok"))
        return alert
    }

    static func describe(_ error: Error) -> String {
        switch error {
        case let error as CalculatorDocument.DocumentError:
            switch error {
            case .unsupportedVersion: return L10n.calculator("document.version")
            case .incompatibleROM: return L10n.calculator("document.invalidROM")
            default: return L10n.calculator("document.damaged")
            }
        case let error as CalculatorDocumentCoordinator.DocumentIssue:
            return error.localizedDescription
        case is MachineStateStore.StoreError:
            return L10n.calculator("error.savedState")
        case let error as CalculatorROM.DetectionError:
            switch error {
            case .unrecognized: return L10n.calculator("error.unknownROM")
            case .ambiguous: return L10n.calculator("error.ambiguousROM")
            case .modelMismatch: return L10n.calculator("error.modelMismatch")
            }
        case let error as EmulatorSession.ReplacementError:
            switch error {
            case .snapshotUnavailable: return L10n.calculator("error.snapshot")
            case .invalidSavedState: return L10n.calculator("error.savedState")
            case .rollbackFailed: return L10n.calculator("error.rollback")
            }
        case let error as CalculatorFile.FileError:
            switch error {
            case .unsupportedKML(let model, let calculatorClass):
                guard let model else { return L10n.calculator("error.noModel") }
                return L10n.calculator("error.unsupported", String(model), String(calculatorClass ?? 0))
            case .invalidPlatform(let platform): return L10n.calculator("error.hardware", platform)
            case .invalidBackground: return L10n.calculator("error.background")
            case .missingROM: return L10n.calculator("error.noROM")
            }
        case SkinViewError.missingBitmap(let path):
            guard let path else { return L10n.calculator("error.noBitmap") }
            return L10n.calculator("error.bitmap", path)
        case let error as EmulatorSession.ROMSizeError:
            return L10n.calculator("error.romSize", error.expectedBytes.formatted())
        case let error as EmulatorSession.SessionError:
            switch error {
            case .legacyCoreFailure(let status): return L10n.calculator("error.core", String(status.rawValue))
            case .invalidROMNibble: return L10n.calculator("error.size")
            case .noROMLoaded: return L10n.calculator("error.reset")
            case .printerDataUnavailable: return L10n.calculator("error.printer")
            }
        case let error as Emu48KMLParserError:
            switch error {
            case .unreadableFile(let path): return L10n.calculator("error.unreadable", path)
            case .invalidEncoding(let path): return L10n.calculator("error.encoding", path)
            case .unterminatedString(let path, let line):
                return L10n.calculator("error.unterminated", path, String(line))
            case .unknownToken(let token, let path, let line):
                return L10n.calculator("error.token", token, path, String(line))
            case .invalidParameters(let token, let path, let line):
                return L10n.calculator("error.parameters", token, path, String(line))
            case .unexpectedEnd(let path, let line):
                return L10n.calculator("error.unexpectedEnd", path, String(line))
            case .missingEnd(let path, let line):
                return L10n.calculator("error.missingEnd", path, String(line))
            case .recursiveInclude(let path): return L10n.calculator("error.include", path)
            case .invalidStructure(let path, let line):
                return L10n.calculator("error.structure", path, String(line))
            }
        default:
            if let fileError = error as? CocoaError, let path = fileError.filePath {
                switch fileError.code {
                case .fileNoSuchFile, .fileReadNoSuchFile: return L10n.calculator("error.missingFile", path)
                case .fileReadNoPermission, .fileWriteNoPermission: return L10n.calculator("error.denied", path)
                default: break
                }
            }
            let nsError = error as NSError
            return L10n.calculator("error.other", nsError.domain, String(nsError.code))
        }
    }
}
