import AppKit
import Emu48LegacyCore
import Mac50gL10n
import Mac50gHost
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct KeyboardPreferencesTests {
    @Test func gxKeepsPreferencesMenuAndDisablesOnlyUnsupportedDevices() throws {
        let app = NSApplication.shared
        let original = app.mainMenu
        let windows = app.windowsMenu
        let delegate = AppDelegate()
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false, model: HPEmu48LegacyModel48GX)
        let calculator = CalculatorWindowController(session: session, restoreLayout: false)
        defer {
            calculator.close()
            NotificationCenter.default.removeObserver(delegate)
            app.mainMenu = original
            app.windowsMenu = windows
        }
        delegate.bindCalculator(calculator)
        delegate.configureMenus()
        let items = try #require(app.mainMenu).items.compactMap(\.submenu).flatMap(\.items)
        let settings = try #require(items.first { $0.action == NSSelectorFromString("showPreferences:") })
        #expect(settings.target === delegate)
        #expect(settings.keyEquivalent == ",")
        #expect(settings.keyEquivalentModifierMask == .command)
        #expect(delegate.validateMenuItem(settings))
        for selector in ["newSDCard:", "insertSDCard:", "ejectSDCard:"] {
            let item = try #require(items.first { $0.action == NSSelectorFromString(selector) })
            #expect(!delegate.validateMenuItem(item))
        }
    }

    @Test func changingKeyboardAvailabilityPreservesGeneralAndAudioAndCancelsRecording() throws {
        _ = NSApplication.shared
        var writes = 0
        let keyboard = KeyboardPreferencesViewController(
            readConfiguration: { .defaults(mode: .custom) }, writeConfiguration: { _ in writes += 1 },
            reservedReason: { _ in nil }, cancelCalculatorInput: {},
            activeInterfaceDescription: { "HP 50g" })
        let settings = PreferencesWindowController(keyboardViewController: keyboard)
        let window = try #require(settings.window)
        defer { window.close() }
        let general = try #require(window.contentViewController)
        let toolbar = try #require(window.toolbar)
        let audioTab = try #require(toolbar.items.first { $0.itemIdentifier.rawValue == "Audio" })
        let keyTab = try #require(toolbar.items.first { $0.itemIdentifier.rawValue == "Keyboard" })
        let keyboardAction = try #require(keyTab.action)
        settings.keyboardEditingEnabled = false
        toolbar.validateVisibleItems()
        #expect(!keyTab.isEnabled)
        #expect(keyTab.toolTip == L10n.settings("keyboard.unavailable"))
        #expect(window.contentViewController === general)
        let audioAction = try #require(audioTab.action)
        #expect(NSApp.sendAction(audioAction, to: audioTab.target, from: audioTab))
        let audio = try #require(window.contentViewController)
        #expect(audio is AudioPreferencesViewController)
        _ = NSApp.sendAction(keyboardAction, to: keyTab.target, from: keyTab)
        #expect(window.contentViewController === audio)
        settings.keyboardEditingEnabled = true
        #expect(window.contentViewController === audio)
        #expect(keyTab.isEnabled && keyTab.toolTip == nil)
        #expect(NSApp.sendAction(keyboardAction, to: keyTab.target, from: keyTab))
        #expect(window.contentViewController === keyboard)
        try button("shortcut.add", in: descendants(keyboard.view)).performClick(nil)
        try sendKey(98, window: window)
        settings.keyboardEditingEnabled = false
        #expect(window.contentViewController === general)
        #expect(toolbar.selectedItemIdentifier?.rawValue == "General")
        #expect(!window.styleMask.contains(.resizable))
        #expect(writes == 0)
        settings.keyboardEditingEnabled = true
        #expect(NSApp.sendAction(keyboardAction, to: keyTab.target, from: keyTab))
        #expect(try button("shortcut.add", in: descendants(keyboard.view)).isEnabled)
    }

    @Test func editTransactionPreservesIdentityAndRemovalHasNoFallback() throws {
        _ = NSApplication.shared
        var config = KeyboardShortcutConfiguration.defaults(mode: .custom)
        var writes = 0
        let controller = KeyboardPreferencesViewController(
            readConfiguration: { config },
            writeConfiguration: { config = $0; writes += 1 },
            reservedReason: { _ in nil }, cancelCalculatorInput: {},
            activeInterfaceDescription: { "Test" })
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 760, height: 700),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = controller
        defer { window.close() }
        let views = descendants(controller.view)
        let search = try #require(views.compactMap { $0 as? NSSearchField }.first)
        let table = try #require(views.compactMap { $0 as? NSTableView }.first)
        #expect(table.numberOfRows == 51)
        search.stringValue = "ALPHA"
        controller.controlTextDidChange(Notification(name: NSControl.textDidChangeNotification, object: search))
        #expect(table.numberOfRows == 1)
        let oldBindings = config.bindings
        try button("shortcut.add", in: views).performClick(nil)
        let recorder = try #require(views.compactMap { $0 as? ShortcutRecorderView }.first)
        try sendKey(98, window: window)
        #expect(config.bindings == oldBindings)
        #expect(writes == 0)
        try button("shortcut.save", in: views).performClick(nil)
        let added = try #require(config.bindings.first { $0.stroke.keyCode == 98 })
        #expect(added.target == .alpha)
        #expect(writes == 1)
        try button("shortcut.edit", in: views).performClick(nil)
        try sendKey(100, window: window)
        try button("shortcut.save", in: views).performClick(nil)
        #expect(config.bindings.first { $0.id == added.id }?.stroke.keyCode == 100)
        #expect(try ShortcutResolver(configuration: config).target(for: .init(keyCode: 98)) == nil)
        try button("shortcut.remove", in: views).performClick(nil)
        #expect(try ShortcutResolver(configuration: config).target(for: .init(keyCode: 100)) == nil)
        #expect(!recorder.isRecording)
    }

    @Test func cancelledRecordingAndFailedSaveDoNotChangeConfiguration() throws {
        _ = NSApplication.shared
        let config = KeyboardShortcutConfiguration.defaults(mode: .custom)
        var writes = 0
        let controller = KeyboardPreferencesViewController(
            readConfiguration: { config },
            writeConfiguration: { _ in writes += 1; throw NSError(domain: "Test", code: 1) },
            reservedReason: { _ in nil }, cancelCalculatorInput: {},
            activeInterfaceDescription: { "Test" })
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 760, height: 700),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentViewController = controller
        defer { window.close() }
        let views = descendants(controller.view)
        try button("shortcut.add", in: views).performClick(nil)
        try sendKey(98, window: window)
        try button("shortcut.cancel", in: views).performClick(nil)
        #expect(writes == 0)
        try button("shortcut.add", in: views).performClick(nil)
        try sendKey(98, window: window)
        try button("shortcut.save", in: views).performClick(nil)
        #expect(writes == 1)
        #expect(config.bindings.allSatisfy { $0.stroke.keyCode != 98 })
        try button("shortcut.cancel", in: views).performClick(nil)
        #expect(try button("shortcut.add", in: views).isEnabled)
    }

    @Test func languagePopupUpdatesOpenSettingsWithoutReplacingTheEditor() throws {
        _ = NSApplication.shared
        let original = L10n.preference
        defer { L10n.preference = original }
        L10n.preference = .english
        let config = KeyboardShortcutConfiguration.defaults(mode: .custom)
        var writes = 0
        let keyboard = KeyboardPreferencesViewController(
            readConfiguration: { config }, writeConfiguration: { _ in writes += 1 },
            reservedReason: { _ in nil }, cancelCalculatorInput: {},
            activeInterfaceDescription: { "HP 50g" })
        let settings = PreferencesWindowController(keyboardViewController: keyboard)
        let window = try #require(settings.window)
        defer { window.close() }
        let general = try #require(window.contentViewController)
        let popup = try #require(descendants(general.view).compactMap { $0 as? NSPopUpButton }
            .first { $0.identifier?.rawValue == "settings.language" })
        let toolbar = try #require(window.toolbar)
        let identifiers = toolbar.items.map(\.itemIdentifier)
        #expect(window.title == "Settings")
        #expect(toolbar.items.map(\.label) == ["General", "Audio", "Keyboard", "Printer"])
        #expect(popup.itemTitles == ["Follow System", "简体中文", "English"])
        #expect(popup.titleOfSelectedItem == "English")
        popup.selectItem(at: 1)
        #expect(popup.sendAction(popup.action, to: popup.target))
        #expect(L10n.preference == .simplifiedChinese)
        #expect(window.title == "设置")
        #expect(window.contentViewController === general)
        #expect(popup.itemTitles == ["跟随系统", "简体中文", "English"])
        #expect(toolbar.items.map(\.itemIdentifier) == identifiers)
        #expect(toolbar.items.map(\.label) == ["通用", "音频", "键盘", "打印机"])

        let printerTab = try #require(toolbar.items.first { $0.itemIdentifier.rawValue == "Printer" })
        let printerAction = try #require(printerTab.action)
        #expect(NSApp.sendAction(printerAction, to: printerTab.target, from: printerTab))
        let printer = try #require(window.contentViewController as? PrinterPreferencesViewController)
        let mode = try #require(descendants(printer.view).compactMap { $0 as? NSSegmentedControl }.first)
        #expect(mode.label(forSegment: 0) == "纸带")

        let audioTab = try #require(toolbar.items.first { $0.itemIdentifier.rawValue == "Audio" })
        let audioAction = try #require(audioTab.action)
        #expect(NSApp.sendAction(audioAction, to: audioTab.target, from: audioTab))
        let audio = try #require(window.contentViewController)
        let mute = try #require(descendants(audio.view).compactMap { $0 as? NSButton }.first)
        #expect(mute.title == "静音")

        let tab = try #require(toolbar.items.first { $0.itemIdentifier.rawValue == "Keyboard" })
        let action = try #require(tab.action)
        #expect(NSApp.sendAction(action, to: tab.target, from: tab))
        window.setContentSize(window.contentMinSize)
        let views = descendants(keyboard.view)
        let search = try #require(views.compactMap { $0 as? NSSearchField }.first)
        let table = try #require(views.compactMap { $0 as? NSTableView }.first)
        for query in ["leftShift", "左换挡"] {
            search.stringValue = query
            keyboard.controlTextDidChange(Notification(name: NSControl.textDidChangeNotification, object: search))
            #expect(table.numberOfRows == 1)
        }
        try button("shortcut.add", in: views).performClick(nil)
        let recorder = try #require(views.compactMap { $0 as? ShortcutRecorderView }.first)
        try sendKey(98, window: window)
        #expect(try button("shortcut.save", in: views).title == "保存")
        L10n.preference = .english
        window.layoutIfNeeded()
        #expect(mode.label(forSegment: 0) == "Paper")
        #expect(mute.title == "Mute audio output")
        #expect(try button("shortcut.save", in: views).title == "Save")
        #expect(table.tableColumns.map(\.title) == ["HP Key", "Shortcuts", "Status"])
        #expect(window.contentViewController === keyboard)
        #expect(search.stringValue == "左换挡")
        #expect(table.numberOfRows == 1)
        #expect(recorder.candidate == HostKeyStroke(keyCode: 98))
        #expect(recorder.isRecording)
        #expect(writes == 0)
        recorder.cancelRecording()
        #expect(table.numberOfRows == 0)
    }

    private func descendants(_ view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }
    private func button(_ identifier: String, in views: [NSView]) throws -> NSButton {
        try #require(views.compactMap { $0 as? NSButton }.first { $0.identifier?.rawValue == identifier })
    }
    private func sendKey(_ code: UInt16, window: NSWindow) throws {
        let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero,
            modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
            characters: "", charactersIgnoringModifiers: "", isARepeat: false, keyCode: code))
        try #require(window.firstResponder).keyDown(with: event)
    }
}
