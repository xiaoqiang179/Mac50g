import Mac50gHost
import AppKit
import Mac50gL10n

@MainActor
final class HP50gKeyboardPanel: NSView {
    var onKeyChange: ((HP50gKey, Bool) -> Void)?
    var isInputAllowed: (() -> Bool)?
    private var controls: [HP50gKey: CalculatorKeyControl] = [:]

    private var rows: [[CalculatorKeyControl]] = []
    private var directions: [CalculatorKeyControl] = []

    func setExternalPressedKeys(_ keys: Set<HP50gKey>, aiKeys: Set<HP50gKey> = []) {
        for (key, control) in controls {
            control.externalPressed = keys.contains(key)
            control.aiHighlighted = aiKeys.contains(key)
        }
    }

    func cancelInput() {
        for control in controls.values { control.cancelInput() }
    }

    private struct KeyDescriptor {
        let key: HP50gKey
        let title: String
        let leftShift: String?
        let rightShift: String?
        let alpha: String?
    }

    private var renderedKeys: Set<HP50gKey> = []

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)

        let softRow = makeRow([
            key(.soft1, "F1", leftShift: "Y=", alpha: "A"),
            key(.soft2, "F2", leftShift: "WIN", alpha: "B"),
            key(.soft3, "F3", leftShift: "GRAPH", alpha: "C"),
            key(.soft4, "F4", leftShift: "2D/3D", alpha: "D"),
            key(.soft5, "F5", leftShift: "TBLSET", alpha: "E"),
            key(.soft6, "F6", leftShift: "TABLE", alpha: "F")
        ])
        let navigationBlock = makeNavigationBlock()
        let lowerRows = [
            makeRow([
                key(.history, "HIST", leftShift: "CMD", rightShift: "UNDO", alpha: "M"),
                key(.evaluate, "EVAL", leftShift: "PRG", rightShift: "CHARS", alpha: "N"),
                key(.quote, "'", leftShift: "MTRW", rightShift: "EQW", alpha: "O"),
                key(.symbolic, "SYMB", leftShift: "MTH", rightShift: "CAT", alpha: "P"),
                key(.backspace, "⌫", leftShift: "DEL", rightShift: "CLEAR")
            ]),
            makeRow([
                key(.power, "Yˣ", leftShift: "eˣ", rightShift: "LN", alpha: "Q"),
                key(.squareRoot, "√X", leftShift: "X²", rightShift: "ˣ√Y", alpha: "R"),
                key(.sine, "SIN", leftShift: "ASIN", rightShift: "Σ", alpha: "S"),
                key(.cosine, "COS", leftShift: "ACOS", rightShift: "∂", alpha: "T"),
                key(.tangent, "TAN", leftShift: "ATAN", rightShift: "∫", alpha: "U")
            ]),
            makeRow([
                key(.exponent, "EEX", leftShift: "10ˣ", rightShift: "LOG", alpha: "V"),
                key(.negate, "+/−", leftShift: "≠", rightShift: "=", alpha: "W"),
                key(.variable, "X", leftShift: "≤", rightShift: "<", alpha: "X"),
                key(.reciprocal, "1/X", leftShift: "≥", rightShift: ">", alpha: "Y"),
                key(.divide, "÷", leftShift: "ABS", rightShift: "ARG", alpha: "Z")
            ]),
            makeRow([
                key(.alpha, "ALPHA", leftShift: "USER", rightShift: "ENTRY"),
                key(.seven, "7", leftShift: "S.SLV", rightShift: "NUM.SLV"),
                key(.eight, "8", leftShift: "EXP&LN", rightShift: "TRIG"),
                key(.nine, "9", leftShift: "FINANCE", rightShift: "TIME"),
                key(.multiply, "×", leftShift: "[ ]", rightShift: "\" \"")
            ]),
            makeRow([
                key(.leftShift, "⇦"),
                key(.four, "4", leftShift: "CALC", rightShift: "ALG"),
                key(.five, "5", leftShift: "MATRICES", rightShift: "STAT"),
                key(.six, "6", leftShift: "CONVERT", rightShift: "UNITS"),
                key(.subtract, "−", leftShift: "( )", rightShift: "_")
            ]),
            makeRow([
                key(.rightShift, "⇨"),
                key(.one, "1", leftShift: "ARITH", rightShift: "CMPLX"),
                key(.two, "2", leftShift: "DEF", rightShift: "LIB"),
                key(.three, "3", leftShift: "#", rightShift: "BASE"),
                key(.add, "+", leftShift: "{ }", rightShift: "<< >>")
            ]),
            makeRow([
                key(.on, "ON", leftShift: "CONT", rightShift: "OFF"),
                key(.zero, "0", leftShift: "∞", rightShift: "→"),
                key(.decimal, ".", leftShift: "::", rightShift: "↵"),
                key(.space, "SPC", leftShift: "π", rightShift: ","),
                key(.enter, "ENTER", leftShift: "ANS", rightShift: "→NUM")
            ])
        ]

        rows = [softRow] + navigationBlock + lowerRows
        directions = makeRow([
            key(.up, "▲"), key(.left, "◀"),
            key(.right, "▶"), key(.down, "▼")
        ])

        precondition(
            renderedKeys == Set(HP50gKey.allCases),
            "HP50g keyboard panel must render every physical key exactly once"
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(localize), name: L10n.didChange, object: nil
        )
    }

    @objc private func localize() {
        for control in controls.values { control.localize() }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func makeNavigationBlock() -> [[CalculatorKeyControl]] {
        [
            makeRow([
                key(.apps, "APPS", leftShift: "FILES", rightShift: "BEGIN", alpha: "G"),
                key(.mode, "MODE", leftShift: "CUSTOM", rightShift: "END", alpha: "H"),
                key(.toolbox, "TOOL", leftShift: "i", rightShift: "|", alpha: "I")
            ]),
            makeRow([
                key(.variables, "VAR", leftShift: "UPDIR", rightShift: "COPY", alpha: "J"),
                key(.store, "STO▶", leftShift: "RCL", rightShift: "CUT", alpha: "K"),
                key(.next, "NXT", leftShift: "PREV", rightShift: "PASTE", alpha: "L")
            ])
        ]
    }

    override var isFlipped: Bool { true }

    override func layout() {
        super.layout()
        guard bounds.width > 0, bounds.height > 0 else { return }
        // Space rows in a 548 × 598 key area. Scale the axes independently while keeping the navigation disc circular.
        let sx = bounds.width / 548
        let sy = bounds.height / 598
        func place(_ row: [CalculatorKeyControl], y: CGFloat, height: CGFloat,
                   width: CGFloat = 548, gap: CGFloat = 4) {
            let stride = (width + gap) / CGFloat(row.count)
            for (index, key) in row.enumerated() {
                let x = CGFloat(index) * stride
                let left = (x * sx).rounded()
                let top = (y * sy).rounded()
                key.frame = NSRect(x: left, y: top, width: ((x + stride - gap) * sx).rounded() - left,
                                   height: ((y + height) * sy).rounded() - top)
            }
        }
        place(rows[0], y: 0, height: 56)
        place(rows[1], y: 67, height: 58, width: 345, gap: 8)
        place(rows[2], y: 130, height: 58, width: 345, gap: 8)
        let diameter = (130 * min(sx, sy)).rounded()
        let pad = NSRect(x: (448 * sx - diameter / 2).rounded(), y: (131 * sy - diameter / 2).rounded(),
                         width: diameter, height: diameter)
        for key in directions { key.frame = pad }
        for (index, row) in rows.dropFirst(3).enumerated() {
            place(row, y: 199 + CGFloat(index) * 57, height: index == 6 ? 57 : 55)
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let pad = directions.first?.frame, pad.intersects(dirtyRect) else { return }
        let rim = NSBezierPath(ovalIn: pad)
        NSGradient(starting: .black, ending: NSColor(white: 0.54, alpha: 1))?.draw(in: rim, angle: 90)
        NSColor(white: 0.055, alpha: 1).setFill()
        NSBezierPath(ovalIn: pad.insetBy(dx: 1, dy: 1)).fill()
    }

    private func makeRow(_ descriptors: [KeyDescriptor]) -> [CalculatorKeyControl] {
        descriptors.map(makeButton)
    }

    private func makeButton(_ descriptor: KeyDescriptor) -> CalculatorKeyControl {
        precondition(renderedKeys.insert(descriptor.key).inserted)
        let button = CalculatorKeyControl(
            key: descriptor.key,
            title: descriptor.title,
            leftShift: descriptor.leftShift,
            rightShift: descriptor.rightShift,
            alpha: descriptor.alpha
        )
        button.onPressedChange = { [weak self] key, pressed in
            self?.onKeyChange?(key, pressed)
        }
        button.isInputAllowed = { [weak self] in self?.isInputAllowed?() != false }
        addSubview(button)
        controls[descriptor.key] = button
        return button
    }

    private func key(
        _ key: HP50gKey,
        _ title: String,
        leftShift: String? = nil,
        rightShift: String? = nil,
        alpha: String? = nil
    ) -> KeyDescriptor {
        KeyDescriptor(
            key: key,
            title: title,
            leftShift: leftShift,
            rightShift: rightShift,
            alpha: alpha
        )
    }
}
