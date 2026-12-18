import AppKit
import Mac50gHost

@MainActor
final class CalculatorViewController: NSViewController {
    private let session: EmulatorSession
    private let lcdView: LCDView
    private let keyboardPanel = HP50gKeyboardPanel()
    private let statusLabel = NSTextField(labelWithString: "")
    private let inputLockStatus = "AI 正在操作 · 普通键盘输入已锁定"
    private var userInputLocked = false
    private var statusBeforeInputLock: String?
    private var defaultStack: NSStackView?
    private var annunciatorLabels: [NSTextField] = []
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
        let lcdGeometry = LCDBezelGeometry.hp50g
        let lcdBezelInset = CGFloat(lcdGeometry.bezelInset)
        let rootView = CalculatorKeyboardView()
        rootView.onKeyChange = { [weak self] key, pressed in
            self?.session.setKey(key, pressed: pressed)
        }
        keyboardPanel.onKeyChange = { [weak rootView] key, pressed in
            rootView?.setScreenKey(key, pressed: pressed)
        }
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

        let annunciatorSymbols = ["⇦", "⇨", "α", "●", "◈", "⇅"]
        let annunciatorRow = NSStackView(views: annunciatorSymbols.map { symbol in
            let label = NSTextField(labelWithString: symbol)
            label.font = .systemFont(ofSize: 18, weight: .medium)
            label.textColor = .tertiaryLabelColor
            label.alignment = .center
            annunciatorLabels.append(label)
            return label
        })
        annunciatorRow.orientation = .horizontal
        annunciatorRow.distribution = .fillEqually
        annunciatorRow.spacing = 4

        let lcdBezel = NSBox()
        lcdBezel.boxType = .custom
        lcdBezel.cornerRadius = 8
        lcdBezel.borderWidth = 4
        lcdBezel.borderColor = NSColor(calibratedWhite: 0.08, alpha: 1)
        lcdBezel.fillColor = NSColor(calibratedWhite: 0.10, alpha: 1)
        lcdBezel.contentViewMargins = NSSize(
            width: lcdBezelInset,
            height: lcdBezelInset
        )
        lcdBezel.addSubview(lcdView)

        statusLabel.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        statusLabel.textColor = NSColor(white: 0.82, alpha: 1)
        statusLabel.maximumNumberOfLines = 3
        statusLabel.lineBreakMode = .byWordWrapping
        statusLabel.stringValue = "No ROM loaded · choose the local HP 50g ROM to start"

        let stack = NSStackView(views: [
            annunciatorRow,
            lcdBezel,
            keyboardPanel,
            statusLabel
        ])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        defaultStack = stack

        annunciatorRow.translatesAutoresizingMaskIntoConstraints = false
        lcdView.translatesAutoresizingMaskIntoConstraints = false
        lcdBezel.translatesAutoresizingMaskIntoConstraints = false
        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        keyboardPanel.translatesAutoresizingMaskIntoConstraints = false

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: view.topAnchor),

            annunciatorRow.widthAnchor.constraint(equalTo: stack.widthAnchor),
            lcdBezel.widthAnchor.constraint(equalTo: stack.widthAnchor),
            lcdBezel.heightAnchor.constraint(
                equalTo: lcdBezel.widthAnchor,
                multiplier: CGFloat(lcdGeometry.outerHeightMultiplier),
                constant: CGFloat(lcdGeometry.outerHeightConstant)
            ),
            lcdView.leadingAnchor.constraint(
                equalTo: lcdBezel.leadingAnchor,
                constant: lcdBezelInset
            ),
            lcdView.trailingAnchor.constraint(
                equalTo: lcdBezel.trailingAnchor,
                constant: -lcdBezelInset
            ),
            lcdView.topAnchor.constraint(
                equalTo: lcdBezel.topAnchor,
                constant: lcdBezelInset
            ),
            lcdView.bottomAnchor.constraint(
                equalTo: lcdBezel.bottomAnchor,
                constant: -lcdBezelInset
            ),

            keyboardPanel.widthAnchor.constraint(equalTo: stack.widthAnchor),
            keyboardPanel.heightAnchor.constraint(equalToConstant: 520),
            statusLabel.widthAnchor.constraint(equalTo: stack.widthAnchor)
        ])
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
        panel.title = "Choose an HP 50g-compatible ROM"
        panel.prompt = "Load ROM"
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = []

        guard panel.runModal() == .OK, let url = panel.url else { return }
        loadROM(at: url)
    }

    func chooseAndLoadKML() {
        let panel = NSOpenPanel()
        panel.title = "Choose an Emu48 KML skin"
        panel.prompt = "Load Skin"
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
            statusLabel.stringValue = try session.loadKMLROM(
                at: romURL,
                patches: skin.patchURLs
            )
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
            statusLabel.stringValue = try session.loadROM(at: url)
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
            statusLabel.stringValue = try session.resetMachineMemory()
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
        defaultStack?.removeFromSuperview()
        defaultStack = nil
        view.layer?.backgroundColor = NSColor.black.cgColor
        view.window?.isOpaque = true
        newSkinView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(newSkinView)
        NSLayoutConstraint.activate([
            newSkinView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            newSkinView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            newSkinView.topAnchor.constraint(equalTo: view.topAnchor),
            newSkinView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        view.window?.makeFirstResponder(newSkinView)
    }

    private func startSession() {
        session.start { [weak self] runtime in
            guard let self else { return }
            onRuntimeStatus?(runtime)
            let pc = String(runtime.programCounter, radix: 16, uppercase: true)
            let state: String
            if let failureCode = runtime.failureCode {
                cancelKeyboardInput()
                state = "CORE FAILED (\(failureCode))"
            } else if !runtime.lcdDisplayOn {
                state = "POWER OFF"
            } else if runtime.shutdown {
                state = "SLEEPING"
            } else {
                state = "CORE RUNNING"
            }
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
                    for id in 1...6 {
                        let on = runtime.annunciators & (1 << UInt8(id - 1)) != 0
                        annunciatorLabels[id - 1].textColor = on ? .white : .tertiaryLabelColor
                    }
                }
            }
            if userInputLocked {
                statusLabel.stringValue = inputLockStatus
            } else {
                statusLabel.stringValue =
                    "Emu48 \(state) · PC 0x\(pc) · \(runtime.cycles) cycles\n" +
                    "\(runtime.executedInstructions) instructions · keyboard active · LCD active"
            }
        }
    }

    private func present(error: Error) {
        statusLabel.stringValue = error.localizedDescription
        let alert = NSAlert(error: error)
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
        let locked = notification.userInfo?["locked"] as? Bool ?? false
        if locked {
            if !userInputLocked {
                statusBeforeInputLock = statusLabel.stringValue
            }
            userInputLocked = true
            statusLabel.stringValue = inputLockStatus
        } else {
            userInputLocked = false
            if let statusBeforeInputLock {
                statusLabel.stringValue = statusBeforeInputLock
            }
            self.statusBeforeInputLock = nil
        }
    }
    var keyboardInterfaceDescription: String {
        keyboardCoordinator?.interfaceDescription ?? "Default HP 50g keyboard"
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

private enum KMLLoadError: LocalizedError {
    case unsupportedModel(Character?)
    case invalidBackground
    case missingROM

    var errorDescription: String? {
        switch self {
        case .unsupportedModel(let model):
            return "This build currently runs HP 50g/Q ROMs only; the KML model is \(model.map(String.init) ?? "unspecified")."
        case .invalidBackground:
            return "The KML Background block must declare a non-zero Size."
        case .missingROM:
            return "The KML Global block does not declare a Rom file."
        }
    }
}
