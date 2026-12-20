import Mac50gL10n
import AppKit

enum WorkspaceTool: String, CaseIterable {
    case printer, assistant

    var title: String { L10n.app(self == .printer ? "menu.printer" : "menu.assistant") }
    var defaultWidth: CGFloat { self == .printer ? 380 : 420 }
    static let minimumWidth: CGFloat = 360
}

enum PanelPlacement: String {
    case hidden, docked
}

/// 收起时由工作区保留面板，再次展开沿用原来的纸卷或助手页面。
@MainActor
final class WorkspacePanel: NSViewController {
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
        let root = NSView(frame: NSRect(x: 0, y: 0, width: tool.defaultWidth, height: 680))
        addChild(content)
        let body = content.view
        body.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(body)
        let top = root.safeAreaLayoutGuide.topAnchor
        if let printer = body as? PrinterPanelView {
            printer.installCloseButton(closeButton)
            body.topAnchor.constraint(equalTo: top).isActive = true
        } else {
            headerTitle.font = .systemFont(ofSize: 13, weight: .semibold)
            let header = NSStackView(views: [headerTitle, NSView(), closeButton])
            header.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(header)
            NSLayoutConstraint.activate([
                closeButton.widthAnchor.constraint(equalToConstant: 24),
                header.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 14),
                header.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -10),
                header.topAnchor.constraint(equalTo: top),
                header.heightAnchor.constraint(equalToConstant: 38),
                body.topAnchor.constraint(equalTo: header.bottomAnchor)
            ])
        }
        NSLayoutConstraint.activate([
            body.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            body.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            body.bottomAnchor.constraint(equalTo: root.bottomAnchor)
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
