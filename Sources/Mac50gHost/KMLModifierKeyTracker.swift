/// Track left and right AppKit modifiers separately before combining them into Windows VK edges for KML.
/// As in EMU48.C OnKeyDown/OnKeyUp and KML.C RunKey, repeated key-downs must never rerun a script.
public struct KMLModifierKeyTracker: Sendable {
    public struct Change: Equatable, Sendable {
        public let virtualKey: Int
        public let pressed: Bool

        public init(virtualKey: Int, pressed: Bool) {
            self.virtualKey = virtualKey
            self.pressed = pressed
        }
    }

    private var physicalKeys: [UInt16: Int] = [:]

    public init() {}

    public func isPressed(keyCode: UInt16) -> Bool { physicalKeys[keyCode] != nil }

    /// physicalPressed comes from side-specific device bits. A synthetic event with combined flags only passes nil.
    public mutating func flagsChanged(
        keyCode: UInt16, virtualKey: Int, groupPressed: Bool, physicalPressed: Bool?
    ) -> [Change] {
        guard groupPressed else { return release(virtualKey: virtualKey) }
        return setPressed(keyCode: keyCode, virtualKey: virtualKey,
                          pressed: physicalPressed ?? !isPressed(keyCode: keyCode))
    }

    public mutating func setPressed(keyCode: UInt16, virtualKey: Int, pressed: Bool) -> [Change] {
        let wasPressed = physicalKeys.values.contains(virtualKey)
        if pressed {
            physicalKeys[keyCode] = virtualKey
        } else {
            physicalKeys.removeValue(forKey: keyCode)
        }
        let isPressed = physicalKeys.values.contains(virtualKey)
        guard wasPressed != isPressed else { return [] }
        return [Change(virtualKey: virtualKey, pressed: isPressed)]
    }

    /// Once the combined flags show all sides released, discard any stale source from a missed key-up.
    public mutating func release(virtualKey: Int) -> [Change] {
        let hadPress = physicalKeys.values.contains(virtualKey)
        physicalKeys = physicalKeys.filter { $0.value != virtualKey }
        return hadPress ? [Change(virtualKey: virtualKey, pressed: false)] : []
    }

    /// Cancellation skips KML Scancode/OnUp. The caller then releases the matrix through runtime.resetInput.
    public mutating func reset() { physicalKeys.removeAll() }
}
