import AppKit
import Mac50gL10n
import Mac50gHost
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct KeyboardEventAdapterTests {
    @Test func normalizesOnlyPortableModifiersAndKeepsKeypadIdentity() throws {
        let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero,
            modifierFlags: [.shift, .control, .option, .command, .capsLock, .numericPad, .function],
            timestamp: 0, windowNumber: 0, context: nil, characters: "1",
            charactersIgnoringModifiers: "1", isARepeat: false, keyCode: 83))
        let stroke = KeyboardEventAdapter.stroke(for: event)
        #expect(stroke == HostKeyStroke(keyCode: 83, modifiers: .supported))
        let name = L10n.language == "zh-Hans" ? "小键盘 1" : "Keypad 1"
        #expect(KeyboardEventAdapter.displayName(for: stroke).contains(name))
        #expect(KeyboardEventAdapter.displayName(for: .init(keyCode: 90)) == "F20")
    }

    @Test func reservesDisabledMenuItemsWithoutPerformingActions() {
        let app = NSApplication.shared
        let originalMenu = app.mainMenu
        defer { app.mainMenu = originalMenu }
        let menu = NSMenu()
        let entry = NSMenuItem(title: "Test", action: nil, keyEquivalent: "")
        let submenu = NSMenu()
        let item = NSMenuItem(title: "Reserved Return", action: nil, keyEquivalent: "\r")
        item.keyEquivalentModifierMask = [.command, .option]
        item.isEnabled = false
        submenu.addItem(item)
        entry.submenu = submenu
        menu.addItem(entry)
        app.mainMenu = menu
        let reason = KeyboardEventAdapter.reservedReason(for: HostKeyStroke(keyCode: 36,
            modifiers: [.command, .option]))
        #expect(reason?.contains("Reserved Return") == true)
        #expect(KeyboardEventAdapter.reservedReason(for: HostKeyStroke(keyCode: 49, modifiers: .command)) != nil)
        #expect(KeyboardEventAdapter.reservedReason(for: HostKeyStroke(keyCode: 122)) == nil)
    }
}
