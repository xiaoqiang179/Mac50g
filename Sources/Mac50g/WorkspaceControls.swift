import AppKit
import Mac50gL10n

/// Each toggle reflects its panel's actual visibility, including after a constrained restore.
@MainActor
final class WorkspaceControls: NSView {
    let printer = NSButton()
    let keyboard = NSButton()
    let assistant = NSButton()
    var onToggle: ((WorkspaceTool) -> Void)?

    init() {
        super.init(frame: NSRect(x: 0, y: 0, width: 126, height: 24))
        for (button, symbol) in [(printer, "printer"), (keyboard, "keyboard"), (assistant, "sparkles")] {
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
                .withSymbolConfiguration(.init(pointSize: 13, weight: .medium))
            button.title = button === assistant ? "AI" : ""
            button.imagePosition = button === assistant ? .imageLeading : .imageOnly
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
        keyboard.frame = NSRect(x: 40, y: y, width: 36, height: 20)
        assistant.frame = NSRect(x: 78, y: y, width: 46, height: 20)
    }

    override func draw(_ dirtyRect: NSRect) {
        GraphiteFinish.drawInset(in: NSRect(x: 0, y: (bounds.midY - 12).rounded(), width: bounds.width, height: 24))
    }

    func button(for tool: WorkspaceTool) -> NSButton {
        switch tool {
        case .printer: printer
        case .keyboard: keyboard
        case .assistant: assistant
        }
    }

    func update(_ tool: WorkspaceTool, visible: Bool) {
        let button = button(for: tool)
        let shortcut = switch tool {
        case .printer: " (⇧⌘P)"
        case .keyboard: ""
        case .assistant: " (⇧⌘A)"
        }
        button.state = visible ? .on : .off
        // Maintain icon contrast against the dark housing as the title bar follows system appearance.
        button.appearance = NSAppearance(named: visible ? .aqua : .darkAqua)
        button.contentTintColor = NSColor(graphiteRGB: visible ? 0x17191c : 0xe0e2e7)
        button.layer?.backgroundColor = visible ? NSColor(graphiteRGB: 0xe0e2e7).cgColor : nil
        let action = L10n.app(visible ? "menu.hide" : "menu.show", tool.title)
        button.toolTip = action + shortcut
        button.setAccessibilityLabel(tool.title)
        button.setAccessibilityHelp(action)
    }

    @objc private func toggle(_ sender: NSButton) {
        if let tool = WorkspaceTool.allCases.first(where: { button(for: $0) === sender }) {
            onToggle?(tool)
        }
    }
}
