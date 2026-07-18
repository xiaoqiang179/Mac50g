import AppKit

@MainActor
final class CalculatorViewController: NSViewController {
    private let session: EmulatorSession?
    private let lcdView: LCDView
    private let statusLabel = NSTextField(labelWithString: "")
    private let openROMButton = NSButton(
        title: "Open HP 50g ROM…",
        target: nil,
        action: nil
    )

    init() {
        let createdSession = try? EmulatorSession()
        session = createdSession

        let width = Int(createdSession?.profile.lcdWidth ?? 131)
        let height = Int(createdSession?.profile.lcdHeight ?? 80)
        lcdView = LCDView(pixelWidth: width, pixelHeight: height)

        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func loadView() {
        let rootView = NSView()
        rootView.wantsLayer = true
        rootView.layer?.backgroundColor = NSColor(calibratedWhite: 0.20, alpha: 1).cgColor
        view = rootView

        let modelLabel = NSTextField(labelWithString: "HP 50g")
        modelLabel.font = .systemFont(ofSize: 24, weight: .semibold)
        modelLabel.textColor = .white

        let phaseLabel = NSTextField(
            labelWithString: "Phase 1 · AppKit host and ROM ingestion"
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
        statusLabel.stringValue = session == nil
            ? "Emulator core initialization failed"
            : "No ROM loaded · CPU execution is not implemented yet"

        openROMButton.bezelStyle = .rounded
        openROMButton.target = self
        openROMButton.action = #selector(openROM(_:))

        let stack = NSStackView(views: [
            modelLabel,
            phaseLabel,
            lcdBezel,
            statusLabel,
            openROMButton
        ])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        lcdView.translatesAutoresizingMaskIntoConstraints = false
        lcdBezel.translatesAutoresizingMaskIntoConstraints = false
        statusLabel.translatesAutoresizingMaskIntoConstraints = false

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 28),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -28),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 28),

            lcdBezel.widthAnchor.constraint(equalTo: stack.widthAnchor),
            lcdBezel.heightAnchor.constraint(equalTo: lcdBezel.widthAnchor, multiplier: 80.0 / 131.0),
            lcdView.leadingAnchor.constraint(equalTo: lcdBezel.leadingAnchor, constant: 12),
            lcdView.trailingAnchor.constraint(equalTo: lcdBezel.trailingAnchor, constant: -12),
            lcdView.topAnchor.constraint(equalTo: lcdBezel.topAnchor, constant: 12),
            lcdView.bottomAnchor.constraint(equalTo: lcdBezel.bottomAnchor, constant: -12),

            statusLabel.widthAnchor.constraint(equalTo: stack.widthAnchor)
        ])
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

    private func loadROM(at url: URL) {
        guard let session else {
            statusLabel.stringValue = "Emulator core is unavailable"
            return
        }

        do {
            statusLabel.stringValue = try session.loadROM(at: url)
            lcdView.update(pixels: session.copyLCDPixels())
        } catch {
            statusLabel.stringValue = error.localizedDescription
            NSSound.beep()
        }
    }
}
