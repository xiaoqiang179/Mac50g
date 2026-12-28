import AppKit
import Mac50gHost
import Mac50gL10n

@MainActor
final class PrinterPreferencesViewController: NSViewController {
    private static let presets: [(key: String, color: PrinterPaperColor)] = [
        ("printer.green", .classic), ("printer.white", .init(rgb: 0xffffff)),
        ("printer.yellow", .init(rgb: 0xffefad)), ("printer.blue", .init(rgb: 0xcce5f6)),
        ("printer.pink", .init(rgb: 0xf7d2d9)),
    ]

    private let settings: AppSettings
    private let colorTitle = NSTextField(labelWithString: "")
    private let colorHelp = NSTextField(labelWithString: "")
    private let buttons = presets.map { _ in NSButton() }
    private let custom = NSColorWell()
    private let customLabel = NSTextField(labelWithString: "")
    private let preview = PrinterPaperSample()
    private let modeTitle = NSTextField(labelWithString: "")
    private let mode = NSSegmentedControl(labels: ["", ""], trackingMode: .selectOne, target: nil, action: nil)
    private let lineNumbers = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private let follow = NSButton(checkboxWithTitle: "", target: nil, action: nil)

    init(settings: AppSettings = .shared) {
        self.settings = settings
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func loadView() {
        view = NSView(frame: NSRect(x: 0, y: 0, width: 500, height: 320))
        colorTitle.font = .systemFont(ofSize: 14, weight: .semibold)
        colorHelp.font = .systemFont(ofSize: 12)
        colorHelp.textColor = .secondaryLabelColor
        let heading = NSStackView(views: [colorTitle, NSView(), colorHelp])
        let palette = makePalette()
        let divider = NSBox()
        divider.boxType = .separator
        modeTitle.font = colorTitle.font
        mode.target = self
        mode.action = #selector(changeDisplayMode)
        let display = NSStackView(views: [modeTitle, NSView(), mode])
        follow.identifier = .init("settings.printer.follow")
        follow.target = self
        follow.action = #selector(changeFollow)
        lineNumbers.identifier = .init("settings.printer.lineNumbers")
        lineNumbers.target = self
        lineNumbers.action = #selector(changeLineNumbers)

        let stack = NSStackView(views: [heading, palette, preview, divider, display, follow, lineNumbers])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 12
        stack.setCustomSpacing(18, after: preview)
        stack.setCustomSpacing(16, after: divider)
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: view.topAnchor, constant: 24),
            preview.heightAnchor.constraint(equalToConstant: 44),
            mode.widthAnchor.constraint(equalToConstant: 156),
        ])
        for row in [heading, palette, preview, divider, display] {
            row.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }
        refreshLanguage()
        refreshSettings()
        NotificationCenter.default.addObserver(self, selector: #selector(refreshSettings),
            name: AppSettings.printerDidChangeNotification, object: settings)
    }

    override func viewWillDisappear() {
        // The system color panel can outlive this tab.
        custom.deactivate()
        super.viewWillDisappear()
    }

    private func makePalette() -> NSStackView {
        for (index, button) in buttons.enumerated() {
            let preset = Self.presets[index]
            button.identifier = .init("settings." + preset.key)
            button.tag = index
            button.setButtonType(.toggle)
            button.isBordered = false
            button.imagePosition = .imageAbove
            button.font = .systemFont(ofSize: 12)
            button.image = Self.swatch(preset.color, selected: false)
            button.alternateImage = Self.swatch(preset.color, selected: true)
            button.target = self
            button.action = #selector(choosePreset(_:))
        }
        custom.colorWellStyle = .expanded
        custom.isContinuous = true
        if #available(macOS 14.0, *) { custom.supportsAlpha = false }
        custom.target = self
        custom.action = #selector(changeColor)
        customLabel.font = .systemFont(ofSize: 12)
        let picker = NSStackView(views: [custom, customLabel])
        picker.orientation = .vertical
        picker.spacing = 5
        custom.widthAnchor.constraint(equalToConstant: 62).isActive = true
        custom.heightAnchor.constraint(equalToConstant: 30).isActive = true
        let palette = NSStackView(views: buttons + [picker])
        palette.distribution = .fillEqually
        return palette
    }

    private static func swatch(_ color: PrinterPaperColor, selected: Bool) -> NSImage {
        NSImage(size: NSSize(width: 38, height: 38), flipped: false) { rect in
            let circle = NSBezierPath(ovalIn: rect.insetBy(dx: 5, dy: 5))
            color.background.setFill()
            circle.fill()
            NSColor.black.withAlphaComponent(0.18).setStroke()
            circle.stroke()
            if selected {
                let ring = NSBezierPath(ovalIn: rect.insetBy(dx: 1.5, dy: 1.5))
                ring.lineWidth = 2
                NSColor.controlAccentColor.setStroke()
                ring.stroke()
            }
            return true
        }
    }

    func refreshLanguage() {
        colorTitle.stringValue = L10n.settings("printer.color")
        colorHelp.stringValue = L10n.settings("printer.color.help")
        for (button, preset) in zip(buttons, Self.presets) {
            button.title = L10n.settings(preset.key)
        }
        customLabel.stringValue = L10n.settings("printer.custom")
        custom.setAccessibilityLabel(customLabel.stringValue)
        modeTitle.stringValue = L10n.settings("printer.mode")
        mode.setAccessibilityLabel(L10n.printer("mode.label"))
        mode.setLabel(L10n.printer("mode.paper"), forSegment: 0)
        mode.setLabel(L10n.printer("mode.text"), forSegment: 1)
        follow.title = L10n.printer("mode.follow.help")
        lineNumbers.title = L10n.settings("printer.lineNumbers")
    }

    @objc private func refreshSettings() {
        let color = settings.printerPaperColor
        for (button, preset) in zip(buttons, Self.presets) {
            button.state = preset.color == color ? .on : .off
        }
        if PrinterPaperColor(custom.color) != color { custom.color = color.background }
        preview.paperColor = color
        mode.selectedSegment = settings.printerTextMode ? 1 : 0
        follow.state = settings.printerFollow ? .on : .off
        lineNumbers.state = settings.printerLineNumbers ? .on : .off
    }

    @objc private func choosePreset(_ sender: NSButton) {
        sender.state = .on
        settings.printerPaperColor = Self.presets[sender.tag].color
    }

    @objc private func changeColor() {
        guard let color = PrinterPaperColor(custom.color) else {
            custom.color = settings.printerPaperColor.background
            return
        }
        settings.printerPaperColor = color
    }

    @objc private func changeDisplayMode() { settings.printerTextMode = mode.selectedSegment == 1 }
    @objc private func changeFollow() { settings.printerFollow = follow.state == .on }
    @objc private func changeLineNumbers() { settings.printerLineNumbers = lineNumbers.state == .on }
}

@MainActor
private final class PrinterPaperSample: NSView {
    // Decode a private sample once without feeding the active printer.
    private let paper = try? HP82240PaperModel(rawData: Data("HP 82240B     12345.6789\n".utf8))
    var paperColor = PrinterPaperColor.classic {
        didSet { needsDisplay = true }
    }
    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        guard let paper else { return }
        let border = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 6, yRadius: 6)
        border.addClip()
        PrinterPaperView.drawPaper(paper, color: paperColor, in: bounds,
                                   top: floor(bounds.midY - PrinterPaperView.lineHeight / 2))
        NSColor.black.withAlphaComponent(0.16).setStroke()
        border.stroke()
    }
}
