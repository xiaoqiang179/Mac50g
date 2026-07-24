import AppKit

/// General preferences tab: emulation speed &amp; auto-save.
@MainActor
final class GeneralPreferencesViewController: NSViewController {
    private let speedSlider = NSSlider(
        value: AppSettings.shared.speedMultiplier,
        minValue: 0.5,
        maxValue: 20,
        target: nil,
        action: nil
    )
    private let speedField = NSTextField()
    private let autoSaveCheckbox = NSButton(
        checkboxWithTitle: "Automatically save machine state on exit",
        target: nil,
        action: nil
    )

    init() {
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func loadView() {
        view = NSView(frame: NSRect(x: 0, y: 0, width: 500, height: 320))
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        buildUI()
        loadSettings()
    }

    // MARK: - UI

    private func buildUI() {
        // -- Speed section --
        let speedTitle = NSTextField(labelWithString: "Emulation Speed")
        speedTitle.font = .systemFont(ofSize: 14, weight: .semibold)

        let slowLabel = NSTextField(labelWithString: "0.5×")
        slowLabel.font = .systemFont(ofSize: 11)
        slowLabel.alignment = .left

        let fastLabel = NSTextField(labelWithString: "20×")
        fastLabel.font = .systemFont(ofSize: 11)
        fastLabel.alignment = .right

        speedSlider.minValue = 0.5
        speedSlider.maxValue = 20
        speedSlider.doubleValue = AppSettings.shared.speedMultiplier
        speedSlider.target = self
        speedSlider.action = #selector(speedSliderChanged(_:))

        speedField.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
        speedField.alignment = .center
        speedField.isEditable = true
        speedField.isSelectable = true
        speedField.placeholderString = "1.0"
        speedField.stringValue = String(format: "%.1f", speedSlider.doubleValue)
        speedField.target = self
        speedField.action = #selector(speedFieldChanged(_:))

        let speedRow = NSStackView(views: [
            slowLabel,
            speedSlider,
            fastLabel,
            speedField
        ])
        speedRow.orientation = .horizontal
        speedRow.spacing = 8
        speedRow.setCustomSpacing(4, after: speedSlider)

        // -- Auto-save section --
        let filesTitle = NSTextField(labelWithString: "State Persistence")
        filesTitle.font = .systemFont(ofSize: 14, weight: .semibold)

        autoSaveCheckbox.state = AppSettings.shared.autoSaveState ? .on : .off
        autoSaveCheckbox.target = self
        autoSaveCheckbox.action = #selector(autoSaveChanged(_:))

        // -- Layout --
        let stack = NSStackView(views: [
            speedTitle,
            speedRow,
            NSBox.horizontalSeparator(),
            filesTitle,
            autoSaveCheckbox,
            NSView() // spacer
        ])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.setHuggingPriority(.defaultHigh, for: .vertical)

        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 24),
            speedSlider.widthAnchor.constraint(greaterThanOrEqualToConstant: 200),
            speedField.widthAnchor.constraint(equalToConstant: 60),
        ])
    }

    // MARK: - Load / apply

    private func loadSettings() {
        let settings = AppSettings.shared
        speedSlider.doubleValue = settings.speedMultiplier
        speedField.stringValue = String(format: "%.1f", settings.speedMultiplier)
        autoSaveCheckbox.state = settings.autoSaveState ? .on : .off
    }

    // MARK: - Actions

    @objc private func speedSliderChanged(_ sender: NSSlider) {
        let value = round(sender.doubleValue * 10) / 10
        speedField.stringValue = String(format: "%.1f", value)
        AppSettings.shared.speedMultiplier = value
    }

    @objc private func speedFieldChanged(_ sender: NSTextField) {
        guard let value = Double(sender.stringValue.trimmingCharacters(
            in: .whitespaces
        )), value >= 0.1 else {
            // Reset to current slider value on invalid input
            sender.stringValue = String(format: "%.1f", speedSlider.doubleValue)
            return
        }
        let clamped = min(max(value, 0.5), 20)
        speedSlider.doubleValue = clamped
        AppSettings.shared.speedMultiplier = clamped
    }

    @objc private func autoSaveChanged(_ sender: NSButton) {
        AppSettings.shared.autoSaveState = (sender.state == .on)
    }
}

private extension NSBox {
    static func horizontalSeparator() -> NSBox {
        let box = NSBox()
        box.boxType = .separator
        return box
    }
}
