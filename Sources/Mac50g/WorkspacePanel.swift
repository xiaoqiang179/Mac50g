import Mac50gL10n
import AppKit

enum WorkspaceTool: String, CaseIterable {
    case printer, keyboard, assistant

    var title: String {
        switch self {
        case .printer: L10n.app("menu.printer")
        case .keyboard: L10n.app("menu.keyboard")
        case .assistant: L10n.app("menu.assistant")
        }
    }

    var defaultWidth: CGFloat {
        switch self {
        case .printer: 380
        case .keyboard: 560
        case .assistant: 420
        }
    }

    static let minimumWidth: CGFloat = 360
}

enum PanelPlacement: String {
    case hidden, docked
}

/// Keep the assistant on the right and clear the window buttons when they also occupy that side.
private final class PanelHousing: NSView {
    var avoidWindowButtons: NSLayoutConstraint?
    override var isFlipped: Bool { true }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        avoidWindowButtons?.isActive = window?.windowTitlebarLayoutDirection == .rightToLeft
    }

    override func draw(_ dirtyRect: NSRect) {
        GraphiteFinish.drawHousing(in: bounds)
    }
}

/// The workspace retains collapsed panels so reopening preserves their content.
@MainActor
final class WorkspacePanel: NSViewController {
    static let toolbarHeight: CGFloat = 44
    static let keyboardTopInset: CGFloat = 30
    static let inset: CGFloat = 8
    static let cornerRadius: CGFloat = 16
    static let contentColor = NSColor(graphiteRGB: 0x212327)

    let tool: WorkspaceTool
    var onHide: (() -> Void)?
    private let content: NSViewController
    private let headerTitle = NSTextField(labelWithString: "")
    let closeButton = NSButton(image: NSImage(systemSymbolName: "xmark", accessibilityDescription: nil)!,
                               target: nil, action: nil)

    init(tool: WorkspaceTool, content: NSViewController) {
        self.tool = tool
        self.content = content
        super.init(nibName: nil, bundle: nil)
        closeButton.target = self
        closeButton.action = #selector(hidePanel)
        closeButton.isBordered = false
        closeButton.contentTintColor = .secondaryLabelColor
        NotificationCenter.default.addObserver(self, selector: #selector(updateLanguage),
                                               name: L10n.didChange, object: nil)
        updateLanguage()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let root = PanelHousing(frame: NSRect(x: 0, y: 0, width: tool.defaultWidth, height: 680))
        root.appearance = NSAppearance(named: .darkAqua)
        addChild(content)
        let body = content.view
        body.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(body)
        let top = root.safeAreaLayoutGuide.topAnchor
        let margin: CGFloat
        if tool == .keyboard {
            // Match the native calculator's title strip without adding a second panel toolbar.
            margin = 0
            let strip = body.topAnchor.constraint(equalTo: root.topAnchor, constant: Self.keyboardTopInset)
            strip.priority = .defaultHigh
            NSLayoutConstraint.activate([strip, body.topAnchor.constraint(greaterThanOrEqualTo: top)])
        } else if let printer = body as? PrinterPanelView {
            margin = 0
            printer.installCloseButton(closeButton)
            body.topAnchor.constraint(equalTo: top).isActive = true
        } else {
            margin = Self.inset
            body.wantsLayer = true
            body.layer?.backgroundColor = Self.contentColor.cgColor
            body.layer?.cornerRadius = Self.cornerRadius
            body.layer?.masksToBounds = true
            let icon = NSImageView()
            icon.image = NSImage(systemSymbolName: "sparkles", accessibilityDescription: nil)?
                .withSymbolConfiguration(.init(pointSize: 18, weight: .medium))
            icon.contentTintColor = .labelColor
            headerTitle.font = .systemFont(ofSize: 13, weight: .semibold)
            let header = NSStackView(views: [icon, headerTitle, NSView(), closeButton])
            header.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(header)
            let headerTop = header.topAnchor.constraint(equalTo: tool == .assistant ? root.topAnchor : top)
            if tool == .assistant {
                headerTop.priority = .defaultHigh
                root.avoidWindowButtons = header.topAnchor.constraint(greaterThanOrEqualTo: top)
            }
            NSLayoutConstraint.activate([
                closeButton.widthAnchor.constraint(equalToConstant: 24),
                closeButton.heightAnchor.constraint(equalToConstant: 24),
                header.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 14),
                header.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -10),
                headerTop,
                header.heightAnchor.constraint(equalToConstant: Self.toolbarHeight),
                body.topAnchor.constraint(greaterThanOrEqualTo: top),
                body.topAnchor.constraint(equalTo: header.bottomAnchor)
            ])
        }
        NSLayoutConstraint.activate([
            body.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: margin),
            body.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -margin),
            body.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -margin)
        ])
        view = root
    }

    @objc private func updateLanguage() {
        headerTitle.stringValue = tool.title
        closeButton.toolTip = L10n.app("menu.hide", tool.title)
        closeButton.setAccessibilityLabel(closeButton.toolTip)
    }

    @objc private func hidePanel() { onHide?() }
}
