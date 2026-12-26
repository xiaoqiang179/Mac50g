// GX legends and key positions checked against Eric Rechlin's Real 48GX.
// The controls and drawing are native AppKit. No artwork is embedded.
// SPDX-License-Identifier: GPL-2.0-or-later

import AppKit
import Mac50gHost
import Mac50gL10n

/// Aggregate panel input only. The host uses HP48GXKey to dispatch matrix keys and the independent ON line.
@MainActor
final class HP48GXKeyboardPanel: NSView {
    var onKeyChange: ((HP48GXKey, Bool) -> Void)?

    private enum Source: Hashable {
        case keyboard(UInt16), mouse(HP48GXKey), accessibility(UUID)
    }

    private var held: [Source: HP48GXKey] = [:]
    private var controls: [HP48GXKey: KeyControl] = [:]
    private static let letters = Dictionary(uniqueKeysWithValues: zip(
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ", HP48GXKey.layout.prefix(4).flatMap { $0 } + [.negate, .exponent]
    ))

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        for key in HP48GXKey.layout.joined() {
            let letter = Self.letters.first { $0.value == key }?.key
            let control = KeyControl(key: key, letter: letter.map(String.init))
            addSubview(control)
            controls[key] = control
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(localize), name: L10n.didChange, object: nil)
        center.addObserver(self, selector: #selector(cancelInput),
                           name: NSApplication.didResignActiveNotification, object: nil)
        for name in [NSWindow.didResignKeyNotification, NSWindow.willBeginSheetNotification,
                     NSWindow.willCloseNotification] {
            center.addObserver(self, selector: #selector(windowInputEnded(_:)), name: name, object: nil)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    override func layout() {
        super.layout()
        let unit = bounds.width / 6
        let height = bounds.height / CGFloat(HP48GXKey.layout.count)
        for (index, row) in HP48GXKey.layout.enumerated() {
            let top = (CGFloat(index) * height).rounded()
            var x: CGFloat = 0
            for key in row {
                // Align the left column with the function keys above. Divide the rest among four equal columns.
                let span: CGFloat = key == .enter ? 2 : (index >= 5 && x > 0 ? 1.25 : 1)
                let end = x + span * unit
                controls[key]?.frame = NSRect(x: x.rounded(), y: top, width: end.rounded() - x.rounded(),
                                              height: (CGFloat(index + 1) * height).rounded() - top)
                x = end
            }
        }
    }

    private func press(_ key: HP48GXKey, from source: Source) {
        guard held[source] == nil, window?.attachedSheet == nil else { return }
        let first = !held.values.contains(key)
        held[source] = key
        if first {
            controls[key]?.pressed = true
            onKeyChange?(key, true)
        }
    }

    private func release(_ source: Source) {
        guard let key = held.removeValue(forKey: source), !held.values.contains(key) else { return }
        controls[key]?.pressed = false
        onKeyChange?(key, false)
    }

    @objc func cancelInput() {
        for source in Array(held.keys) { release(source) }
    }

    @objc private func localize() {
        for control in controls.values { control.localize() }
    }

    @objc private func windowInputEnded(_ notification: Notification) {
        if let sender = notification.object as? NSWindow, sender === window { cancelInput() }
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if window !== newWindow { cancelInput() }
        super.viewWillMove(toWindow: newWindow)
    }

    override func resignFirstResponder() -> Bool {
        guard super.resignFirstResponder() else { return false }
        cancelInput()
        return true
    }

    override func keyDown(with event: NSEvent) {
        guard let key = Self.key(for: event) else { return super.keyDown(with: event) }
        if !event.isARepeat { press(key, from: .keyboard(event.keyCode)) }
    }

    override func keyUp(with event: NSEvent) {
        let source = Source.keyboard(event.keyCode)
        guard held[source] != nil else { return super.keyUp(with: event) }
        release(source)
    }

    // Letters follow the A...Z keycap labels. The ROM determines Alpha mode.
    private static let physicalKeys: [UInt16: HP48GXKey] = [
        122: .soft1, 120: .soft2, 99: .soft3, 118: .soft4, 96: .soft5, 97: .soft6,
        123: .left, 124: .right, 125: .down, 126: .up,
        36: .enter, 76: .enter, 51: .backspace, 117: .delete, 53: .on, 48: .alpha,
        49: .space, 39: .quote, 33: .leftShift, 30: .rightShift,
        29: .zero, 18: .one, 19: .two, 20: .three, 21: .four, 23: .five,
        22: .six, 26: .seven, 28: .eight, 25: .nine, 47: .decimal,
        82: .zero, 83: .one, 84: .two, 85: .three, 86: .four, 87: .five,
        88: .six, 89: .seven, 91: .eight, 92: .nine, 65: .decimal,
        24: .add, 69: .add, 27: .subtract, 78: .subtract, 67: .multiply, 44: .divide, 75: .divide
    ]

    static func key(for event: NSEvent) -> HP48GXKey? {
        guard !event.modifierFlags.contains(.command) else { return nil }
        // Prefer the operator produced by the active layout, then fall back to main keyboard and keypad keycodes.
        if let text = event.characters, text.count == 1, "+-*/^.".contains(text) {
            return HP48GXKey.parse(text)
        }
        if event.keyCode == 28 && event.modifierFlags.contains(.shift) { return .multiply }
        if let key = physicalKeys[event.keyCode] { return key }
        guard let text = event.charactersIgnoringModifiers?.uppercased(), text.count == 1,
              let letter = text.first else { return nil }
        return letters[letter]
    }

    @MainActor
    private final class KeyControl: NSControl {
        let key: HP48GXKey
        let letter: String?
        private var panel: HP48GXKeyboardPanel? { superview as? HP48GXKeyboardPanel }
        var pressed = false {
            didSet { updateValue(); needsDisplay = true }
        }

        init(key: HP48GXKey, letter: String?) {
            self.key = key
            self.letter = letter
            super.init(frame: .zero)
            identifier = .init(key.rawValue)
            setAccessibilityElement(true)
            setAccessibilityRole(.button)
            localize()
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError() }

        override var acceptsFirstResponder: Bool { false }
        override var mouseDownCanMoveWindow: Bool { false }

        func localize() {
            toolTip = L10n.calculator("key.\(key.rawValue)")
            setAccessibilityLabel(toolTip)
            updateValue()
        }

        private func updateValue() {
            setAccessibilityValue(L10n.calculator(pressed ? "key.pressed" : "key.released"))
        }

        override func mouseDown(with event: NSEvent) {
            guard let panel, bounds.contains(convert(event.locationInWindow, from: nil)),
                  window?.makeFirstResponder(panel) == true else { return }
            panel.press(key, from: .mouse(key))
        }

        override func mouseDragged(with event: NSEvent) {
            if !bounds.contains(convert(event.locationInWindow, from: nil)) { panel?.release(.mouse(key)) }
        }

        override func mouseUp(with event: NSEvent) {
            panel?.release(.mouse(key))
        }

        override func accessibilityPerformPress() -> Bool {
            guard let panel, window?.attachedSheet == nil, window?.makeFirstResponder(panel) == true else {
                return false
            }
            let source = Source.accessibility(UUID())
            panel.press(key, from: source)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak panel] in panel?.release(source) }
            return true
        }

        override func draw(_ dirtyRect: NSRect) {
            guard bounds.width > 8, bounds.height > 8 else { return }
            let legend = key.gxLegend
            let scale = min(bounds.width / 90, bounds.height / 66, 1.6)
            let soft = HP48GXKey.layout[0].contains(key)
            let shift = key == .leftShift || key == .rightShift
            let purple = NSColor(graphiteRGB: 0xCFC4FF), cyan = NSColor(graphiteRGB: 0x8EF3FF)
            let ink = NSColor(graphiteRGB: 0x16202C)
            let face = NSRect(x: 5 * scale, y: 5 * scale,
                              width: bounds.width - (letter == nil ? 10 : 19) * scale,
                              height: bounds.height - (soft ? 19 : 25) * scale)
            let radius = 8 * scale
            let base = NSBezierPath(roundedRect: face, xRadius: radius, yRadius: radius)
            NSColor(graphiteRGB: 0x090F14).setFill()
            base.fill()
            let top = face.insetBy(dx: 3 * scale, dy: 3 * scale).offsetBy(dx: 0, dy: (pressed ? -1 : 1) * scale)
            let cap = NSBezierPath(roundedRect: top, xRadius: radius - scale, yRadius: radius - scale)
            let colors: [Int] = switch key {
            case .leftShift: [0x9787D5, 0xC9BEFF]
            case .rightShift: [0x3BB3CC, 0x83ECF5]
            default: soft ? [0xBBC1C6, 0xF4F6F7] : [0x172029, 0x25303A, 0x44505B]
            }
            NSGradient(colors: colors.map(NSColor.init(graphiteRGB:)))?.draw(in: cap, angle: 90)
            NSColor.white.withAlphaComponent(0.18).setStroke()
            cap.stroke()
            if pressed {
                NSColor.black.withAlphaComponent(0.28).setFill()
                cap.fill()
            }

            func label(_ text: String, at x: CGFloat, _ y: CGFloat, width: CGFloat, size: CGFloat, color: NSColor) {
                guard !text.isEmpty else { return }
                let font = NSFont.systemFont(ofSize: size * scale, weight: .semibold)
                let fit = min(1, width / text.size(withAttributes: [.font: font]).width)
                let attributes: [NSAttributedString.Key: Any] = [
                    .font: NSFont.systemFont(ofSize: font.pointSize * fit, weight: .semibold),
                    .foregroundColor: color
                ]
                let extent = text.size(withAttributes: attributes)
                text.draw(at: NSPoint(x: (x - extent.width / 2).rounded(), y: (y - extent.height / 2).rounded()),
                          withAttributes: attributes)
            }
            let titleY = key == .on ? top.midY + 5 * scale : top.midY
            label(legend.title, at: top.midX, titleY, width: top.width - 5 * scale,
                  size: legend.title.count == 1 ? 23 : 16, color: soft || shift ? ink : .white)
            if key == .on {
                label("CANCEL", at: top.midX, top.midY - 8 * scale, width: top.width - 4 * scale,
                      size: 9, color: .lightGray)
            }
            if let letter {
                label(letter, at: (face.maxX + bounds.maxX) / 2, face.minY + 7 * scale,
                      width: 12 * scale, size: 11, color: .white)
            }
            let both = !legend.left.isEmpty && !legend.right.isEmpty
            let offset = both ? bounds.width * 0.24 : 0
            let width = bounds.width * (both ? 0.46 : 0.95)
            let y = (face.maxY + bounds.maxY) / 2
            label(legend.left, at: bounds.midX - offset, y, width: width, size: 11, color: purple)
            label(legend.right, at: bounds.midX + offset, y, width: width, size: 11, color: cyan)
        }
    }
}

private extension HP48GXKey {
    var gxLegend: (title: String, left: String, right: String) {
        switch self {
        case .soft1: ("F1", "", "")
        case .soft2: ("F2", "", "")
        case .soft3: ("F3", "", "")
        case .soft4: ("F4", "", "")
        case .soft5: ("F5", "", "")
        case .soft6: ("F6", "", "")
        case .math: ("MTH", "RAD", "POLAR")
        case .program: ("PRG", "", "CHARS")
        case .custom: ("CST", "", "MODES")
        case .variables: ("VAR", "", "MEMORY")
        case .up: ("▲", "", "STACK")
        case .next: ("NXT", "PREV", "MENU")
        case .quote: ("'", "UP", "HOME")
        case .store: ("STO", "DEF", "RCL")
        case .evaluate: ("EVAL", "→NUM", "UNDO")
        case .left: ("◀", "PICTURE", "")
        case .down: ("▼", "VIEW", "")
        case .right: ("▶", "SWAP", "")
        case .sine: ("SIN", "ASIN", "∂")
        case .cosine: ("COS", "ACOS", "∫")
        case .tangent: ("TAN", "ATAN", "Σ")
        case .squareRoot: ("√x", "x²", "ˣ√y")
        case .power: ("yˣ", "10ˣ", "LOG")
        case .reciprocal: ("1/x", "eˣ", "LN")
        case .enter: ("ENTER", "EQUATION", "MATRIX")
        case .negate: ("+/−", "EDIT", "CMD")
        case .exponent: ("EEX", "PURG", "ARG")
        case .delete: ("DEL", "CLEAR", "")
        case .backspace: ("⬅︎", "DROP", "")
        case .alpha: ("α", "USER", "ENTRY")
        case .seven: ("7", "", "SOLVE")
        case .eight: ("8", "", "PLOT")
        case .nine: ("9", "", "SYMBOLIC")
        case .divide: ("÷", "( )", "#")
        case .leftShift: ("↰", "", "")
        case .four: ("4", "", "TIME")
        case .five: ("5", "", "STAT")
        case .six: ("6", "", "UNITS")
        case .multiply: ("×", "[ ]", "_")
        case .rightShift: ("↱", "", "")
        case .one: ("1", "", "I/O")
        case .two: ("2", "", "LIBRARY")
        case .three: ("3", "", "EQ LIB")
        case .subtract: ("−", "« »", "\" \"")
        case .on: ("ON", "CONT", "OFF")
        case .zero: ("0", "=", "→")
        case .decimal: ("·", ",", "↵")
        case .space: ("SPC", "π", "∠")
        case .add: ("+", "{ }", ": :")
        }
    }
}
