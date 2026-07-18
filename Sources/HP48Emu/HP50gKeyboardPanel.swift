import AppKit

@MainActor
final class HP50gKeyboardPanel: NSView {
    var onKeyChange: ((HP50gKey, Bool) -> Void)?

    private struct KeyDescriptor {
        let key: HP50gKey
        let title: String
        let accessibilityLabel: String
        let style: CalculatorKeyControl.Style

        init(
            key: HP50gKey,
            title: String,
            accessibilityLabel: String,
            style: CalculatorKeyControl.Style = .standard
        ) {
            self.key = key
            self.title = title
            self.accessibilityLabel = accessibilityLabel
            self.style = style
        }
    }

    private var renderedKeys: Set<HP50gKey> = []

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)

        let softRow = makeRow([
            key(.soft1, "F1", "功能键 F1"), key(.soft2, "F2", "功能键 F2"),
            key(.soft3, "F3", "功能键 F3"), key(.soft4, "F4", "功能键 F4"),
            key(.soft5, "F5", "功能键 F5"), key(.soft6, "F6", "功能键 F6")
        ])
        let navigationBlock = makeNavigationBlock()
        let lowerRows = [
            makeRow([
                key(.history, "HIST", "历史"), key(.evaluate, "EVAL", "求值"),
                key(.quote, "'", "引号"), key(.symbolic, "SYMB", "符号"),
                key(.backspace, "⌫", "退格")
            ]),
            makeRow([
                key(.power, "Yˣ", "幂"), key(.squareRoot, "√X", "平方根"),
                key(.sine, "SIN", "正弦"), key(.cosine, "COS", "余弦"),
                key(.tangent, "TAN", "正切")
            ]),
            makeRow([
                key(.exponent, "EEX", "科学计数法指数"), key(.negate, "+/−", "正负号"),
                key(.variable, "X", "变量 X"), key(.reciprocal, "1/X", "倒数"),
                key(.divide, "÷", "除")
            ]),
            makeRow([
                key(.alpha, "ALPHA", "字母模式", style: .alpha),
                key(.seven, "7", "数字七"), key(.eight, "8", "数字八"),
                key(.nine, "9", "数字九"), key(.multiply, "×", "乘")
            ]),
            makeRow([
                key(.leftShift, "⇦", "左 Shift", style: .leftShift),
                key(.four, "4", "数字四"), key(.five, "5", "数字五"),
                key(.six, "6", "数字六"), key(.subtract, "−", "减")
            ]),
            makeRow([
                key(.rightShift, "⇨", "右 Shift", style: .rightShift),
                key(.one, "1", "数字一"), key(.two, "2", "数字二"),
                key(.three, "3", "数字三"), key(.add, "+", "加")
            ]),
            makeRow([
                key(.on, "ON", "开机和取消"), key(.zero, "0", "数字零"),
                key(.decimal, ".", "小数点"), key(.space, "SPC", "空格"),
                key(.enter, "ENTER", "回车")
            ])
        ]

        softRow.heightAnchor.constraint(equalToConstant: 36).isActive = true
        navigationBlock.heightAnchor.constraint(equalToConstant: 76).isActive = true
        for row in lowerRows {
            row.heightAnchor.constraint(equalToConstant: 42).isActive = true
        }

        let sections: [NSView] = [softRow, navigationBlock] + lowerRows
        let stack = NSStackView(views: sections)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.distribution = .fill
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor)
        ] + sections.map { $0.widthAnchor.constraint(equalTo: stack.widthAnchor) })

        precondition(
            renderedKeys == Set(HP50gKey.allCases),
            "HP50g keyboard panel must render every physical key exactly once"
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func makeNavigationBlock() -> NSStackView {
        let commandRows = [
            makeRow([
                key(.apps, "APPS", "应用"), key(.mode, "MODE", "模式"),
                key(.toolbox, "TOOL", "工具箱")
            ]),
            makeRow([
                key(.variables, "VAR", "变量"), key(.store, "STO▶", "存储"),
                key(.next, "NXT", "下一页")
            ])
        ]
        let commandStack = NSStackView(views: commandRows)
        commandStack.orientation = .vertical
        commandStack.alignment = .leading
        commandStack.distribution = .fillEqually
        commandStack.spacing = 4

        let arrowRows = [
            makeArrowRow([nil, key(.up, "▲", "向上"), nil]),
            makeArrowRow([key(.left, "◀", "向左"), nil, key(.right, "▶", "向右")]),
            makeArrowRow([nil, key(.down, "▼", "向下"), nil])
        ]
        let arrowStack = NSStackView(views: arrowRows)
        arrowStack.orientation = .vertical
        arrowStack.alignment = .leading
        arrowStack.distribution = .fillEqually
        arrowStack.spacing = 3

        let block = NSStackView(views: [commandStack, arrowStack])
        block.orientation = .horizontal
        block.alignment = .top
        block.distribution = .fillEqually
        block.spacing = 8
        commandStack.heightAnchor.constraint(equalTo: block.heightAnchor).isActive = true
        arrowStack.heightAnchor.constraint(equalTo: block.heightAnchor).isActive = true
        return block
    }

    private func makeRow(_ descriptors: [KeyDescriptor]) -> NSStackView {
        let row = NSStackView(views: descriptors.map(makeButton))
        row.orientation = .horizontal
        row.alignment = .centerY
        row.distribution = .fillEqually
        row.spacing = 6
        return row
    }

    private func makeArrowRow(_ descriptors: [KeyDescriptor?]) -> NSStackView {
        let views = descriptors.map { descriptor -> NSView in
            descriptor.map(makeButton) ?? NSView()
        }
        let row = NSStackView(views: views)
        row.orientation = .horizontal
        row.alignment = .centerY
        row.distribution = .fillEqually
        row.spacing = 3
        return row
    }

    private func makeButton(_ descriptor: KeyDescriptor) -> CalculatorKeyControl {
        precondition(renderedKeys.insert(descriptor.key).inserted)
        let button = CalculatorKeyControl(
            key: descriptor.key,
            title: descriptor.title,
            accessibilityLabel: descriptor.accessibilityLabel,
            style: descriptor.style
        )
        button.onPressedChange = { [weak self] key, pressed in
            self?.onKeyChange?(key, pressed)
        }
        return button
    }

    private func key(
        _ key: HP50gKey,
        _ title: String,
        _ accessibilityLabel: String,
        style: CalculatorKeyControl.Style = .standard
    ) -> KeyDescriptor {
        KeyDescriptor(
            key: key,
            title: title,
            accessibilityLabel: accessibilityLabel,
            style: style
        )
    }
}
