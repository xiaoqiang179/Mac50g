import AppKit
import Mac50gHost
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct KeyboardPreferencesTests {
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
        try button("Add…", in: views).performClick(nil)
        let recorder = try #require(views.compactMap { $0 as? ShortcutRecorderView }.first)
        try sendKey(98, window: window)
        #expect(config.bindings == oldBindings)
        #expect(writes == 0)
        try button("Save", in: views).performClick(nil)
        let added = try #require(config.bindings.first { $0.stroke.keyCode == 98 })
        #expect(added.target == .alpha)
        #expect(writes == 1)
        try button("Edit…", in: views).performClick(nil)
        try sendKey(100, window: window)
        try button("Save", in: views).performClick(nil)
        #expect(config.bindings.first { $0.id == added.id }?.stroke.keyCode == 100)
        #expect(try ShortcutResolver(configuration: config).target(for: .init(keyCode: 98)) == nil)
        try button("Remove", in: views).performClick(nil)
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
        try button("Add…", in: views).performClick(nil)
        try sendKey(98, window: window)
        try button("Cancel", in: views).performClick(nil)
        #expect(writes == 0)
        try button("Add…", in: views).performClick(nil)
        try sendKey(98, window: window)
        try button("Save", in: views).performClick(nil)
        #expect(writes == 1)
        #expect(config.bindings.allSatisfy { $0.stroke.keyCode != 98 })
        try button("Cancel", in: views).performClick(nil)
        #expect(try button("Add…", in: views).isEnabled)
    }

    private func descendants(_ view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }
    private func button(_ title: String, in views: [NSView]) throws -> NSButton {
        try #require(views.compactMap { $0 as? NSButton }.first { $0.title == title })
    }
    private func sendKey(_ code: UInt16, window: NSWindow) throws {
        let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero,
            modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
            characters: "", charactersIgnoringModifiers: "", isARepeat: false, keyCode: code))
        try #require(window.firstResponder).keyDown(with: event)
    }
}
