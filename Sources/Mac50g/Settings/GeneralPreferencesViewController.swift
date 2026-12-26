import AppKit
import Mac50gL10n

/// General settings for language, emulation speed, and autosaving when closing or switching calculators.
@MainActor
final class GeneralPreferencesViewController: NSViewController {
    private let languageLabel = NSTextField(labelWithString: "")
    private let languagePopup = NSPopUpButton(frame: .zero, pullsDown: false)
    private let speedTitle = NSTextField(labelWithString: "")
    private let filesTitle = NSTextField(labelWithString: "")
    private let speedSlider = NSSlider(
        value: AppSettings.shared.speedMultiplier,
        minValue: 0.5,
        maxValue: 20,
        target: nil,
        action: nil
    )
    private let speedField = NSTextField()
    private let autoSaveCheckbox = NSButton(
        checkboxWithTitle: "",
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
        refreshLanguage()
        loadSettings()
    }

    // MARK: - UI

    func refreshLanguage() {
        languageLabel.stringValue = L10n.settings("general.language")
        languagePopup.setAccessibilityLabel(languageLabel.stringValue)
        languagePopup.removeAllItems()
        for preference in LanguagePreference.allCases {
            let title = switch preference {
            case .system: L10n.settings("language.system")
            case .simplifiedChinese: L10n.settings("language.simplifiedChinese")
            case .english: L10n.settings("language.english")
            }
            languagePopup.addItem(withTitle: title)
            languagePopup.lastItem?.representedObject = preference.rawValue
        }
        languagePopup.selectItem(at: languagePopup.indexOfItem(withRepresentedObject: L10n.preference.rawValue))
        speedTitle.stringValue = L10n.settings("general.speed")
        speedSlider.setAccessibilityLabel(speedTitle.stringValue)
        speedField.setAccessibilityLabel(speedTitle.stringValue)
        filesTitle.stringValue = L10n.settings("general.state")
        autoSaveCheckbox.title = L10n.settings("general.autosave")
    }

    @objc private func languageChanged(_ sender: NSPopUpButton) {
        guard let value = sender.selectedItem?.representedObject as? String,
              let preference = LanguagePreference(rawValue: value) else { return }
        L10n.preference = preference
    }

    private func buildUI() {
        languageLabel.font = .systemFont(ofSize: 14, weight: .semibold)
        languagePopup.identifier = NSUserInterfaceItemIdentifier("settings.language")
        languagePopup.target = self
        languagePopup.action = #selector(languageChanged(_:))
        let languageRow = NSStackView(views: [languageLabel, languagePopup])
        languageRow.spacing = 12

        // -- Speed section --
        speedTitle.font = .systemFont(ofSize: 14, weight: .semibold)

        let slowLabel = NSTextField(labelWithString: Self.speedText(0.5) + "×")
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
        speedField.placeholderString = Self.speedText(1)
        speedField.stringValue = Self.speedText(speedSlider.doubleValue)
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
        filesTitle.font = .systemFont(ofSize: 14, weight: .semibold)

        autoSaveCheckbox.state = AppSettings.shared.autoSaveState ? .on : .off
        autoSaveCheckbox.target = self
        autoSaveCheckbox.action = #selector(autoSaveChanged(_:))

        // -- Layout --
        let stack = NSStackView(views: [
            languageRow,
            NSBox.horizontalSeparator(),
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

    private static func speedText(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(1)))
    }

    private func loadSettings() {
        let settings = AppSettings.shared
        speedSlider.doubleValue = settings.speedMultiplier
        speedField.stringValue = Self.speedText(settings.speedMultiplier)
        autoSaveCheckbox.state = settings.autoSaveState ? .on : .off
    }

    // MARK: - Actions

    @objc private func speedSliderChanged(_ sender: NSSlider) {
        let value = round(sender.doubleValue * 10) / 10
        speedField.stringValue = Self.speedText(value)
        AppSettings.shared.speedMultiplier = value
    }

    @objc private func speedFieldChanged(_ sender: NSTextField) {
        let input = sender.stringValue.trimmingCharacters(in: .whitespaces)
        guard let value = try? Double(input, format: .number.grouping(.never), lenient: false),
              value.isFinite, value >= 0.1 else {
            // Reset to current slider value on invalid input
            sender.stringValue = Self.speedText(speedSlider.doubleValue)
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
