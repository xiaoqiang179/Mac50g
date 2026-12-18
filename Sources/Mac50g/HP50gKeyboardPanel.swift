import Mac50gHost
import AppKit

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
        let accessibilityLabel: String
        let leftShift: String?
        let rightShift: String?
        let alpha: String?

        init(
            key: HP50gKey,
            title: String,
            accessibilityLabel: String,
            leftShift: String? = nil,
            rightShift: String? = nil,
            alpha: String? = nil
        ) {
            self.key = key
            self.title = title
            self.accessibilityLabel = accessibilityLabel
            self.leftShift = leftShift
            self.rightShift = rightShift
            self.alpha = alpha
        }
    }

    private var renderedKeys: Set<HP50gKey> = []

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)

        let softRow = makeRow([
            key(.soft1, "F1", "功能键 F1", leftShift: "Y=", alpha: "A"),
            key(.soft2, "F2", "功能键 F2", leftShift: "WIN", alpha: "B"),
            key(.soft3, "F3", "功能键 F3", leftShift: "GRAPH", alpha: "C"),
            key(.soft4, "F4", "功能键 F4", leftShift: "2D/3D", alpha: "D"),
            key(.soft5, "F5", "功能键 F5", leftShift: "TBLSET", alpha: "E"),
            key(.soft6, "F6", "功能键 F6", leftShift: "TABLE", alpha: "F")
        ])
        let navigationBlock = makeNavigationBlock()
        let lowerRows = [
            makeRow([
                key(.history, "HIST", "历史", leftShift: "CMD", rightShift: "UNDO", alpha: "M"),
                key(.evaluate, "EVAL", "求值", leftShift: "PRG", rightShift: "CHARS", alpha: "N"),
                key(.quote, "'", "引号", leftShift: "MTRW", rightShift: "EQW", alpha: "O"),
                key(.symbolic, "SYMB", "符号", leftShift: "MTH", rightShift: "CAT", alpha: "P"),
                key(.backspace, "⌫", "退格", leftShift: "DEL", rightShift: "CLEAR")
            ]),
            makeRow([
                key(.power, "Yˣ", "幂", leftShift: "eˣ", rightShift: "LN", alpha: "Q"),
                key(.squareRoot, "√X", "平方根", leftShift: "X²", rightShift: "ˣ√Y", alpha: "R"),
                key(.sine, "SIN", "正弦", leftShift: "ASIN", rightShift: "Σ", alpha: "S"),
                key(.cosine, "COS", "余弦", leftShift: "ACOS", rightShift: "∂", alpha: "T"),
                key(.tangent, "TAN", "正切", leftShift: "ATAN", rightShift: "∫", alpha: "U")
            ]),
            makeRow([
                key(.exponent, "EEX", "科学计数法指数", leftShift: "10ˣ", rightShift: "LOG", alpha: "V"),
                key(.negate, "+/−", "正负号", leftShift: "≠", rightShift: "=", alpha: "W"),
                key(.variable, "X", "变量 X", leftShift: "≤", rightShift: "<", alpha: "X"),
                key(.reciprocal, "1/X", "倒数", leftShift: "≥", rightShift: ">", alpha: "Y"),
                key(.divide, "÷", "除", leftShift: "ABS", rightShift: "ARG", alpha: "Z")
            ]),
            makeRow([
                key(.alpha, "ALPHA", "字母模式", leftShift: "USER", rightShift: "ENTRY"),
                key(.seven, "7", "数字七", leftShift: "S.SLV", rightShift: "NUM.SLV"),
                key(.eight, "8", "数字八", leftShift: "EXP&LN", rightShift: "TRIG"),
                key(.nine, "9", "数字九", leftShift: "FINANCE", rightShift: "TIME"),
                key(.multiply, "×", "乘", leftShift: "[ ]", rightShift: "\" \"")
            ]),
            makeRow([
                key(.leftShift, "⇦", "左 Shift"),
                key(.four, "4", "数字四", leftShift: "CALC", rightShift: "ALG"),
                key(.five, "5", "数字五", leftShift: "MATRICES", rightShift: "STAT"),
                key(.six, "6", "数字六", leftShift: "CONVERT", rightShift: "UNITS"),
                key(.subtract, "−", "减", leftShift: "( )", rightShift: "_")
            ]),
            makeRow([
                key(.rightShift, "⇨", "右 Shift"),
                key(.one, "1", "数字一", leftShift: "ARITH", rightShift: "CMPLX"),
                key(.two, "2", "数字二", leftShift: "DEF", rightShift: "LIB"),
                key(.three, "3", "数字三", leftShift: "#", rightShift: "BASE"),
                key(.add, "+", "加", leftShift: "{ }", rightShift: "<< >>")
            ]),
            makeRow([
                key(.on, "ON", "开机和取消", leftShift: "CONT", rightShift: "OFF"),
                key(.zero, "0", "数字零", leftShift: "∞", rightShift: "→"),
                key(.decimal, ".", "小数点", leftShift: "::", rightShift: "↵"),
                key(.space, "SPC", "空格", leftShift: "π", rightShift: ","),
                key(.enter, "ENTER", "回车", leftShift: "ANS", rightShift: "→NUM")
            ])
        ]

        rows = [softRow] + navigationBlock + lowerRows
        directions = makeRow([
            key(.up, "▲", "向上"), key(.left, "◀", "向左"),
            key(.right, "▶", "向右"), key(.down, "▼", "向下")
        ])

        precondition(
            renderedKeys == Set(HP50gKey.allCases),
            "HP50g keyboard panel must render every physical key exactly once"
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func makeNavigationBlock() -> [[CalculatorKeyControl]] {
        [
            makeRow([
                key(.apps, "APPS", "应用", leftShift: "FILES", rightShift: "BEGIN", alpha: "G"),
                key(.mode, "MODE", "模式", leftShift: "CUSTOM", rightShift: "END", alpha: "H"),
                key(.toolbox, "TOOL", "工具箱", leftShift: "i", rightShift: "|", alpha: "I")
            ]),
            makeRow([
                key(.variables, "VAR", "变量", leftShift: "UPDIR", rightShift: "COPY", alpha: "J"),
                key(.store, "STO▶", "存储", leftShift: "RCL", rightShift: "CUT", alpha: "K"),
                key(.next, "NXT", "下一页", leftShift: "PREV", rightShift: "PASTE", alpha: "L")
            ])
        ]
    }

    override var isFlipped: Bool { true }

    override func layout() {
        super.layout()
        guard bounds.width > 0, bounds.height > 0 else { return }
        // 按 548 × 598 的键区分配行距。横纵独立伸缩，方向盘始终为正圆。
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
            accessibilityLabel: descriptor.accessibilityLabel,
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
        _ accessibilityLabel: String,
        leftShift: String? = nil,
        rightShift: String? = nil,
        alpha: String? = nil
    ) -> KeyDescriptor {
        KeyDescriptor(
            key: key,
            title: title,
            accessibilityLabel: accessibilityLabel,
            leftShift: leftShift,
            rightShift: rightShift,
            alpha: alpha
        )
    }
}
