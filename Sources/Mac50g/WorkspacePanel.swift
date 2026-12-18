import AppKit

enum WorkspaceTool: String, CaseIterable {
    case printer, assistant

    var title: String { self == .printer ? "HP 82240B Printer" : "AI Assistant" }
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
    private var dockedHeaderHeight: CGFloat { tool == .printer ? 80 : 38 }
    private var headerHeight: NSLayoutConstraint!
    private let content: NSViewController

    init(tool: WorkspaceTool, window: NSWindow, content: NSViewController) {
        self.tool = tool
        self.content = content
        floatingWindow = window
        super.init(nibName: nil, bundle: nil)
        window.contentViewController = nil
        window.delegate = self
        let accessory = NSTitlebarAccessoryViewController()
        let dock = NSButton(title: "Dock", target: self, action: #selector(dockPanel))
        dock.image = NSImage(systemSymbolName: tool.symbol, accessibilityDescription: nil)
        dock.imagePosition = .imageLeading
        dock.bezelStyle = .accessoryBarAction
        dock.toolTip = "Dock \(tool.title) in Calculator Window"
        dock.sizeToFit()
        accessory.view = dock
        accessory.layoutAttribute = .right
        window.addTitlebarAccessoryViewController(accessory)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        let root = NSView(frame: NSRect(x: 0, y: 0, width: tool.defaultWidth, height: 680))
        let title = NSTextField(labelWithString: tool.title)
        title.font = .systemFont(ofSize: 13, weight: .semibold)
        let pop = button("arrow.up.right.square", "Open in Separate Window", #selector(popOut))
        let close = button("xmark", "Hide \(tool.title)", #selector(hidePanel))
        if tool == .printer {
            let icon = NSImageView()
            icon.image = NSImage(systemSymbolName: "printer", accessibilityDescription: nil)?
                .withSymbolConfiguration(.init(pointSize: 29, weight: .regular))
            icon.contentTintColor = .labelColor
            title.stringValue = "打印机"
            title.font = .systemFont(ofSize: 20, weight: .semibold)
            let model = NSTextField(labelWithString: "HP 82240B")
            model.font = .systemFont(ofSize: 14)
            model.textColor = .secondaryLabelColor
            let names = NSStackView(views: [title, model])
            names.orientation = .vertical
            names.alignment = .leading
            names.spacing = 2
            header.addArrangedSubview(icon)
            header.addArrangedSubview(names)
        } else {
            header.addArrangedSubview(title)
        }
        for item in [NSView(), pop, close] { header.addArrangedSubview(item) }
        headerHeight = header.heightAnchor.constraint(equalToConstant: dockedHeaderHeight)
        header.spacing = 8
        header.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(header)
        addChild(content)
        let body = content.view
        body.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(body)
        NSLayoutConstraint.activate([
            header.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: tool == .printer ? 24 : 14),
            header.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -10),
            header.topAnchor.constraint(equalTo: root.topAnchor),
            headerHeight,
            body.topAnchor.constraint(equalTo: header.bottomAnchor),
            body.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            body.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            body.bottomAnchor.constraint(equalTo: root.bottomAnchor)
        ])
        view = root
    }

    private func button(_ symbol: String, _ label: String, _ action: Selector) -> NSButton {
        let image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)!
        let button = NSButton(image: image, target: self, action: action)
        button.isBordered = false
        button.contentTintColor = .secondaryLabelColor
        button.toolTip = label
        button.setAccessibilityLabel(label)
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
        headerHeight.constant = header.isHidden ? 0 : dockedHeaderHeight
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
