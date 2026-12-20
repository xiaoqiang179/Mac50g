import AppKit
import Mac50gL10n
import Mac50gHost

@MainActor
final class CalculatorViewController: NSViewController {
    private let session: EmulatorSession
    private let lcdView: LCDView
    private let keyboardPanel = HP50gKeyboardPanel()
    private let statusLabel = NSTextField(labelWithString: "")
    private enum Status {
        case waiting
        case loaded(EmulatorSession.ROMLoadResult)
        case running(EmulatorRuntimeStatus)
        case failed(Error)
    }
    private var status: Status = .waiting {
        didSet { refreshStatus() }
    }
    private var userInputLocked = false
    private var defaultFace: CalculatorFaceView?
    private var skinView: Emu48KMLSkinView?
    private var keyboardCoordinator: CalculatorKeyboardCoordinator?
    var onSkinChange: ((Emu48KMLSize, String) -> Void)?
    var onRuntimeStatus: ((EmulatorRuntimeStatus) -> Void)?

    init(session: EmulatorSession) {
        self.session = session
        lcdView = LCDView(pixelWidth: 131, pixelHeight: 80)

        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func loadView() {
        let rootView = CalculatorKeyboardView()
        rootView.wantsLayer = true
        rootView.layer?.backgroundColor = NSColor(calibratedWhite: 0.20, alpha: 1).cgColor
        view = rootView
        keyboardCoordinator = CalculatorKeyboardCoordinator(session: session, rootView: rootView,
                                                            panel: keyboardPanel)
        keyboardCoordinator?.apply(AppSettings.shared.keyboardConfiguration)
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleControlKeyVisualState(_:)),
            name: .mac50gControlKeyVisualState,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleControlUserInputLock(_:)),
            name: .mac50gControlUserInputLock,
            object: nil
        )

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
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        focusKeyboard()
    }

    func focusKeyboard() {
        view.window?.makeFirstResponder(skinView ?? view)
    }

    func chooseAndLoadROM() {
        let panel = NSOpenPanel()
        panel.title = L10n.calculator("rom.choose")
        panel.prompt = L10n.calculator("rom.load")
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = []

        guard panel.runModal() == .OK, let url = panel.url else { return }
        loadROM(at: url)
    }

    func chooseAndLoadKML() {
        let panel = NSOpenPanel()
        panel.title = L10n.calculator("kml.choose")
        panel.prompt = L10n.calculator("kml.load")
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = []

        guard panel.runModal() == .OK, let url = panel.url else { return }
        loadKML(at: url)
    }

    func loadKML(at url: URL) {
        do {
            let skin = try Emu48KMLParser().parse(url: url)
            guard skin.model == "Q" else {
                throw KMLLoadError.unsupportedModel(skin.model)
            }
            guard skin.background.size.width > 0, skin.background.size.height > 0 else {
                throw KMLLoadError.invalidBackground
            }
            guard let romURL = skin.romURL else {
                throw KMLLoadError.missingROM
            }
            let newSkinView = try Emu48KMLSkinView(skin: skin)
            newSkinView.peekMemory = { [weak self] address in
                self?.session.peekMemory(at: address) ?? 0
            }

            cancelKeyboardInput()
            status = .loaded(try session.loadKMLROM(at: romURL, patches: skin.patchURLs))
            installSkinView(newSkinView)
            startSession()
            let title = skin.title ?? url.deletingPathExtension().lastPathComponent
            onSkinChange?(skin.preferredSize, title)
        } catch {
            present(error: error)
        }
    }

    func loadROM(at url: URL) {
        do {
            cancelKeyboardInput()
            status = .loaded(try session.loadROM(at: url))
            startSession()
        } catch {
            present(error: error)
        }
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
        keyboardCoordinator?.installSkin(newSkinView)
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

    private func startSession() {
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
            message = runtime.failureCode != nil || !runtime.lcdDisplayOn ? state : ""
        case .failed(let error):
            message = CalculatorErrorMessage.describe(error)
            tooltip = message
        }
        statusLabel.toolTip = tooltip
        let visible = userInputLocked ? L10n.calculator("status.locked") : message
        if statusLabel.stringValue != visible { statusLabel.stringValue = visible }
    }

    private func present(error: Error) {
        status = .failed(error)
        let alert = CalculatorErrorMessage.alert(for: error)
        if let window = view.window {
            alert.beginSheetModal(for: window)
        } else {
            alert.runModal()
        }
        NSSound.beep()
    }

    func setSpeedMultiplier(_ multiplier: Double) {
        session.setSpeedMultiplier(multiplier)
    }

    func applyKeyboardConfiguration(_ configuration: KeyboardShortcutConfiguration) {
        _ = view
        keyboardCoordinator?.apply(configuration)
    }

    func cancelKeyboardInput() { keyboardCoordinator?.cancelInput() }

    @objc private func handleControlUserInputLock(_ notification: Notification) {
        userInputLocked = notification.userInfo?["locked"] as? Bool ?? false
        refreshStatus()
    }

    var keyboardInterfaceDescription: String {
        keyboardCoordinator?.interfaceDescription ?? L10n.calculator("keyboard.default")
    }

    /// 外部控制（AI/MCP agent）按键的视觉反馈：把按下/释放转发给协调器，使屏幕按键高亮。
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

private enum KMLLoadError: Error {
    case unsupportedModel(Character?)
    case invalidBackground
    case missingROM
}

extension EmulatorRuntimeStatus {
    var localizedState: String {
        if let failureCode { return L10n.calculator("status.failure", String(failureCode)) }
        if !lcdDisplayOn { return L10n.calculator("status.off") }
        return shutdown ? L10n.calculator("status.sleeping") : L10n.calculator("status.running")
    }
}

/// 在 AppKit 边界翻译可识别的错误，保留源文件路径、行号和协议错误码。
enum CalculatorErrorMessage {
    @MainActor static func alert(for error: Error) -> NSAlert {
        let alert = NSAlert()
        alert.messageText = describe(error)
        alert.addButton(withTitle: L10n.calculator("action.ok"))
        return alert
    }

    static func describe(_ error: Error) -> String {
        switch error {
        case let error as KMLLoadError:
            switch error {
            case .unsupportedModel(let model):
                guard let model else { return L10n.calculator("error.noModel") }
                return L10n.calculator("error.unsupported", String(model))
            case .invalidBackground: return L10n.calculator("error.background")
            case .missingROM: return L10n.calculator("error.noROM")
            }
        case SkinViewError.missingBitmap(let path):
            guard let path else { return L10n.calculator("error.noBitmap") }
            return L10n.calculator("error.bitmap", path)
        case let error as EmulatorSession.SessionError:
            switch error {
            case .legacyCoreFailure(let status): return L10n.calculator("error.core", String(status.rawValue))
            case .emptyKMLROM: return L10n.calculator("error.empty")
            case .invalidKMLROMSize: return L10n.calculator("error.size")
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
