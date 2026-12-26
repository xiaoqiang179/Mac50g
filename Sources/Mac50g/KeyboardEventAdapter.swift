import AppKit
import Mac50gL10n
import Carbon
import Mac50gHost

/// Adapt AppKit events to stable physical key bindings without dispatching, simulating, or invoking menu actions.
@MainActor
enum KeyboardEventAdapter {
    static func stroke(for event: NSEvent) -> HostKeyStroke {
        HostKeyStroke(keyCode: event.keyCode, modifiers: modifiers(for: event.modifierFlags))
    }

    static func modifiers(for flags: NSEvent.ModifierFlags) -> HostKeyModifiers {
        var result: HostKeyModifiers = []
        if flags.contains(.shift) { result.insert(.shift) }
        if flags.contains(.control) { result.insert(.control) }
        if flags.contains(.option) { result.insert(.option) }
        if flags.contains(.command) { result.insert(.command) }
        return result
    }

    static func displayName(for stroke: HostKeyStroke) -> String {
        var prefix = ""
        if stroke.modifiers.contains(.control) { prefix += "⌃" }
        if stroke.modifiers.contains(.option) { prefix += "⌥" }
        if stroke.modifiers.contains(.shift) { prefix += "⇧" }
        if stroke.modifiers.contains(.command) { prefix += "⌘" }
        if let name = keypadKeyNames[stroke.keyCode] {
            return prefix + L10n.settings("key.keypad", name)
        }
        if let special = specialKeyNames[stroke.keyCode] { return prefix + special }
        if let key = translatedKey(stroke.keyCode, modifiers: []),
           !key.isEmpty, key.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) {
            return prefix + key.uppercased()
        }
        return prefix + L10n.settings("key.code", Int(stroke.keyCode))
    }

    static func reservedReason(for stroke: HostKeyStroke) -> String? {
        reservedReason(for: stroke) { modifiers in
            translatedKey(stroke.keyCode, modifiers: modifiers)
        }
    }

    /// Prefer AppKit’s active input source translation for real events and fall back to the same Carbon path.
    static func reservedReason(for event: NSEvent) -> String? {
        let stroke = stroke(for: event)
        return reservedReason(for: stroke) { modifiers in
            if event.type == .keyDown || event.type == .keyUp,
               let characters = event.characters(byApplyingModifiers: eventFlags(for: modifiers)),
               !characters.isEmpty {
                return characters
            }
            return translatedKey(stroke.keyCode, modifiers: modifiers)
        }
    }

    private static func reservedReason(
        for stroke: HostKeyStroke,
        translate: (HostKeyModifiers) -> String?
    ) -> String? {
        guard HostKeyStroke.isSupportedKeyCode(stroke.keyCode) else {
            return L10n.settings("error.unsupportedKey", Int(stroke.keyCode))
        }
        let characters = KeyCharacters(stroke: stroke, translate: translate)
        if let menu = NSApp?.mainMenu,
           let title = conflictingMenuTitle(in: menu, stroke: stroke, characters: characters) {
            return L10n.settings("error.menu", title)
        }
        if let reason = standardCommandReason(stroke, characters: characters) { return reason }
        return nil
    }

    @MainActor private struct KeyCharacters {
        let base: String
        let shifted: String
        let actual: String

        init(stroke: HostKeyStroke, translate: (HostKeyModifiers) -> String?) {
            // Command can switch layouts such as Dvorak–QWERTY. Retain it during menu matching.
            let command = stroke.modifiers.intersection(.command)
            base = translate(command) ?? specialKeyEquivalents[stroke.keyCode] ?? ""
            shifted = translate(command.union(.shift)) ?? base
            actual = translate(stroke.modifiers.subtracting(.control)) ?? shifted
        }

        func matches(_ key: String, required: HostKeyModifiers, actualModifiers: HostKeyModifiers) -> Bool {
            guard !key.isEmpty else { return false }
            var required = required
            // AppKit can encode Shift as an uppercase keyEquivalent even when the mask omits Shift.
            if key != key.lowercased() { required.insert(.shift) }
            if required == actualModifiers {
                let candidate = required.contains(.shift) ? shifted : base
                return key.caseInsensitiveCompare(candidate) == .orderedSame
                    || key.caseInsensitiveCompare(base) == .orderedSame
                    || key == actual
            }
            // Layouts may produce symbols such as “+” with Shift even when the menu has no extra Shift mask.
            if !required.contains(.shift), actualModifiers == required.union(.shift),
               key == shifted, key != base, key == key.lowercased() {
                return true
            }
            return false
        }
    }

    private static func conflictingMenuTitle(
        in menu: NSMenu,
        stroke: HostKeyStroke,
        characters: KeyCharacters
    ) -> String? {
        // Avoid update/performKeyEquivalent. Disabled, hidden, and dynamically enabled menus all reserve their shortcuts.
        for item in menu.items {
            let required = modifiers(for: item.keyEquivalentModifierMask)
            if characters.matches(item.keyEquivalent, required: required, actualModifiers: stroke.modifiers) {
                return item.title.isEmpty ? L10n.settings("key.untitledCommand") : item.title
            }
            if let submenu = item.submenu,
               let title = conflictingMenuTitle(in: submenu, stroke: stroke, characters: characters) {
                return title
            }
        }
        return nil
    }

    private static func standardCommandReason(_ stroke: HostKeyStroke, characters: KeyCharacters) -> String? {
        let flags = stroke.modifiers
        let base = characters.base.lowercased()
        let editing = L10n.settings("error.standardCommand")
        let system = L10n.settings("error.systemAction")
        if flags == .command, ["q", "w", ",", "o", "c", "v", "x", "a", "z", "s", "p", "h", "m", "n", "f", "g"].contains(base) {
            return editing
        }
        if flags == [.command, .shift], ["z", "v", "s", "w", "p", "g"].contains(base) {
            return editing
        }
        if flags == [.command, .option], ["c", "v", "w", "m", "h"].contains(base) {
            return editing
        }
        if flags == [.command, .option, .shift], base == "v" { return editing }
        if flags == .command || flags == [.command, .shift] {
            if [51, 117, 123, 124, 125, 126].contains(stroke.keyCode) { return editing }
            if base == "`" { return editing }
            if stroke.keyCode == 48 { return system } // App switching.
        }
        if stroke.keyCode == 49,
           flags == .command || flags == [.command, .option] || flags == .control
            || flags == [.control, .option] || flags == [.control, .command] {
            return system // Spotlight, input source switching, and Character Viewer.
        }
        if stroke.keyCode == 53, flags == [.command, .option] { return system }
        if flags == [.command, .control], base == "q" { return system }
        if flags == .control, [123, 124, 125, 126].contains(stroke.keyCode) { return system }
        if flags == [.command, .shift] || flags == [.command, .shift, .control] {
            if ["3", "4", "5", "6"].contains(base)
                || ["3", "4", "5", "6"].contains(characters.shifted) { return system }
        }
        // Missing layout data prevents a reliable menu check. Reject Command combinations during recording in that case.
        if flags.contains(.command), characters.base.isEmpty {
            return L10n.settings("error.layout")
        }
        return nil
    }

    private static func eventFlags(for modifiers: HostKeyModifiers) -> NSEvent.ModifierFlags {
        var result: NSEvent.ModifierFlags = []
        if modifiers.contains(.shift) { result.insert(.shift) }
        if modifiers.contains(.control) { result.insert(.control) }
        if modifiers.contains(.option) { result.insert(.option) }
        if modifiers.contains(.command) { result.insert(.command) }
        return result
    }

    private static func translatedKey(_ keyCode: UInt16, modifiers: HostKeyModifiers) -> String? {
        guard let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
              let property = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
        let data = Unmanaged<CFData>.fromOpaque(property).takeUnretainedValue()
        guard CFDataGetLength(data) >= MemoryLayout<UCKeyboardLayout>.size,
              let bytes = CFDataGetBytePtr(data) else { return nil }
        var carbonModifiers: UInt32 = 0
        if modifiers.contains(.shift) { carbonModifiers |= UInt32(shiftKey) }
        if modifiers.contains(.control) { carbonModifiers |= UInt32(controlKey) }
        if modifiers.contains(.option) { carbonModifiers |= UInt32(optionKey) }
        if modifiers.contains(.command) { carbonModifiers |= UInt32(cmdKey) }
        var deadKeyState: UInt32 = 0
        var length: Int = 0
        var output = [UniChar](repeating: 0, count: 255)
        // UnicodeUtilities.h requires modifierKeyState to use Carbon flags >> 8.
        // Isolate deadKeyState and use NoDeadKeys so reading labels preserves the active input method’s composition state.
        let status = withExtendedLifetime((source, data)) {
            UCKeyTranslate(
                UnsafeRawPointer(bytes).assumingMemoryBound(to: UCKeyboardLayout.self),
                keyCode, UInt16(kUCKeyActionDisplay), (carbonModifiers >> 8) & 0xFF,
                UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask),
                &deadKeyState, output.count, &length, &output
            )
        }
        guard status == noErr, length > 0, Int(length) <= output.count else { return nil }
        return String(decoding: output.prefix(Int(length)), as: UTF16.self)
    }

    private static let keypadKeyNames: [UInt16: String] = [
        65: ".", 67: "×", 69: "+", 71: "Clear", 75: "÷", 76: "Enter", 78: "−", 81: "=",
        82: "0", 83: "1", 84: "2", 85: "3", 86: "4", 87: "5",
        88: "6", 89: "7", 91: "8", 92: "9", 95: ","
    ]

    // Preserve the names printed on physical Mac keys.
    private static let specialKeyNames: [UInt16: String] = [
        36: "Return", 48: "Tab", 49: "Space", 51: "Delete", 53: "Escape",
        102: "Eisu", 104: "Kana",
        64: "F17", 79: "F18", 80: "F19", 90: "F20", 96: "F5", 97: "F6",
        98: "F7", 99: "F3", 100: "F8", 101: "F9", 103: "F11", 105: "F13",
        106: "F16", 107: "F14", 109: "F10", 111: "F12", 113: "F15", 114: "Help",
        115: "Home", 116: "Page Up", 117: "Forward Delete", 118: "F4", 119: "End",
        120: "F2", 121: "Page Down", 122: "F1", 123: "←", 124: "→", 125: "↓", 126: "↑"
    ]

    private static let specialKeyEquivalents: [UInt16: String] = [
        36: "\r", 48: "\t", 49: " ", 51: "\u{7f}", 53: "\u{1b}", 76: "\u{3}",
        123: "\u{f702}", 124: "\u{f703}", 125: "\u{f701}", 126: "\u{f700}",
        115: "\u{f729}", 116: "\u{f72c}", 117: "\u{f728}", 119: "\u{f72b}", 121: "\u{f72d}"
    ]
}
