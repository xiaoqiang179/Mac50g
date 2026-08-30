/// AppKit 左右修饰键先分别跟踪，再合成为 KML 使用的 Windows VK 边沿。
/// 参考 EMU48.C 的 OnKeyDown/OnKeyUp 和 KML.C 的 RunKey：重复按下不重复执行脚本。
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

    /// physicalPressed 来自左右设备位；nil 表示合成事件只有合并 flags。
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

    /// 合并标志确认该类修饰键已全部松开，可同时清掉漏收单侧释放的旧来源。
    public mutating func release(virtualKey: Int) -> [Change] {
        let hadPress = physicalKeys.values.contains(virtualKey)
        physicalKeys = physicalKeys.filter { $0.value != virtualKey }
        return hadPress ? [Change(virtualKey: virtualKey, pressed: false)] : []
    }

    /// 取消不执行 KML 的 Scancode/OnUp；调用方随后通过 runtime.resetInput 释放矩阵。
    public mutating func reset() { physicalKeys.removeAll() }
}
