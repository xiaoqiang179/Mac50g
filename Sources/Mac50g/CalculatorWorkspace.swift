import Mac50gL10n
import AppKit

/// 以计算器的屏幕坐标为基准，只增减面板一侧的宽度。
struct WorkspaceGeometry {
    static func expanding(_ frame: NSRect, on side: WorkspaceTool, by preferred: CGFloat,
                          minimum: CGFloat, within screen: NSRect) -> NSRect {
        let available = side == .printer ? frame.minX - screen.minX : screen.maxX - frame.maxX
        let growth = min(preferred, max(minimum, available))
        var result = frame
        result.size.width = min(frame.width + growth, screen.width)
        if side == .printer { result.origin.x = frame.maxX - result.width }
        result.origin.x = min(max(screen.minX, result.minX), screen.maxX - result.width)
        return result
    }

    static func contracting(_ frame: NSRect, on side: WorkspaceTool, by amount: CGFloat) -> NSRect {
        var result = frame
        result.size.width -= amount
        if side == .printer { result.origin.x += amount }
        return result
    }
}

@MainActor
final class CalculatorWorkspace: NSViewController, NSSplitViewDelegate, NSToolbarDelegate {
    private let calculator: NSViewController
    private let split = NSSplitView()
    private weak var mainWindow: NSWindow?
    private let defaults: UserDefaults?
    private var panels: [WorkspaceTool: WorkspacePanel] = [:]
    private var widths: [WorkspaceTool: CGFloat] = [:]
    private var buttons: [WorkspaceTool: NSButton] = [:]
    private var changing = false
    private var minimum = NSSize(width: 460, height: 820)
    var makePanel: ((WorkspaceTool) -> WorkspacePanel?)?
    var focusCalculator: (() -> Void)?
    var onShow: ((WorkspaceTool) -> Void)?

    init(calculator: NSViewController, defaults: UserDefaults?) {
        self.calculator = calculator
        self.defaults = defaults
        super.init(nibName: nil, bundle: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(updateLanguage),
                                               name: L10n.didChange, object: nil)
        for tool in WorkspaceTool.allCases {
            let saved = defaults?.double(forKey: "workspace.\(tool.rawValue).width") ?? 0
            widths[tool] = saved >= WorkspaceTool.minimumWidth ? saved : tool.defaultWidth
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func loadView() {
        split.isVertical = true
        split.dividerStyle = .thin
        split.delegate = self
        addChild(calculator)
        split.addArrangedSubview(calculator.view)
        view = split
    }

    func install(in window: NSWindow) {
        mainWindow = window
        view.frame = window.contentLayoutRect
        window.contentViewController = self
        window.contentMinSize = minimum
        let toolbar = NSToolbar(identifier: "CalculatorTools")
        toolbar.displayMode = .iconOnly
        toolbar.delegate = self
        window.toolbarStyle = .unifiedCompact
        window.toolbar = toolbar
        window.center()
        if defaults === UserDefaults.standard {
            let initialFrame = window.frame
            window.setFrameAutosaveName("Mac50gCalculatorWindow")
            if split.bounds.width < minimum.width || split.bounds.height <= 0 {
                window.setFrame(initialFrame, display: false)
            }
        }
    }

    func restorePanels() {
        // AppKit 保存的是整窗尺寸。只有原窗框足够容纳全部栏时才能直接复用。
        let count = WorkspaceTool.allCases.filter {
            defaults?.string(forKey: "workspace.\($0.rawValue).placement") == PanelPlacement.docked.rawValue
        }.count
        let fits = split.bounds.width >= minimum.width + CGFloat(count) * (WorkspaceTool.minimumWidth + split.dividerThickness)
        for tool in WorkspaceTool.allCases {
            guard let value = defaults?.string(forKey: "workspace.\(tool.rawValue).placement"),
                  let placement = PanelPlacement(rawValue: value), placement != .hidden else { continue }
            show(tool, as: placement, restoring: fits)
        }
    }

    func applySkin(size: NSSize) {
        guard let window = mainWindow else { return }
        minimum = NSSize(width: min(size.width, 420), height: min(size.height, 420))
        updateMinimum()
        guard !window.styleMask.contains(.fullScreen) else { return }
        let extra = split.bounds.width - calculator.view.frame.width
        var rect = window.frameRect(forContentRect: NSRect(origin: .zero,
            size: NSSize(width: size.width, height: max(size.height, window.contentMinSize.height))))
        rect.size.width += extra
        if let screen = window.screen?.visibleFrame {
            rect.size.width = min(screen.width, rect.width)
            rect.size.height = min(screen.height, rect.height)
        }
        window.setFrame(rect, display: true)
        window.center()
    }

    func placement(of tool: WorkspaceTool) -> PanelPlacement {
        panels[tool]?.placement ?? .hidden
    }

    func toggle(_ tool: WorkspaceTool) {
        if placement(of: tool) == .hidden {
            show(tool)
        } else {
            show(tool, as: .hidden)
        }
    }

    func reveal(_ tool: WorkspaceTool) {
        let current = placement(of: tool)
        show(tool, as: current == .hidden ? .docked : current)
    }

    func show(_ tool: WorkspaceTool, as requested: PanelPlacement = .docked, restoring: Bool = false) {
        guard let window = mainWindow, window.attachedSheet == nil,
              let panel = panels[tool] ?? makePanel?(tool),
              panel.floatingWindow.attachedSheet == nil else { return }
        panels[tool] = panel
        panel.onChange = { [weak self] in self?.show(tool, as: $0) }
        let old = panel.placement
        let screen = window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? window.frame
        let fullScreen = window.styleMask.contains(.fullScreen)
        let divider = split.dividerThickness
        let minGrowth = WorkspaceTool.minimumWidth + divider
        var target = requested
        if target == .docked, old != .docked,
           window.contentMinSize.width + minGrowth > (fullScreen ? split.bounds.width : screen.width) {
            target = .detached
        }
        if target != .hidden { onShow?(tool) }
        if old == target {
            if target == .detached { panel.floatingWindow.makeKeyAndOrderFront(nil) }
            if target == .docked { window.makeKeyAndOrderFront(nil) }
            return
        }

        changing = true
        var frame = window.frame
        if old == .docked {
            if let responder = window.firstResponder as? NSView, responder.isDescendant(of: panel.view) {
                focusCalculator?()
            }
            if !fullScreen {
                frame = WorkspaceGeometry.contracting(frame, on: tool, by: panel.view.frame.width + divider)
            }
            panel.view.removeFromSuperview()
            panel.removeFromParent()
        }
        panel.move(to: target)
        if target == .docked {
            if !fullScreen && !restoring {
                let expanded = WorkspaceGeometry.expanding(frame, on: tool,
                    by: widths[tool, default: tool.defaultWidth] + divider, minimum: minGrowth, within: screen)
                widths[tool] = max(WorkspaceTool.minimumWidth, expanded.width - frame.width - divider)
                frame = expanded
            }
            addChild(panel)
            split.insertArrangedSubview(panel.view, at: tool == .printer ? 0 : split.arrangedSubviews.count)
        }
        updateMinimum()
        if !fullScreen {
            let minSize = window.frameRect(forContentRect: NSRect(origin: .zero, size: window.contentMinSize)).size
            frame.size.width = max(minSize.width, frame.width)
            if frame.height < minSize.height && minSize.height <= screen.height {
                frame.origin.y = max(screen.minY, frame.maxY - minSize.height)
                frame.size.height = minSize.height
            }
            if frame != window.frame { window.setFrame(frame, display: true) }
        }
        layoutPanes()
        changing = false
        if target == .docked && !restoring { window.makeKeyAndOrderFront(nil) }
        buttons[tool]?.state = target == .hidden ? .off : .on
        defaults?.set(target.rawValue, forKey: "workspace.\(tool.rawValue).placement")
        saveWidths()
    }

    private func updateMinimum() {
        let count = CGFloat(split.arrangedSubviews.count - 1)
        mainWindow?.contentMinSize = NSSize(
            width: minimum.width + count * (WorkspaceTool.minimumWidth + split.dividerThickness),
            height: count > 0 ? max(450, minimum.height) : minimum.height)
    }

    private func layoutPanes() {
        let divider = split.dividerThickness
        var rect = split.bounds
        var extra = max(0, rect.width - (mainWindow?.contentMinSize.width ?? minimum.width))
        for tool in WorkspaceTool.allCases where panels[tool]?.view.superview === split {
            let growth = min(extra, max(0, widths[tool, default: tool.defaultWidth] - WorkspaceTool.minimumWidth))
            extra -= growth
            let width = WorkspaceTool.minimumWidth + growth
            let edge: CGRectEdge = tool == .printer ? .minXEdge : .maxXEdge
            panels[tool]?.view.frame = rect.divided(atDistance: width, from: edge).slice
            rect = rect.divided(atDistance: width + divider, from: edge).remainder
        }
        calculator.view.frame = rect
        split.needsDisplay = true
    }

    private func saveWidths() {
        for tool in WorkspaceTool.allCases where placement(of: tool) == .docked {
            guard let width = panels[tool]?.view.frame.width, width >= WorkspaceTool.minimumWidth else { continue }
            widths[tool] = width
            defaults?.set(width, forKey: "workspace.\(tool.rawValue).width")
        }
    }

    func splitView(_ splitView: NSSplitView, resizeSubviewsWithOldSize oldSize: NSSize) {
        layoutPanes()
    }

    func splitViewDidResizeSubviews(_ notification: Notification) {
        if !changing { saveWidths() }
    }

    func splitView(_ splitView: NSSplitView, constrainMinCoordinate proposed: CGFloat,
                   ofSubviewAt index: Int) -> CGFloat {
        proposed + (splitView.arrangedSubviews[index] === calculator.view ? minimum.width : WorkspaceTool.minimumWidth)
    }

    func splitView(_ splitView: NSSplitView, constrainMaxCoordinate proposed: CGFloat,
                   ofSubviewAt index: Int) -> CGFloat {
        proposed - (splitView.arrangedSubviews[index + 1] === calculator.view ? minimum.width : WorkspaceTool.minimumWidth)
    }

    @objc private func updateLanguage() {
        for item in mainWindow?.toolbar?.items ?? [] {
            guard let tool = WorkspaceTool(rawValue: item.itemIdentifier.rawValue),
                  let button = buttons[tool] else { continue }
            localize(item, button, tool)
        }
    }

    private func localize(_ item: NSToolbarItem, _ button: NSButton, _ tool: WorkspaceTool) {
        item.label = tool.title
        button.toolTip = L10n.app("menu.toggle", tool.title, tool == .printer ? "⇧⌘P" : "⇧⌘A")
        button.setAccessibilityLabel(tool.title)
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [.init("printer"), .flexibleSpace, .init("assistant")]
    }

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        toolbarDefaultItemIdentifiers(toolbar)
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier identifier: NSToolbarItem.Identifier,
                 willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        guard let tool = WorkspaceTool(rawValue: identifier.rawValue) else { return nil }
        let item = NSToolbarItem(itemIdentifier: identifier)
        item.isNavigational = tool == .printer
        let image = NSImage(systemSymbolName: tool.symbol, accessibilityDescription: tool.title)!
        let button = NSButton(image: image, target: self, action: #selector(togglePanel(_:)))
        button.bezelStyle = .texturedRounded
        button.setButtonType(.toggle)
        localize(item, button, tool)
        button.state = placement(of: tool) == .hidden ? .off : .on
        buttons[tool] = button
        item.view = button
        return item
    }

    @objc private func togglePanel(_ sender: NSButton) {
        guard let tool = buttons.first(where: { $0.value === sender })?.key else { return }
        toggle(tool)
        sender.state = placement(of: tool) == .hidden ? .off : .on
    }
}
