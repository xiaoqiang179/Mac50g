import AppKit
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct CalculatorWorkspaceTests {
    @Test func anchoredGrowthAndEdgeClamping() {
        let screen = NSRect(x: -1600, y: 40, width: 1600, height: 1080)
        let frame = NSRect(x: -1100, y: 100, width: 560, height: 1000)
        for side in WorkspaceTool.allCases {
            let grown = WorkspaceGeometry.expanding(frame, on: side, by: 421, minimum: 361, within: screen)
            #expect(grown.width == 981)
            #expect(WorkspaceGeometry.contracting(grown, on: side, by: 421) == frame)
        }
        let edge = NSRect(x: -940, y: 100, width: 560, height: 1000)
        let fit = WorkspaceGeometry.expanding(edge, on: .assistant, by: 421, minimum: 361, within: screen)
        #expect(fit.minX == edge.minX && fit.maxX == 0)
        let shifted = WorkspaceGeometry.expanding(edge.offsetBy(dx: 300, dy: 0), on: .assistant,
                                                  by: 421, minimum: 361, within: screen)
        #expect(shifted.maxX == 0 && shifted.width == 921)
    }

    @Test func restoresPanelsWithOrWithoutAnExpandedWindowFrame() throws {
        _ = NSApplication.shared
        let name = "Mac50g.WorkspaceTests." + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        for initialWidth: CGFloat in [560, 1362] {
            let calculator = NSViewController()
            calculator.view = NSView()
            let workspace = CalculatorWorkspace(calculator: calculator, defaults: defaults)
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: initialWidth, height: 1020),
                                  styleMask: [.titled, .resizable], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            defer { window.close() }
            workspace.install(in: window)
            workspace.makePanel = { tool in
                let content = NSViewController()
                content.view = NSView()
                let host = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 400, height: 600),
                                    styleMask: [.titled], backing: .buffered, defer: false)
                host.isReleasedWhenClosed = false
                return WorkspacePanel(tool: tool, window: host, content: content)
            }
            for tool in WorkspaceTool.allCases {
                defaults.set("docked", forKey: "workspace.\(tool.rawValue).placement")
                defaults.set(tool.defaultWidth, forKey: "workspace.\(tool.rawValue).width")
            }
            workspace.restorePanels()
            #expect(calculator.view.frame.width >= 460)
            if let screen = window.screen, screen.visibleFrame.width >= 1402 {
                #expect(calculator.view.frame.width == 560)
                #expect(workspace.placement(of: .printer) == .docked)
                #expect(workspace.placement(of: .assistant) == .docked)
            }
            for tool in WorkspaceTool.allCases { workspace.show(tool, as: .hidden) }
            #expect(calculator.view.frame.width >= 460)
        }
    }

    @Test func dockedPrinterSharesItsToolbarWithWorkspaceActions() throws {
        _ = NSApplication.shared
        let printer = PrinterWindowController(session: EmulatorSession(persistenceEnabled: false, audioEnabled: false))
        let window = try #require(printer.window)
        defer { window.close() }
        let panel = WorkspacePanel(tool: .printer, window: window, content: printer.panelContent)
        panel.move(to: .docked)
        let body = try #require(printer.panelContent.view as? PrinterPanelView)
        let actions = try #require(body.workspaceActions)
        let buttons = actions.arrangedSubviews.compactMap { $0 as? NSButton }
        #expect(buttons.count == 2)
        for width: CGFloat in [360, 380] {
            panel.view.setFrameSize(NSSize(width: width, height: 968))
            for text in [false, true] {
                body.showText(text)
                panel.view.layoutSubtreeIfNeeded()
                #expect(body.frame == panel.view.bounds)
                #expect(body.scroll.frame.minY == 44)
                #expect(body.follow.frame.maxX <= actions.frame.minX)
                for button in buttons {
                    let frame = button.convert(button.bounds, to: body)
                    #expect(!frame.isEmpty && body.bounds.contains(frame))
                    #expect(frame.maxY <= body.scroll.frame.minY)
                }
            }
        }
        var changes: [PanelPlacement] = []
        panel.onChange = { changes.append($0) }
        for button in buttons { button.performClick(nil) }
        #expect(changes == [.detached, .hidden])
        panel.move(to: .detached)
        #expect(actions.isHidden)
        panel.move(to: .docked)
        #expect(!actions.isHidden)
    }

    @Test func printerControlsStayBelowWindowButtonsWhenDocked() throws {
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let controller = CalculatorWindowController(session: session, restoreLayout: false)
        let printer = PrinterWindowController(session: session)
        let window = try #require(controller.window)
        let host = try #require(printer.window)
        defer {
            host.close()
            window.close()
        }
        let split = try #require(window.contentView as? NSSplitView)
        let screen = try #require(window.screen ?? NSScreen.main)
        let needed = window.contentMinSize.width + WorkspaceTool.minimumWidth + split.dividerThickness
        guard screen.visibleFrame.width >= needed else { return }
        let workspace = controller.workspace
        let panel = WorkspacePanel(tool: .printer, window: host, content: printer.panelContent)
        workspace.makePanel = { _ in panel }
        workspace.show(.printer)
        try #require(workspace.placement(of: .printer) == .docked)
        let body = try #require(printer.panelContent.view as? PrinterPanelView)
        let actions = try #require(body.workspaceActions)
        for width: CGFloat in [380, 360] {
            split.setPosition(width, ofDividerAt: 0)
            split.layoutSubtreeIfNeeded()
            #expect(body.convert(body.bounds, to: nil).maxY == window.contentLayoutRect.maxY)
            for control in [body.mode, body.follow, actions] as [NSView] {
                let rect = control.convert(control.bounds, to: nil)
                #expect(!rect.isEmpty && window.contentLayoutRect.contains(rect))
            }
        }
    }

    @Test func switchingHostsKeepsContentsAndCalculatorFrame() throws {
        _ = NSApplication.shared
        let screen = try #require(NSScreen.main?.visibleFrame)
        let controller = CalculatorWindowController(
            session: EmulatorSession(persistenceEnabled: false, audioEnabled: false), restoreLayout: false)
        let window = try #require(controller.window)
        let workspace = controller.workspace
        let split = try #require(window.contentView as? NSSplitView)
        let keyboard = try #require(split.arrangedSubviews.first)
        var panels = [WorkspaceTool: WorkspacePanel]()
        workspace.makePanel = { tool in
            let host = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 480, height: 680),
                                styleMask: [.titled, .resizable, .closable], backing: .buffered, defer: false)
            host.isReleasedWhenClosed = false
            let content = NSViewController()
            content.view = NSTextView()
            let panel = WorkspacePanel(tool: tool, window: host, content: content)
            panels[tool] = panel
            return panel
        }
        defer {
            for panel in panels.values { panel.floatingWindow.close() }
            window.close()
        }
        workspace.applySkin(size: NSSize(width: 420, height: 720))
        window.center()
        func keyboardFrame() -> NSRect {
            window.contentView?.layoutSubtreeIfNeeded()
            return window.convertToScreen(keyboard.convert(keyboard.safeAreaRect, to: nil))
        }
        let initial = keyboardFrame()
        #expect(initial.width == 420)
        #expect(initial.height == 720)
        #expect(window.contentLayoutRect == keyboard.convert(keyboard.safeAreaRect, to: nil))
        for tool in WorkspaceTool.allCases {
            workspace.toggle(tool)
            let panel = try #require(panels[tool])
            let content = try #require(panel.children.first?.view as? NSTextView)
            content.string = "草稿"
            if screen.width >= 1300 {
                #expect(keyboardFrame() == initial)
                #expect(content.window === window)
                #expect(panel.view.frame.width == tool.defaultWidth)
                #expect(window.contentLayoutRect.contains(content.convert(content.bounds, to: nil)))
                #expect(content.frame.height == 682)
                #expect(tool == .printer ? split.arrangedSubviews.first === panel.view :
                            split.arrangedSubviews.last === panel.view)
                #expect(window.makeFirstResponder(content))
            }
            workspace.show(tool, as: .detached)
            #expect(content.window === panel.floatingWindow)
            #expect(content.string == "草稿")
            if screen.width >= 1300 {
                #expect(keyboardFrame() == initial)
                #expect(window.firstResponder === keyboard)
            }
            workspace.show(tool)
            workspace.toggle(tool)
            #expect(workspace.placement(of: tool) == .hidden)
            #expect(content.window == nil)
            workspace.toggle(tool)
            #expect(content.string == "草稿")
            #expect(panel === panels[tool])
        }
        if screen.width >= 1300 {
            #expect(split.arrangedSubviews.count == 3)
            #expect(keyboardFrame() == initial)
            window.setContentSize(NSSize(width: window.contentLayoutRect.width + 100, height: 720))
            split.setPosition(410, ofDividerAt: 0)
            split.layoutSubtreeIfNeeded()
            for pane in split.arrangedSubviews {
                let frame = pane.convert(pane.safeAreaRect, to: nil)
                #expect(window.contentLayoutRect.contains(frame))
                #expect(frame.height == window.contentLayoutRect.height)
            }
            for panel in panels.values {
                let body = try #require(panel.children.first?.view)
                #expect(body.frame.height == window.contentLayoutRect.height - 38)
            }
            let width = try #require(panels[.printer]?.view.frame.width)
            #expect(width == 410)
            workspace.toggle(.printer)
            workspace.toggle(.printer)
            #expect(panels[.printer]?.view.frame.width == width)
        }
        workspace.show(.assistant, as: .detached)
        // 退出时的直接 close 不应覆盖上次布局，用户主动关闭则应记为隐藏。
        panels[.assistant]?.floatingWindow.close()
        #expect(workspace.placement(of: .assistant) == .detached)
        workspace.reveal(.assistant)
        panels[.assistant]?.floatingWindow.performClose(nil)
        #expect(workspace.placement(of: .assistant) == .hidden)
    }
}
