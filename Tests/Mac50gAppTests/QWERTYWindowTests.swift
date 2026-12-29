import AppKit
import Emu48LegacyCore
@testable import Mac50g
import Mac50gL10n
import XCTest

final class QWERTYWindowTests: XCTestCase {
    @MainActor
    func testKeyboardMenuAndToggleFollowTheActiveModel() async throws {
        let app = NSApplication.shared
        let original = app.mainMenu
        let originalWindows = app.windowsMenu
        let delegate = AppDelegate()
        defer {
            NotificationCenter.default.removeObserver(delegate)
            app.mainMenu = original
            app.windowsMenu = originalWindows
        }
        delegate.configureMenus()
        let menu = try XCTUnwrap(app.mainMenu?.items.compactMap(\.submenu).flatMap(\.items)
            .first { $0.action == NSSelectorFromString("showKeyboard:") })
        for model in [HPEmu48LegacyModel48GX, HPEmu48LegacyModel50g] {
            let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                          model: model, applicationSupport: nil)
            let controller = CalculatorWindowController(session: session, restoreLayout: false)
            delegate.bindCalculator(controller)
            let window = try XCTUnwrap(controller.window)
            defer { window.close() }
            let workspace = controller.workspace
            let supported = model == HPEmu48LegacyModel50g
            XCTAssertEqual(workspace.controls.keyboard.isEnabled, supported)
            XCTAssertEqual(delegate.validateMenuItem(menu), supported)
            XCTAssertEqual(menu.title, L10n.app("menu.show", WorkspaceTool.keyboard.title))
            guard supported, (window.screen ?? NSScreen.main)?.visibleFrame.width ?? 0 >= 821 else { continue }
            workspace.controls.keyboard.performClick(nil)
            XCTAssertEqual(workspace.placement(of: .keyboard), .docked)
            let panel = try XCTUnwrap(workspace.children.compactMap { $0 as? WorkspacePanel }.first)
            let keyboard = try XCTUnwrap(panel.children.first?.view as? QWERTYPanelView)
            let calculator = try XCTUnwrap(workspace.children.compactMap { $0 as? CalculatorViewController }.first)
            let face = try XCTUnwrap(calculator.view.subviews.compactMap { $0 as? CalculatorFaceView }.first)
            if window.windowTitlebarLayoutDirection != .rightToLeft {
                window.contentView?.layoutSubtreeIfNeeded()
                XCTAssertTrue(face.indicators.superview === panel.view)
                XCTAssertTrue(panel.view.bounds.contains(face.indicators.frame))
                XCTAssertLessThanOrEqual(face.indicators.frame.maxY, keyboard.frame.minY)
            }
            for phase in [ForegroundControlPhase.operating, .releasing, .idle] {
                controller.updateControl(phase)
                XCTAssertEqual(keyboard.isInputEnabled, phase == .idle)
            }
            XCTAssertTrue(delegate.validateMenuItem(menu))
            XCTAssertEqual(menu.title, L10n.app("menu.hide", WorkspaceTool.keyboard.title))
            XCTAssertTrue(app.sendAction(try XCTUnwrap(menu.action), to: delegate, from: menu))
            XCTAssertEqual(workspace.placement(of: .keyboard), .hidden)
            XCTAssertEqual(workspace.controls.keyboard.state, .off)
            XCTAssertNil(keyboard.window)
            XCTAssertTrue(face.indicators.superview === face)
        }
    }

    #if DEBUG
    @MainActor
    func testControlLockFocusHandoffAndQWERTYButtonsOnROM() async throws {
        _ = NSApplication.shared
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let session = pair.foreground
        let root = CalculatorKeyboardView()
        let keypad = HP50gKeyboardPanel()
        let body = QWERTYPanelView(frame: .zero)
        let editor = NSTextView()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 840),
                              styleMask: .borderless, backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        defer { window.close() }
        for view in [root, body, editor] as [NSView] { window.contentView?.addSubview(view) }
        // An offscreen XCTest window cannot become key. Keep the real responder and ROM checks.
        let routing = CalculatorKeyboardCoordinator(session: session, rootView: root, panel: keypad,
                                                   inputReady: { session, _ in session.hasLoadedROM })
        defer { routing.cancelInput() }
        routing.connect(body)
        XCTAssertTrue(window.makeFirstResponder(editor))
        let before = pair.nativeTrace.count
        let q = try XCTUnwrap(body.button(for: "Q"))
        routing.setUserInputLocked(true)
        q.performClick(nil)
        routing.setUserInputLocked(false)
        routing.permitsManualInput = { false }
        q.performClick(nil)
        XCTAssertTrue(window.firstResponder === editor)
        XCTAssertEqual(pair.nativeTrace.count, before)
        routing.permitsManualInput = { true }
        for input in ["\"\"", "Q", "⇧", "W", "E", "R", "T", "Y", "ENTER"] {
            let button = try XCTUnwrap(body.button(for: input))
            button.performClick(nil)
        }
        XCTAssertTrue(window.firstResponder === root)
        XCTAssertTrue(editor.string.isEmpty)
        _ = try await pair.screen(background: false, containing: ["QwERTY"])
        XCTAssertTrue(session.confirmKeyboardRelease())
        if let directory = ProcessInfo.processInfo.environment["MAC50G_QWERTY_ARTIFACTS"] {
            try await captureWindow(session: session, in: URL(fileURLWithPath: directory))
        }
    }

    @MainActor
    private func captureWindow(session: EmulatorSession, in folder: URL) async throws {
        let saved = L10n.preference
        let controller = CalculatorWindowController(session: session, restoreLayout: false)
        let window = try XCTUnwrap(controller.window)
        defer { window.close(); L10n.preference = saved }
        let workspace = controller.workspace
        let delegate = AppDelegate()
        delegate.bindCalculator(controller)
        let calculator = try XCTUnwrap(workspace.children.compactMap { $0 as? CalculatorViewController }.first)
        calculator.startSession()
        try await Task.sleep(for: .milliseconds(300))
        window.setContentSize(NSSize(width: 1121, height: 905))
        workspace.show(.keyboard, restoring: true)
        let frame = try XCTUnwrap(window.contentView?.superview)
        for language in [LanguagePreference.english, .simplifiedChinese] {
            L10n.preference = language
            frame.layoutSubtreeIfNeeded()
            let bitmap = try XCTUnwrap(frame.bitmapImageRepForCachingDisplay(in: frame.bounds))
            frame.cacheDisplay(in: frame.bounds, to: bitmap)
            try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
                .write(to: folder.appendingPathComponent("workspace-\(L10n.language).png"))
        }
    }
    #endif
}
