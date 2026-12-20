import Mac50gL10n
import AppKit

enum WorkspaceTool: String, CaseIterable {
    case printer, assistant

    var title: String { L10n.app(self == .printer ? "menu.printer" : "menu.assistant") }
    var symbol: String { self == .printer ? "sidebar.left" : "sidebar.right" }
    var defaultWidth: CGFloat { self == .printer ? 380 : 420 }
    static let minimumWidth: CGFloat = 360
}

enum PanelPlacement: String {
    case hidden, docked, detached
}

/// 每个工具只有一份内容。面板和独立窗口轮流持有它，不重新创建纸卷或网页。
@MainActor
final class WorkspacePanel: NSViewController, NSWindowDelegate {
    let tool: WorkspaceTool
    let floatingWindow: NSWindow
    var onChange: ((PanelPlacement) -> Void)?
    private(set) var placement: PanelPlacement = .hidden
    private let header = NSStackView()
    private let headerTitle = NSTextField(labelWithString: "")
    private lazy var dock = NSButton(title: "", target: self, action: #selector(dockPanel))
    private lazy var pop = button("arrow.up.right.square", #selector(popOut))
    private lazy var close = button("xmark", #selector(hidePanel))
    private var headerHeight: NSLayoutConstraint?
    private let content: NSViewController

    init(tool: WorkspaceTool, window: NSWindow, content: NSViewController) {
        self.tool = tool
        self.content = content
        floatingWindow = window
        super.init(nibName: nil, bundle: nil)
        window.contentViewController = nil
        window.delegate = self
        let accessory = NSTitlebarAccessoryViewController()
        dock.image = NSImage(systemSymbolName: tool.symbol, accessibilityDescription: nil)
        dock.imagePosition = .imageLeading
        dock.bezelStyle = .accessoryBarAction
        NotificationCenter.default.addObserver(self, selector: #selector(updateLanguage),
                                               name: L10n.didChange, object: nil)
        updateLanguage()
        accessory.view = dock
        accessory.layoutAttribute = .right
        window.addTitlebarAccessoryViewController(accessory)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let root = NSView(frame: NSRect(x: 0, y: 0, width: tool.defaultWidth, height: 680))
        addChild(content)
        let body = content.view
        body.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(body)
        // NSSplitView 始终铺满整窗，停靠内容在系统窗口按钮下方开始。
        let top = root.safeAreaLayoutGuide.topAnchor
        header.spacing = 8
        if let printer = body as? PrinterPanelView {
            printer.installWorkspaceActions(header)
            body.topAnchor.constraint(equalTo: top).isActive = true
        } else {
            headerTitle.font = .systemFont(ofSize: 13, weight: .semibold)
            header.addArrangedSubview(headerTitle)
            header.addArrangedSubview(NSView())
            header.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(header)
            headerHeight = header.heightAnchor.constraint(equalToConstant: 38)
            headerHeight?.isActive = true
            NSLayoutConstraint.activate([
                header.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 14),
                header.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -10),
                header.topAnchor.constraint(equalTo: top),
                body.topAnchor.constraint(equalTo: header.bottomAnchor)
            ])
        }
        header.addArrangedSubview(pop)
        header.addArrangedSubview(close)
        NSLayoutConstraint.activate([
            body.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            body.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            body.bottomAnchor.constraint(equalTo: root.bottomAnchor)
        ])
        view = root
    }

    @objc private func updateLanguage() {
        headerTitle.stringValue = tool.title
        dock.title = L10n.app("menu.dock")
        dock.toolTip = L10n.app("menu.dockHint", tool.title)
        dock.sizeToFit()
        for (button, label) in [(pop, L10n.app("menu.detach")), (close, L10n.app("menu.hide", tool.title))] {
            button.toolTip = label
            button.setAccessibilityLabel(label)
        }
    }

    private func button(_ symbol: String, _ action: Selector) -> NSButton {
        let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)!
        let button = NSButton(image: image, target: self, action: action)
        button.isBordered = false
        button.contentTintColor = .secondaryLabelColor
        button.widthAnchor.constraint(equalToConstant: 24).isActive = true
        return button
    }

    func move(to destination: PanelPlacement) {
        if placement == .detached {
            floatingWindow.orderOut(nil)
            floatingWindow.contentViewController = nil
        }
        placement = destination
        // 面板始终拥有同一份视图层级。独立窗口有标题栏，隐藏重复的面板头。
        _ = view
        header.isHidden = destination == .detached
        headerHeight?.constant = header.isHidden ? 0 : 38
        content.view.needsLayout = true
        if destination == .detached {
            view.frame = NSRect(origin: .zero, size: floatingWindow.contentRect(forFrameRect: floatingWindow.frame).size)
            floatingWindow.contentViewController = self
            floatingWindow.makeKeyAndOrderFront(nil)
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        // 只响应用户关闭。退出应用时 AppKit 也会发送 willClose，不能覆盖弹出状态。
        if placement == .detached { onChange?(.hidden) }
        return placement == .hidden
    }

    @objc private func popOut() { onChange?(.detached) }
    @objc private func dockPanel() { onChange?(.docked) }
    @objc private func hidePanel() { onChange?(.hidden) }
}
