import AppKit
import HP48EmuHost

@MainActor
final class CalculatorViewController: NSViewController {
    private let session = EmulatorSession()
    private let lcdView: LCDView
    private let keyboardPanel = HP50gKeyboardPanel()
    private let statusLabel = NSTextField(labelWithString: "")
    private var defaultStack: NSStackView?
    private var skinView: Emu48KMLSkinView?
    var onSkinChange: ((Emu48KMLSize, String) -> Void)?
    private let openROMButton = NSButton(
        title: "Open HP 50g ROM…",
        target: nil,
        action: nil
    )
    private let openKMLButton = NSButton(
        title: "Open Emu48 KML Skin…",
        target: nil,
        action: nil
    )

    init() {
        lcdView = LCDView(pixelWidth: 131, pixelHeight: 80)

        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func loadView() {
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

        let modelLabel = NSTextField(labelWithString: "HP 50g")
        modelLabel.font = .systemFont(ofSize: 24, weight: .semibold)
        modelLabel.textColor = .white

        let phaseLabel = NSTextField(
            labelWithString: "Native AppKit host · Emu48 Saturn core"
        )
        phaseLabel.font = .systemFont(ofSize: 12, weight: .medium)
        phaseLabel.textColor = .secondaryLabelColor

        let lcdBezel = NSBox()
        lcdBezel.boxType = .custom
        lcdBezel.cornerRadius = 8
        lcdBezel.borderWidth = 4
        lcdBezel.borderColor = NSColor(calibratedWhite: 0.08, alpha: 1)
        lcdBezel.fillColor = NSColor(calibratedWhite: 0.10, alpha: 1)
        lcdBezel.contentViewMargins = NSSize(width: 12, height: 12)
        lcdBezel.addSubview(lcdView)

        statusLabel.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        statusLabel.textColor = .secondaryLabelColor
        statusLabel.maximumNumberOfLines = 3
        statusLabel.lineBreakMode = .byWordWrapping
        statusLabel.stringValue = "No ROM loaded · choose the local HP 50g ROM to start"

        openROMButton.bezelStyle = .rounded
        openROMButton.target = self
        openROMButton.action = #selector(openROM(_:))

        openKMLButton.bezelStyle = .rounded
        openKMLButton.target = self
        openKMLButton.action = #selector(openKML(_:))

        let stack = NSStackView(views: [
            modelLabel,
            phaseLabel,
            lcdBezel,
            keyboardPanel,
            statusLabel,
            openKMLButton,
            openROMButton
        ])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        defaultStack = stack

        lcdView.translatesAutoresizingMaskIntoConstraints = false
        lcdBezel.translatesAutoresizingMaskIntoConstraints = false
        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        keyboardPanel.translatesAutoresizingMaskIntoConstraints = false

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 28),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -28),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 20),

            lcdBezel.widthAnchor.constraint(lessThanOrEqualTo: stack.widthAnchor),
            lcdBezel.widthAnchor.constraint(equalToConstant: 380),
            lcdBezel.heightAnchor.constraint(equalTo: lcdBezel.widthAnchor, multiplier: 80.0 / 131.0),
            lcdView.leadingAnchor.constraint(equalTo: lcdBezel.leadingAnchor, constant: 12),
            lcdView.trailingAnchor.constraint(equalTo: lcdBezel.trailingAnchor, constant: -12),
            lcdView.topAnchor.constraint(equalTo: lcdBezel.topAnchor, constant: 12),
            lcdView.bottomAnchor.constraint(equalTo: lcdBezel.bottomAnchor, constant: -12),

            keyboardPanel.widthAnchor.constraint(equalTo: stack.widthAnchor),
            keyboardPanel.heightAnchor.constraint(equalToConstant: 454),
            statusLabel.widthAnchor.constraint(equalTo: stack.widthAnchor)
        ])
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        view.window?.makeFirstResponder(view)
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

    @objc private func openROM(_ sender: Any?) {
        chooseAndLoadROM()
    }

    @objc private func openKML(_ sender: Any?) {
        chooseAndLoadKML()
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
            newSkinView.onMatrixChange = { [weak self] output, input, pressed in
                self?.session.setMatrixKey(
                    output: output,
                    input: input,
                    pressed: pressed
                )
            }
            newSkinView.peekMemory = { [weak self] address in
                self?.session.peekMemory(at: address) ?? 0
            }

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
            statusLabel.stringValue = try session.loadROM(at: url)
            startSession()
        } catch {
            present(error: error)
        }
    }

    private func installSkinView(_ newSkinView: Emu48KMLSkinView) {
        skinView?.runtime.releaseAllButtons()
        skinView?.removeFromSuperview()
        skinView = newSkinView
        defaultStack?.removeFromSuperview()
        defaultStack = nil
        view.layer?.backgroundColor = NSColor.black.cgColor
        view.window?.isOpaque = true
        view.window?.backgroundColor = .black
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
            let pc = String(runtime.programCounter, radix: 16, uppercase: true)
            let state: String
            if let failureCode = runtime.failureCode {
                state = "CORE FAILED (\(failureCode))"
            } else if runtime.shutdown {
                state = "SHUTDOWN"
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
                }
            }
            statusLabel.stringValue =
                "Emu48 \(state) · PC 0x\(pc) · \(runtime.cycles) cycles\n" +
                "\(runtime.executedInstructions) instructions · keyboard active · LCD active"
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

    func stopEmulation() {
        session.stop()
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
