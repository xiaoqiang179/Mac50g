import AppKit
import Mac50gL10n

/// 两侧面板可以同时展开，各自的开关反映面板实际可见性。
@MainActor
final class WorkspaceControls: NSView {
    let printer = NSButton()
    let assistant = NSButton()
    var onToggle: ((WorkspaceTool) -> Void)?

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 88, height: 24))
        for button in [printer, assistant] {
            let symbol = button === printer ? "printer" : "sparkles"
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
                .withSymbolConfiguration(.init(pointSize: 13, weight: .medium))
            button.title = button === printer ? "" : "AI"
            button.imagePosition = button === printer ? .imageOnly : .imageLeading
            button.font = .systemFont(ofSize: 12, weight: .semibold)
            button.isBordered = false
            button.setButtonType(.toggle)
            button.wantsLayer = true
            button.layer?.cornerRadius = 5
            button.target = self
            button.action = #selector(toggle(_:))
            addSubview(button)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        let y = (bounds.midY - 10).rounded()
        printer.frame = NSRect(x: 2, y: y, width: 36, height: 20)
        assistant.frame = NSRect(x: 40, y: y, width: 46, height: 20)
    }

    override func draw(_ dirtyRect: NSRect) {
        GraphiteFinish.drawInset(in: NSRect(x: 0, y: (bounds.midY - 12).rounded(), width: 88, height: 24))
    }

    func update(_ tool: WorkspaceTool, visible: Bool) {
        let button = tool == .printer ? printer : assistant
        button.state = visible ? .on : .off
        // 机身固定为深色，标题栏随系统明暗变化时仍需保持图标对比度。
        button.appearance = NSAppearance(named: visible ? .aqua : .darkAqua)
        button.contentTintColor = NSColor(graphiteRGB: visible ? 0x17191c : 0xe0e2e7)
        button.layer?.backgroundColor = visible ? NSColor(graphiteRGB: 0xe0e2e7).cgColor : nil
        let action = L10n.app(visible ? "menu.hide" : "menu.show", tool.title)
        button.toolTip = action + (tool == .printer ? " (⇧⌘P)" : " (⇧⌘A)")
        button.setAccessibilityLabel(tool.title)
        button.setAccessibilityHelp(action)
    }

    @objc private func toggle(_ sender: NSButton) {
        onToggle?(sender === printer ? .printer : .assistant)
    }
}
