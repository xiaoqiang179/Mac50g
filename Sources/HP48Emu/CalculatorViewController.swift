import AppKit

@MainActor
final class CalculatorViewController: NSViewController {
    private let session = EmulatorSession()
    private let lcdView: LCDView
    private let keyboardPanel = HP50gKeyboardPanel()
    private let statusLabel = NSTextField(labelWithString: "")
    private let openROMButton = NSButton(
        title: "Open HP 50g ROM…",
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

        let stack = NSStackView(views: [
            modelLabel,
            phaseLabel,
            lcdBezel,
            keyboardPanel,
            statusLabel,
            openROMButton
        ])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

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

    @objc private func openROM(_ sender: Any?) {
        chooseAndLoadROM()
    }

    func loadROM(at url: URL) {
        do {
            statusLabel.stringValue = try session.loadROM(at: url)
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
                    lcdView.update(pixels: pixels)
                }
                statusLabel.stringValue =
                    "Emu48 \(state) · PC 0x\(pc) · \(runtime.cycles) cycles\n" +
                    "\(runtime.executedInstructions) instructions · keyboard active · LCD active"
            }
        } catch {
            statusLabel.stringValue = error.localizedDescription
            NSSound.beep()
        }
    }

    func stopEmulation() {
        session.stop()
    }
}
