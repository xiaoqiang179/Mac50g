import AppKit

/// Audio preferences tab: volume &amp; mute.
@MainActor
final class AudioPreferencesViewController: NSViewController {
    private let volumeSlider = NSSlider(
        value: Double(AppSettings.shared.audioVolume),
        minValue: 0,
        maxValue: 100,
        target: nil,
        action: nil
    )
    private let volumeLabel = NSTextField(labelWithString: "0%")
    private let muteCheckbox = NSButton(
        checkboxWithTitle: "Mute audio output",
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
        let title = NSTextField(labelWithString: "Beeper Audio")
        title.font = .systemFont(ofSize: 14, weight: .semibold)

        let quietImage = NSImageView(image: NSImage(
            systemSymbolName: "speaker.wave.1",
            accessibilityDescription: "Quiet"
        )!)
        quietImage.contentTintColor = .secondaryLabelColor

        let loudImage = NSImageView(image: NSImage(
            systemSymbolName: "speaker.wave.3",
            accessibilityDescription: "Loud"
        )!)
        loudImage.contentTintColor = .secondaryLabelColor

        volumeSlider.minValue = 0
        volumeSlider.maxValue = 100
        volumeSlider.integerValue = Int(AppSettings.shared.audioVolume * 100)
        volumeSlider.target = self
        volumeSlider.action = #selector(volumeSliderChanged(_:))

        volumeLabel.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
        volumeLabel.alignment = .center
        volumeLabel.stringValue = "\(volumeSlider.integerValue)%"

        let volumeRow = NSStackView(views: [
            quietImage,
            volumeSlider,
            loudImage,
            volumeLabel
        ])
        volumeRow.orientation = .horizontal
        volumeRow.spacing = 8
        volumeRow.setCustomSpacing(4, after: volumeSlider)

        muteCheckbox.state = AppSettings.shared.audioEnabled ? .off : .on
        muteCheckbox.target = self
        muteCheckbox.action = #selector(muteChanged(_:))

        let stack = NSStackView(views: [
            title,
            volumeRow,
            muteCheckbox,
            NSView() // spacer
        ])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 10
        stack.translatesAutoresizingMaskIntoConstraints = false

        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 24),
            volumeSlider.widthAnchor.constraint(greaterThanOrEqualToConstant: 200),
            volumeLabel.widthAnchor.constraint(equalToConstant: 44),
        ])
    }

    // MARK: - Load

    private func loadSettings() {
        let settings = AppSettings.shared
        volumeSlider.integerValue = Int(settings.audioVolume * 100)
        volumeLabel.stringValue = "\(volumeSlider.integerValue)%"
        muteCheckbox.state = settings.audioEnabled ? .off : .on
    }

    // MARK: - Actions

    @objc private func volumeSliderChanged(_ sender: NSSlider) {
        let value = sender.integerValue
        volumeLabel.stringValue = "\(value)%"
        let amplitude = Float(value) / 100
        AppSettings.shared.audioVolume = amplitude
    }

    @objc private func muteChanged(_ sender: NSButton) {
        let enabled = (sender.state != .on)
        AppSettings.shared.audioEnabled = enabled
    }
}
