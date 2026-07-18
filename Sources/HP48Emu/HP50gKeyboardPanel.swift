import AppKit

@MainActor
final class HP50gKeyboardPanel: NSView {
    var onKeyChange: ((HP50gKey, Bool) -> Void)?

    private struct KeyDescriptor {
        let key: HP50gKey
        let title: String
        let accessibilityLabel: String
    }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)

        let rows = [
            makeRow([
                .init(key: .seven, title: "7", accessibilityLabel: "数字七"),
                .init(key: .eight, title: "8", accessibilityLabel: "数字八"),
                .init(key: .nine, title: "9", accessibilityLabel: "数字九"),
                .init(key: .divide, title: "÷", accessibilityLabel: "除")
            ]),
            makeRow([
                .init(key: .four, title: "4", accessibilityLabel: "数字四"),
                .init(key: .five, title: "5", accessibilityLabel: "数字五"),
                .init(key: .six, title: "6", accessibilityLabel: "数字六"),
                .init(key: .multiply, title: "×", accessibilityLabel: "乘")
            ]),
            makeRow([
                .init(key: .one, title: "1", accessibilityLabel: "数字一"),
                .init(key: .two, title: "2", accessibilityLabel: "数字二"),
                .init(key: .three, title: "3", accessibilityLabel: "数字三"),
                .init(key: .subtract, title: "−", accessibilityLabel: "减")
            ]),
            makeRow([
                .init(key: .on, title: "ON", accessibilityLabel: "开机和取消"),
                .init(key: .zero, title: "0", accessibilityLabel: "数字零"),
                .init(key: .decimal, title: ".", accessibilityLabel: "小数点"),
                .init(key: .add, title: "+", accessibilityLabel: "加")
            ]),
            makeRow([
                .init(key: .enter, title: "ENTER", accessibilityLabel: "回车")
            ])
        ]

        let stack = NSStackView(views: rows)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.distribution = .fillEqually
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor)
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func makeRow(_ descriptors: [KeyDescriptor]) -> NSStackView {
        let buttons = descriptors.map { descriptor in
            let button = CalculatorKeyControl(
                key: descriptor.key,
                title: descriptor.title,
                accessibilityLabel: descriptor.accessibilityLabel
            )
            button.onPressedChange = { [weak self] key, pressed in
                self?.onKeyChange?(key, pressed)
            }
            return button
        }
        let row = NSStackView(views: buttons)
        row.orientation = .horizontal
        row.alignment = .centerY
        row.distribution = .fillEqually
        row.spacing = 8
        row.translatesAutoresizingMaskIntoConstraints = false
        return row
    }
}
