import AppKit
import Mac50gL10n

/// 以计算器的屏幕坐标为基准，只增减面板一侧的宽度。
struct WorkspaceGeometry {
    static func panelCapacity(width: CGFloat, calculator: CGFloat, divider: CGFloat) -> Int {
        let available = max(0, width - calculator)
        return min(WorkspaceTool.allCases.count, Int(available / (WorkspaceTool.minimumWidth + divider)))
    }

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

private final class WorkspaceSplitView: NSSplitView {
    override var dividerColor: NSColor { NSColor(graphiteRGB: 0x191a1c) }
}

@MainActor
final class CalculatorWorkspace: NSViewController, NSSplitViewDelegate {
    private var calculator: NSViewController
    private let split = WorkspaceSplitView()
    let controls = WorkspaceControls()
    var assistantAvailable: Bool {
        get { controls.assistant.isEnabled }
        set { controls.assistant.isEnabled = newValue }
    }
    private weak var mainWindow: NSWindow?
    private let defaults: UserDefaults?
    private var panels: [WorkspaceTool: WorkspacePanel] = [:]
    private var widths: [WorkspaceTool: CGFloat] = [:]
    private var placements: [WorkspaceTool: PanelPlacement] = [:]
    private var changing = false
    private var restoringInitialFrame = true
    private static let nativeMinimum = NSSize(width: 460, height: 820)
    private var minimum = CalculatorWorkspace.nativeMinimum
    private var nativeSize: NSSize?
    var makePanel: ((WorkspaceTool) -> WorkspacePanel?)?
    var focusCalculator: (() -> Void)?
    var onShow: ((WorkspaceTool) -> Void)?

    init(calculator: NSViewController, defaults: UserDefaults?) {
        self.calculator = calculator
        self.defaults = defaults
        super.init(nibName: nil, bundle: nil)
        controls.onToggle = { [weak self] in self?.toggle($0) }
        NotificationCenter.default.addObserver(self, selector: #selector(updateControls),
                                               name: L10n.didChange, object: nil)
        updateControls()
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
        view.frame = window.contentRect(forFrameRect: window.frame)
        window.contentViewController = self
        // 由 AppKit 将开关放在标准按钮旁，保留系统的间距与窗口拖动区域。
        let accessory = NSTitlebarAccessoryViewController()
        accessory.view = controls
        accessory.layoutAttribute = window.windowTitlebarLayoutDirection == .rightToLeft ? .right : .left
        window.addTitlebarAccessoryViewController(accessory)
        window.contentMinSize = minimum
        window.center()
        if defaults === UserDefaults.standard {
            let initialFrame = window.frame
            window.setFrameAutosaveName("Mac50gCalculatorWindow")
            if split.bounds.width < minimum.width || split.bounds.height <= 0 {
                window.setFrame(initialFrame, display: false)
            }
        }
    }

    private var panelCapacity: Int {
        guard let window = mainWindow else { return 0 }
        let screenWidth = window.screen?.visibleFrame.width ?? NSScreen.main?.visibleFrame.width
        let width = window.styleMask.contains(.fullScreen) ? split.bounds.width : screenWidth ?? split.bounds.width
        return WorkspaceGeometry.panelCapacity(width: width, calculator: minimum.width, divider: split.dividerThickness)
    }

    /// 只替换内容。调用方重绑新会话、按需设置皮肤后，再恢复侧栏和键盘焦点。
    func replaceCalculator(with next: NSViewController, native: Bool, initial: Bool = false) {
        guard calculator !== next else { return }
        guard isViewLoaded else {
            calculator = next
            return
        }
        let previous = calculator.view.frame
        let frame = mainWindow?.frame
        let hadSidebars = split.arrangedSubviews.count > 1
        if let responder = mainWindow?.firstResponder as? NSView, responder.isDescendant(of: split) {
            mainWindow?.makeFirstResponder(nil)
        }
        changing = true
        defer { changing = false }
        if !initial { restoringInitialFrame = false }
        // 不走 show(.hidden)，以免把会话交接误记成用户收起面板。
        for panel in panels.values {
            panel.onHide = nil
            if panel.parent === self {
                panel.view.removeFromSuperview()
                panel.removeFromParent()
            }
        }
        panels.removeAll()
        calculator.view.removeFromSuperview()
        calculator.removeFromParent()
        calculator = next
        addChild(next)
        split.addArrangedSubview(next.view)
        if native { minimum = Self.nativeMinimum }
        updateMinimum()
        if let window = mainWindow, let frame, !window.styleMask.contains(.fullScreen),
           hadSidebars || (native && nativeSize != nil) {
            // 临时扣除两侧停靠宽度，恢复时由新会话按可用设备重新展开。
            let size = native ? nativeSize ?? previous.size : previous.size
            let corner = NSPoint(x: frame.minX + previous.minX, y: frame.maxY)
            resizeWindow(window, to: size, topLeft: corner)
        }
        if native { nativeSize = nil }
        layoutPanes()
        updateControls()
    }

    func restorePanels() {
        // 先恢复原来停靠的面板，再将旧版的独立窗口纳入同一布局。
        func saved(_ tool: WorkspaceTool) -> String? {
            guard tool != .assistant || assistantAvailable else { return nil }
            return defaults?.string(forKey: "workspace.\(tool.rawValue).placement") ?? placements[tool]?.rawValue
        }
        let docked = WorkspaceTool.allCases.filter { saved($0) == PanelPlacement.docked.rawValue }
        let legacy = WorkspaceTool.allCases.filter { saved($0) == "detached" }
        let visible = (docked + legacy).prefix(panelCapacity)
        // 启动时窗口存档可能已经包含侧栏。换机后即使计算器很宽，也应在它两侧展开。
        let fits = restoringInitialFrame && split.bounds.width >= minimum.width + CGFloat(visible.count)
            * (WorkspaceTool.minimumWidth + split.dividerThickness)
        for tool in visible {
            show(tool, restoring: fits)
        }
        for tool in legacy {
            defaults?.set(placement(of: tool).rawValue, forKey: "workspace.\(tool.rawValue).placement")
        }
    }

    func applySkin(size: NSSize) {
        guard let window = mainWindow else { return }
        if minimum == Self.nativeMinimum && !window.styleMask.contains(.fullScreen) {
            nativeSize = calculator.view.frame.size
        }
        let topLeft = NSPoint(x: window.frame.minX, y: window.frame.maxY)
        // 皮肤从窗口安全区开始，保留其原有的有效高度和按键坐标。
        let inset = split.safeAreaInsets.top
        minimum = NSSize(width: min(size.width, 420), height: min(size.height, 420) + inset)
        updateMinimum()
        guard !window.styleMask.contains(.fullScreen) else { return }
        let extra = split.bounds.width - calculator.view.frame.width
        resizeWindow(window, to: NSSize(width: size.width + extra, height: size.height + inset), topLeft: topLeft)
    }

    private func resizeWindow(_ window: NSWindow, to size: NSSize, topLeft: NSPoint) {
        let minimum = window.contentMinSize
        let content = NSRect(x: 0, y: 0, width: max(size.width, minimum.width),
                             height: max(size.height, minimum.height))
        var rect = window.frameRect(forContentRect: content)
        rect.origin = NSPoint(x: topLeft.x, y: topLeft.y - rect.height)
        if let screen = window.screen?.visibleFrame {
            rect.size.width = min(screen.width, rect.width)
            rect.size.height = min(screen.height, rect.height)
            rect.origin.x = min(max(screen.minX, topLeft.x), screen.maxX - rect.width)
            rect.origin.y = min(max(screen.minY, topLeft.y - rect.height), screen.maxY - rect.height)
        }
        if window.frame != rect { window.setFrame(rect, display: true) }
    }

    func placement(of tool: WorkspaceTool) -> PanelPlacement {
        panels[tool]?.parent === self ? .docked : .hidden
    }

    @objc private func updateControls() {
        for tool in WorkspaceTool.allCases {
            controls.update(tool, visible: placement(of: tool) == .docked)
        }
    }

    func toggle(_ tool: WorkspaceTool) {
        show(tool, as: placement(of: tool) == .hidden ? .docked : .hidden)
    }

    func show(_ tool: WorkspaceTool, as target: PanelPlacement = .docked, restoring: Bool = false) {
        // 无法打开面板时也要撤销按钮自行切换的选中状态。
        defer { updateControls() }
        guard let window = mainWindow, window.attachedSheet == nil else { return }
        let old = placement(of: tool)
        if old == target {
            if target == .docked {
                onShow?(tool)
                window.makeKeyAndOrderFront(nil)
            }
            return
        }
        if target == .docked && panelCapacity == 0 { return }
        guard let panel = panels[tool] ?? makePanel?(tool) else { return }
        panels[tool] = panel
        panel.onHide = { [weak self] in self?.show(tool, as: .hidden) }
        if target == .docked {
            // 新面板可用后才收起另一侧，避免创建失败时丢失正在使用的布局。
            if panelCapacity == 1, let other = WorkspaceTool.allCases.first(where: { placement(of: $0) == .docked }) {
                show(other, as: .hidden)
            }
            onShow?(tool)
        }
        let screen = window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? window.frame
        let fullScreen = window.styleMask.contains(.fullScreen)
        let divider = split.dividerThickness
        let minGrowth = WorkspaceTool.minimumWidth + divider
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
        placements[tool] = target
        defaults?.set(target.rawValue, forKey: "workspace.\(tool.rawValue).placement")
        saveWidths()
    }

    private func updateMinimum() {
        let count = CGFloat(split.arrangedSubviews.count - 1)
        let panelHeight = count > 0 ? 450 + split.safeAreaInsets.top : 0
        mainWindow?.contentMinSize = NSSize(
            width: minimum.width + count * (WorkspaceTool.minimumWidth + split.dividerThickness),
            height: max(panelHeight, minimum.height))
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
}
