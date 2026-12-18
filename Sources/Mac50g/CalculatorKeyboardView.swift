import Mac50gHost
import AppKit

@MainActor
final class CalculatorKeyboardView: NSView {
    var onKeyChange: ((HP50gKey, Bool) -> Void)?
    var onInputCancellation: (() -> Void)?
    var isInputAllowed: (() -> Bool)?
    var customMode = false

    private var pressedKeys: [UInt16: HP50gKey] = [:]
    private var activeSources: [HP50gKey: Set<InputSource>] = [:]

    var activeKeys: Set<HP50gKey> { Set(activeSources.keys) }

    override var acceptsFirstResponder: Bool { true }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(releaseAllKeys),
            name: NSApplication.didResignActiveNotification,
            object: nil
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if window != nil, window !== newWindow { onInputCancellation?() }
        if let window {
            NotificationCenter.default.removeObserver(
                self,
                name: NSWindow.didResignKeyNotification,
                object: window
            )
        }
        super.viewWillMove(toWindow: newWindow)
        if let newWindow {
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(releaseAllKeys),
                name: NSWindow.didResignKeyNotification,
                object: newWindow
            )
        }
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        super.mouseDown(with: event)
    }

    override func keyDown(with event: NSEvent) {
        guard !customMode, isInputAllowed?() != false else { return }
        guard !event.isARepeat, pressedKeys[event.keyCode] == nil,
              let key = Self.key(for: event) else {
            if !event.isARepeat { super.keyDown(with: event) }
            return
        }
        pressedKeys[event.keyCode] = key
        updateKey(key, source: .physical(event.keyCode), pressed: true)
    }

    override func keyUp(with event: NSEvent) {
        guard !customMode else { return }
        guard let key = pressedKeys.removeValue(forKey: event.keyCode) else {
            super.keyUp(with: event)
            return
        }
        updateKey(key, source: .physical(event.keyCode), pressed: false)
    }

    func setScreenKey(_ key: HP50gKey, pressed: Bool) {
        guard !pressed || isInputAllowed?() != false else { return }
        updateKey(key, source: .screen(key), pressed: pressed)
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { onInputCancellation?() }
        return resigned
    }

    @objc private func releaseAllKeys() {
        if let onInputCancellation { onInputCancellation() } else { cancelInput() }
    }

    func cancelInput() {
        let keys = Array(activeSources.keys)
        pressedKeys.removeAll()
        activeSources.removeAll()
        for key in keys {
            onKeyChange?(key, false)
        }
    }

    private func updateKey(
        _ key: HP50gKey,
        source: InputSource,
        pressed: Bool
    ) {
        var sources = activeSources[key, default: []]
        let wasPressed = !sources.isEmpty
        if pressed {
            sources.insert(source)
        } else {
            sources.remove(source)
        }
        let isPressed = !sources.isEmpty
        if isPressed {
            activeSources[key] = sources
        } else {
            activeSources[key] = nil
        }
        if wasPressed != isPressed {
            onKeyChange?(key, isPressed)
        }
    }

    private static func key(for event: NSEvent) -> HP50gKey? {
        if event.keyCode == 28 && event.modifierFlags.contains(.shift) {
            return .multiply
        }
        switch event.keyCode {
        case 122: return .soft1
        case 120: return .soft2
        case 99: return .soft3
        case 118: return .soft4
        case 96: return .soft5
        case 97: return .soft6
        case 29, 82: return .zero
        case 18, 83: return .one
        case 19, 84: return .two
        case 20, 85: return .three
        case 21, 86: return .four
        case 23, 87: return .five
        case 22, 88: return .six
        case 26, 89: return .seven
        case 28, 91: return .eight
        case 25, 92: return .nine
        case 47, 65: return .decimal
        case 36, 76: return .enter
        case 24, 69: return .add
        case 27, 78: return .subtract
        case 67: return .multiply
        case 44, 75: return .divide
        case 48: return .next
        case 49: return .space
        case 51: return .backspace
        case 53: return .on
        case 123: return .left
        case 124: return .right
        case 125: return .down
        case 126: return .up
        default: return nil
        }
    }
}

private enum InputSource: Hashable {
    case physical(UInt16)
    case screen(HP50gKey)
}
