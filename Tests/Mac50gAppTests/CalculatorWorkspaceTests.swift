import AppKit
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct CalculatorWorkspaceTests {
    // Drive target/action directly to avoid nesting AppKit press animations in the Swift Testing event loop.
    private func press(_ button: NSButton) {
        #expect(button.isEnabled)
        button.setNextState()
        #expect(button.sendAction(button.action, to: button.target))
    }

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
        // The fourth pane fits only if the existing panes share some of their extra width.
        let crowded = NSRect(x: -1550, y: 100, width: 1450, height: 1000)
        let filled = WorkspaceGeometry.expanding(crowded, on: .keyboard, by: 561, minimum: 361, within: screen)
        #expect(filled.minX == screen.minX && filled.maxX == screen.maxX)
        #expect(filled.minY == crowded.minY && filled.maxY == crowded.maxY)
    }

    @Test func narrowScreensLimitPanelsToTheSpaceBesideTheCalculator() {
        for (width, count) in [(820, 0), (821, 1), (1181, 1), (1182, 2), (1542, 2), (1543, 3), (1920, 3)] {
            #expect(WorkspaceGeometry.panelCapacity(width: CGFloat(width), calculator: 460, divider: 1) == count)
        }
    }

    @Test func panelSurfacesStayDarkInBothWindowAppearances() throws {
        _ = NSApplication.shared
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 380, height: 580),
                              styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        for tool in WorkspaceTool.allCases {
            let content = tool == .printer ? PrinterViewController(session: session) : NSViewController()
            if tool != .printer { content.view = NSView() }
            let panel = WorkspacePanel(tool: tool, content: content)
            window.contentViewController = panel
            for name in [NSAppearance.Name.aqua, .darkAqua] {
                window.appearance = NSAppearance(named: name)
                panel.view.layoutSubtreeIfNeeded()
                #expect(content.view.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua)
                #expect(window.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == name)
                // Sample behind window buttons and in empty content, away from the toolbar, leading paper edge, and cutter.
                let bounds = panel.view.bounds
                let bitmap = try #require(panel.view.bitmapImageRepForCachingDisplay(in: bounds))
                panel.view.cacheDisplay(in: bounds, to: bitmap)
                for y in [bitmap.pixelsHigh / 50, bitmap.pixelsHigh / 2] {
                    let color = try #require(bitmap.colorAt(x: bitmap.pixelsWide / 2, y: y)?.usingColorSpace(.sRGB))
                    #expect(color.alphaComponent == 1 && color.brightnessComponent < 0.4)
                }
            }
        }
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
                return WorkspacePanel(tool: tool, content: content)
            }
            for tool in [WorkspaceTool.printer, .assistant] {
                defaults.set(tool == .assistant ? "detached" : "docked", forKey: "workspace.\(tool.rawValue).placement")
                defaults.set(tool.defaultWidth, forKey: "workspace.\(tool.rawValue).width")
            }
            workspace.restorePanels()
            #expect(defaults.string(forKey: "workspace.assistant.placement") == workspace.placement(of: .assistant).rawValue)
            #expect(workspace.controls.printer.state == (workspace.placement(of: .printer) == .docked ? .on : .off))
            #expect(workspace.controls.assistant.state == (workspace.placement(of: .assistant) == .docked ? .on : .off))
            #expect(workspace.children.allSatisfy { $0.view.window === window })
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

    @Test func replacingCalculatorKeepsWindowAndRestoresNativeSizeAfterSkins() throws {
        _ = NSApplication.shared
        let initial = NSViewController()
        initial.view = CalculatorKeyboardView()
        let workspace = CalculatorWorkspace(calculator: initial, defaults: nil)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 510, height: 850),
                              styleMask: [.titled, .resizable, .fullSizeContentView],
                              backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        workspace.install(in: window)
        let split = try #require(window.contentView as? NSSplitView)
        let accessory = try #require(window.titlebarAccessoryViewControllers.first)
        let nativeFrame = window.frame
        let nativeMinimum = window.contentMinSize
        #expect(window.makeFirstResponder(initial.view))
        for width: CGFloat in [320, 420] {
            let skin = NSViewController()
            skin.view = NSView()
            workspace.replaceCalculator(with: skin, native: false)
            let frame = window.frame
            workspace.applySkin(size: NSSize(width: width, height: 540))
            #expect(window.frame.width == width)
            #expect(window.contentMinSize.width == width)
            #expect(window.frame.minX == frame.minX)
            #expect(window.frame.maxY == frame.maxY)
            #expect(split.arrangedSubviews.count == 1 && split.arrangedSubviews.first === skin.view)
        }
        let next = NSViewController()
        next.view = HP48GXKeyboardPanel(frame: .zero)
        workspace.replaceCalculator(with: next, native: true)
        #expect(window.contentViewController === workspace)
        #expect(window.titlebarAccessoryViewControllers.first === accessory)
        #expect(workspace.controls.window === window)
        #expect(initial.parent == nil && initial.view.window == nil)
        #expect(window.firstResponder !== initial.view)
        #expect(workspace.children.count == 1 && workspace.children.first === next)
        #expect(split.arrangedSubviews.count == 1 && split.arrangedSubviews.first === next.view)
        #expect(next.view.frame == split.bounds)
        #expect(window.contentMinSize == nativeMinimum)
        if let screen = window.screen, screen.visibleFrame.contains(nativeFrame) {
            #expect(window.frame == nativeFrame)
        }
        let restored = window.frame
        workspace.replaceCalculator(with: initial, native: true)
        #expect(window.frame == restored)
        #expect(window.makeFirstResponder(initial.view))
    }

    @Test func replacingSessionDiscardsHiddenAndDockedPanelsWithoutChangingPreferences() throws {
        _ = NSApplication.shared
        let name = "Mac50g.WorkspaceTests." + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let initial = NSViewController()
        initial.view = NSView()
        let workspace = CalculatorWorkspace(calculator: initial, defaults: defaults)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 520, height: 820),
                              styleMask: [.titled, .resizable, .fullSizeContentView],
                              backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        workspace.install(in: window)
        let screen = try #require(window.screen ?? NSScreen.main)
        guard screen.visibleFrame.width >= 821 else { return }
        var panels = [WorkspaceTool: WorkspacePanel]()
        workspace.makePanel = { tool in
            let content = NSViewController()
            content.view = NSTextView()
            let panel = WorkspacePanel(tool: tool, content: content)
            panels[tool] = panel
            return panel
        }
        workspace.show(.assistant)
        workspace.toggle(.assistant)
        if screen.visibleFrame.width >= 1700 {
            window.setContentSize(NSSize(width: 850, height: 820))
        }
        workspace.show(.printer)
        let printer = try #require(panels[.printer])
        let assistant = try #require(panels[.assistant])
        let width = printer.view.frame.width
        let originalFrame = window.frame
        let calculatorWidth = initial.view.frame.width
        #expect(defaults.double(forKey: "workspace.printer.width") == Double(width))
        #expect(window.makeFirstResponder(printer.children.first?.view))
        let next = NSViewController()
        next.view = HP48GXKeyboardPanel(frame: .zero)
        workspace.replaceCalculator(with: next, native: true)
        #expect(printer.parent == nil && printer.view.window == nil)
        #expect(printer.onHide == nil && assistant.onHide == nil)
        #expect(workspace.placement(of: .printer) == .hidden && workspace.controls.printer.state == .off)
        #expect(defaults.string(forKey: "workspace.printer.placement") == "docked")
        #expect(defaults.string(forKey: "workspace.assistant.placement") == "hidden")
        #expect(defaults.double(forKey: "workspace.printer.width") == Double(width))
        workspace.focusCalculator = { [weak next, weak window] in window?.makeFirstResponder(next?.view) }
        workspace.restorePanels()
        let replacement = try #require(panels[.printer])
        #expect(replacement !== printer && replacement.view.window === window)
        #expect(next.view.frame.width == calculatorWidth)
        #expect(replacement.view.frame.width == width)
        if screen.visibleFrame.contains(originalFrame) { #expect(window.frame == originalFrame) }
        #expect(workspace.controls.printer.state == .on)
        #expect(window.makeFirstResponder(replacement.children.first?.view))
        press(replacement.closeButton)
        #expect(window.firstResponder === next.view)
        workspace.show(.assistant)
        #expect(panels[.assistant] !== assistant)
    }

    @Test func unavailableAssistantRetainsItsInMemoryPlacementUntilTheNextSession() throws {
        _ = NSApplication.shared
        let controller = CalculatorWindowController(
            session: EmulatorSession(persistenceEnabled: false, audioEnabled: false), restoreLayout: false)
        let window = try #require(controller.window)
        defer { window.close() }
        let screen = try #require(window.screen ?? NSScreen.main)
        guard screen.visibleFrame.width >= 821 else { return }
        let workspace = controller.workspace
        workspace.makePanel = { tool in
            let content = NSViewController()
            content.view = NSView()
            return WorkspacePanel(tool: tool, content: content)
        }
        workspace.show(.assistant)
        for available in [false, true] {
            let next = NSViewController()
            next.view = NSView()
            workspace.replaceCalculator(with: next, native: true)
            workspace.assistantAvailable = available
            workspace.restorePanels()
            #expect(workspace.placement(of: .assistant) == (available ? .docked : .hidden))
        }
    }

    @Test func panelSwitchesFollowClicksCommandsAndCloseButtons() throws {
        _ = NSApplication.shared
        let controller = CalculatorWindowController(
            session: EmulatorSession(persistenceEnabled: false, audioEnabled: false), restoreLayout: false)
        let window = try #require(controller.window)
        defer { window.close() }
        let workspace = controller.workspace
        let controls = workspace.controls
        #expect(controls.printer.state == .off && controls.assistant.state == .off)
        // Undo the automatic NSButton toggle while there is no panel factory.
        press(controls.assistant)
        #expect(controls.assistant.state == .off)
        workspace.assistantAvailable = false
        #expect(!controls.assistant.isEnabled && controls.printer.isEnabled)
        workspace.assistantAvailable = true
        let screen = try #require(window.screen ?? NSScreen.main)
        guard screen.visibleFrame.width >= 821 else { return }
        workspace.makePanel = { tool in
            let content = NSViewController()
            content.view = NSView()
            return WorkspacePanel(tool: tool, content: content)
        }
        press(controls.printer)
        #expect(controls.printer.state == .on && workspace.placement(of: .printer) == .docked)
        let split = try #require(window.contentView as? NSSplitView)
        let panel = try #require(workspace.children.compactMap { $0 as? WorkspacePanel }.first)
        #expect(panel.view.window === window)
        press(controls.assistant)
        #expect(controls.assistant.state == .on && workspace.placement(of: .assistant) == .docked)
        #expect(controls.printer.state == (screen.visibleFrame.width >= 1182 ? .on : .off))
        #expect(split.arrangedSubviews.allSatisfy { $0.window === window })
        workspace.toggle(.assistant)
        #expect(controls.assistant.state == .off)
        workspace.show(.printer)
        #expect(controls.printer.state == .on)
        press(panel.closeButton)
        #expect(controls.printer.state == .off && workspace.placement(of: .printer) == .hidden)
        #expect(window.toolbar == nil)
    }

    @Test func keyboardStaysBetweenCalculatorAndAssistantInEitherOpeningOrder() throws {
        _ = NSApplication.shared
        let calculator = NSViewController()
        calculator.view = NSView()
        let workspace = CalculatorWorkspace(calculator: calculator, defaults: nil)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 500, height: 820),
                              styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        workspace.install(in: window)
        let split = try #require(window.contentView as? NSSplitView)
        let screen = try #require(window.screen ?? NSScreen.main)
        let divider = split.dividerThickness
        let capacity = WorkspaceGeometry.panelCapacity(width: screen.visibleFrame.width, calculator: 460, divider: divider)
        guard capacity > 0 else { return }
        var panels = [WorkspaceTool: WorkspacePanel]()
        workspace.makePanel = { tool in
            let content = NSViewController()
            content.view = NSView()
            let panel = WorkspacePanel(tool: tool, content: content)
            panels[tool] = panel
            return panel
        }
        for assistantFirst in [true, false] {
            if assistantFirst { workspace.show(.assistant) }
            press(workspace.controls.keyboard)
            let keyboard = try #require(panels[.keyboard])
            let body = try #require(keyboard.children.first?.view)
            split.layoutSubtreeIfNeeded()
            #expect(workspace.controls.keyboard.state == .on)
            #expect(keyboard.view.frame.minX == calculator.view.frame.maxX + divider)
            #expect(keyboard.closeButton.superview == nil)
            #expect(body.frame.minY == max(30, keyboard.view.safeAreaInsets.top))
            #expect(body.frame.width == keyboard.view.bounds.width)
            #expect(body.frame.maxY == keyboard.view.bounds.maxY)
            #expect(window.contentLayoutRect.contains(body.convert(body.bounds, to: nil)))
            if !assistantFirst { workspace.show(.assistant) }
            let assistant = try #require(panels[.assistant])
            if capacity == 1 {
                #expect(split.arrangedSubviews.last === (assistantFirst ? keyboard.view : assistant.view))
            } else {
                #expect(split.arrangedSubviews == [calculator.view, keyboard.view, assistant.view])
                #expect(keyboard.view.frame.minX == calculator.view.frame.maxX + divider)
                #expect(assistant.view.frame.minX == keyboard.view.frame.maxX + divider)
                workspace.show(.printer)
                let printer = try #require(panels[.printer])
                var expected = [printer.view, calculator.view, keyboard.view]
                if capacity == 3 { expected.append(assistant.view) }
                #expect(split.arrangedSubviews == expected)
                #expect(workspace.controls.assistant.state == (capacity == 3 ? .on : .off))
                #expect(calculator.view.frame.width >= 460)
                #expect(keyboard.view.frame.width >= WorkspaceTool.minimumWidth)
            }
            for tool in WorkspaceTool.allCases { workspace.show(tool, as: .hidden) }
            #expect(workspace.controls.keyboard.state == .off)
            #expect(split.arrangedSubviews == [calculator.view])
        }
    }

    @Test func keyboardRestoresItsWidthAndSkipsUnsupportedSessions() throws {
        _ = NSApplication.shared
        let name = "Mac50g.WorkspaceTests." + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        defaults.set("docked", forKey: "workspace.keyboard.placement")
        defaults.set(390, forKey: "workspace.keyboard.width")
        let calculator = NSViewController()
        calculator.view = NSView()
        let workspace = CalculatorWorkspace(calculator: calculator, defaults: defaults)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 911, height: 820),
                              styleMask: [.titled, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        workspace.install(in: window)
        let split = try #require(window.contentView as? NSSplitView)
        let screen = try #require(window.screen ?? NSScreen.main)
        guard screen.visibleFrame.width >= 911 else { return }
        workspace.makePanel = { tool in
            let content = NSViewController()
            content.view = NSView()
            return WorkspacePanel(tool: tool, content: content)
        }
        workspace.restorePanels()
        #expect(split.arrangedSubviews.last?.frame.width == 390)
        split.setPosition(500, ofDividerAt: 0)
        split.layoutSubtreeIfNeeded()
        let width = split.bounds.width - 500 - split.dividerThickness
        #expect(defaults.double(forKey: "workspace.keyboard.width") == Double(width))
        for available in [false, true] {
            let next = NSViewController()
            next.view = NSView()
            workspace.replaceCalculator(with: next, native: true)
            workspace.keyboardAvailable = available
            workspace.restorePanels()
            #expect(workspace.controls.keyboard.state == (available ? .on : .off))
            #expect(workspace.placement(of: .keyboard) == (available ? .docked : .hidden))
            #expect(defaults.string(forKey: "workspace.keyboard.placement") == "docked")
            #expect(next.view.frame.width == 500)
            if available { #expect(split.arrangedSubviews.last?.frame.width == width) }
        }
        press(workspace.controls.keyboard)
        #expect(defaults.string(forKey: "workspace.keyboard.placement") == "hidden")
    }

    @Test func dockedPrinterSharesItsToolbarWithWorkspaceActions() throws {
        _ = NSApplication.shared
        let printer = PrinterViewController(session: EmulatorSession(persistenceEnabled: false, audioEnabled: false))
        let panel = WorkspacePanel(tool: .printer, content: printer)
        _ = panel.view
        let body = try #require(printer.view as? PrinterPanelView)
        let close = panel.closeButton
        #expect(close.superview === body)
        for width: CGFloat in [360, 380] {
            panel.view.setFrameSize(NSSize(width: width, height: 968))
            for text in [false, true] {
                body.showText(text)
                panel.view.layoutSubtreeIfNeeded()
                #expect(body.frame == panel.view.bounds)
                #expect(body.scroll.frame.minY == 44)
                #expect(body.follow.frame.maxX <= close.frame.minX)
                #expect(!close.frame.isEmpty && body.bounds.contains(close.frame))
                #expect(close.frame.maxY <= body.scroll.frame.minY)
            }
        }
        var hidden = false
        panel.onHide = { hidden = true }
        press(close)
        #expect(hidden)
    }

    @Test func printerControlsStayBelowWindowButtonsWhenDocked() throws {
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let controller = CalculatorWindowController(session: session, restoreLayout: false)
        let printer = PrinterViewController(session: session)
        let window = try #require(controller.window)
        defer { window.close() }
        let split = try #require(window.contentView as? NSSplitView)
        let screen = try #require(window.screen ?? NSScreen.main)
        let needed = window.contentMinSize.width + WorkspaceTool.minimumWidth + split.dividerThickness
        guard screen.visibleFrame.width >= needed else { return }
        let workspace = controller.workspace
        let panel = WorkspacePanel(tool: .printer, content: printer)
        workspace.makePanel = { _ in panel }
        workspace.show(.printer)
        try #require(workspace.placement(of: .printer) == .docked)
        let body = try #require(printer.view as? PrinterPanelView)
        for width: CGFloat in [380, 360] {
            split.setPosition(width, ofDividerAt: 0)
            split.layoutSubtreeIfNeeded()
            #expect(body.convert(body.bounds, to: nil).maxY == window.contentLayoutRect.maxY)
            for control in [body.mode, body.follow, panel.closeButton] as [NSView] {
                let rect = control.convert(control.bounds, to: nil)
                #expect(!rect.isEmpty && window.contentLayoutRect.contains(rect))
            }
        }
    }

    @Test func assistantHeaderUsesFreeTitlebarSpace() throws {
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let controller = CalculatorWindowController(session: session, restoreLayout: false)
        let window = try #require(controller.window)
        defer { window.close() }
        let split = try #require(window.contentView as? NSSplitView)
        let root = try #require(split.superview)
        let content = NSViewController()
        content.view = NSView()
        let panel = WorkspacePanel(tool: .assistant, content: content)
        controller.workspace.makePanel = { _ in panel }
        let screen = try #require(window.screen ?? NSScreen.main)
        guard screen.visibleFrame.width >= window.contentMinSize.width + 420 + split.dividerThickness else { return }
        for width: CGFloat in [360, 420] {
            controller.workspace.show(.assistant)
            split.setPosition(split.bounds.width - width - split.dividerThickness, ofDividerAt: 0)
            root.layoutSubtreeIfNeeded()
            #expect(panel.view.frame.width == width)
            let close = panel.closeButton
            let rect = close.convert(close.bounds, to: root)
            let hit = root.hitTest(NSPoint(x: rect.midX, y: rect.midY))
            #expect(hit === close)
            let offset = window.windowTitlebarLayoutDirection == .rightToLeft ? panel.view.safeAreaInsets.top : 0
            #expect(content.view.frame.minY == offset + 44)
            #expect(abs(close.convert(close.bounds, to: panel.view).midY - (offset + 22)) <= 0.5)
            #expect(window.contentLayoutRect.contains(content.view.convert(content.view.bounds, to: nil)))
            press(close)
            #expect(controller.workspace.placement(of: .assistant) == .hidden)
        }
    }

    @Test func assistantAvoidsRightHandWindowButtons() throws {
        final class RightHandWindow: NSWindow {
            override var windowTitlebarLayoutDirection: NSUserInterfaceLayoutDirection { .rightToLeft }
        }
        _ = NSApplication.shared
        let window = RightHandWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 580),
                                     styleMask: [.titled, .closable, .fullSizeContentView],
                                     backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        let content = NSViewController()
        content.view = NSView()
        let panel = WorkspacePanel(tool: .assistant, content: content)
        window.contentViewController = panel
        panel.view.layoutSubtreeIfNeeded()
        #expect(panel.view.safeAreaInsets.top > 0)
        #expect(content.view.frame.minY == panel.view.safeAreaInsets.top + 44)
        #expect(window.contentLayoutRect.contains(panel.closeButton.convert(panel.closeButton.bounds, to: nil)))
    }

    @Test func closingAndReopeningKeepsContentsAndCalculatorFrame() throws {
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
            let content = NSViewController()
            content.view = NSTextView()
            let panel = WorkspacePanel(tool: tool, content: content)
            panels[tool] = panel
            return panel
        }
        defer { window.close() }
        workspace.applySkin(size: NSSize(width: 420, height: 720))
        window.center()
        func keyboardFrame() -> NSRect {
            window.contentView?.layoutSubtreeIfNeeded()
            return window.convertToScreen(keyboard.convert(keyboard.safeAreaRect, to: nil))
        }
        func contentHeight(_ tool: WorkspaceTool) -> CGFloat {
            let usesTitlebar = tool == .assistant && window.windowTitlebarLayoutDirection == .leftToRight
            return (usesTitlebar ? split.bounds.height : window.contentLayoutRect.height) - 44 - 8
        }
        let initial = keyboardFrame()
        #expect(initial.width == 420)
        #expect(initial.height == 720)
        #expect(window.contentLayoutRect == keyboard.convert(keyboard.safeAreaRect, to: nil))
        for tool in [WorkspaceTool.printer, .assistant] {
            workspace.toggle(tool)
            let panel = try #require(panels[tool])
            let content = try #require(panel.children.first?.view as? NSTextView)
            content.string = "草稿"
            if screen.width >= 1300 {
                #expect(keyboardFrame() == initial)
                #expect(content.window === window)
                #expect(panel.view.frame.width == tool.defaultWidth)
                #expect(window.contentLayoutRect.contains(content.convert(content.bounds, to: nil)))
                #expect(content.frame.height == contentHeight(tool))
                #expect(content.frame.minX == 8)
                #expect(content.frame.maxX == panel.view.bounds.maxX - 8)
                #expect(tool == .printer ? split.arrangedSubviews.first === panel.view :
                            split.arrangedSubviews.last === panel.view)
                #expect(window.makeFirstResponder(content))
            }
            press(panel.closeButton)
            #expect(workspace.placement(of: tool) == .hidden)
            #expect(content.window == nil)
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
                #expect(body.frame.height == contentHeight(panel.tool))
            }
            let width = try #require(panels[.printer]?.view.frame.width)
            #expect(width == 410)
            workspace.toggle(.printer)
            workspace.toggle(.printer)
            #expect(panels[.printer]?.view.frame.width == width)
        }
        workspace.show(.assistant)
        #expect(workspace.placement(of: .assistant) == .docked)
        #expect(panels[.assistant]?.view.window === window)
        press(try #require(panels[.assistant]?.closeButton))
        #expect(workspace.placement(of: .assistant) == .hidden)
    }
}
