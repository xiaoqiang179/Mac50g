import AppKit
import Mac50gL10n

/// The reference follows the interface language. The examples remain literal HP object syntax.
@MainActor
final class RPLReferenceView: NSView {
    private static let entries = [
        ("qwerty.complex", "( )", "(3,4)"),
        ("qwerty.string", "\" \"", "\"HELLO\""),
        ("qwerty.vector", "[ ]", "[1 2 3]"),
        ("qwerty.matrix", "[[ ]]", "[[1 2][3 4]]"),
        ("qwerty.list", "{ }", "{1 2 3}"),
        ("qwerty.name", "' '", "'X'"),
        ("qwerty.algebraic", "' '", "'X^2+1'"),
        ("qwerty.program", "« »", "« DUP * »")
    ]
    private var rows: [[NSTextField]] = []

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        setAccessibilityRole(.group)
        for index in 0...Self.entries.count {
            let row = (0..<3).map { column in
                let label = NSTextField(labelWithString: "")
                label.textColor = NSColor(graphiteRGB: index == 0 ? 0x9ecaf7 : [0xf4f5f6, 0xb3e8bd, 0xfcf5e8][column])
                label.alignment = column == 1 ? .center : .left
                addSubview(label)
                return label
            }
            rows.append(row)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func localize() {
        setAccessibilityLabel(L10n.calculator("qwerty.reference"))
        rows[0][0].stringValue = L10n.calculator("qwerty.type")
        rows[0][1].stringValue = L10n.calculator("qwerty.symbol")
        rows[0][2].stringValue = L10n.calculator("qwerty.example")
        for (fields, entry) in zip(rows.dropFirst(), Self.entries) {
            fields[0].stringValue = L10n.calculator(entry.0)
            fields[1].stringValue = entry.1
            fields[2].stringValue = entry.2
        }
        needsLayout = true
    }

    override var isFlipped: Bool { true }

    private var textArea: NSRect {
        bounds.insetBy(dx: (bounds.width * 0.06).rounded(), dy: (bounds.height * 0.06).rounded())
    }

    override func layout() {
        super.layout()
        guard !bounds.isEmpty else { return }
        let area = textArea
        let pitch = area.height / CGFloat(rows.count)
        let size = min(28, area.width * 0.045, pitch * 0.56)
        let heading = NSFont.systemFont(ofSize: size, weight: .bold)
        let name = NSFont.systemFont(ofSize: size, weight: .semibold)
        let literal = NSFont.monospacedSystemFont(ofSize: size * 0.96, weight: .medium)
        let edges: [CGFloat] = [0, 0.35, 0.64, 1].map { area.minX + $0 * area.width }
        for (row, fields) in rows.enumerated() {
            let center = area.minY + pitch * (CGFloat(row) + 0.5)
            for (column, label) in fields.enumerated() {
                label.font = row == 0 ? heading : (column == 0 ? name : literal)
                let height = label.intrinsicContentSize.height
                label.frame = NSRect(x: edges[column].rounded(), y: (center - height / 2).rounded(),
                                     width: edges[column + 1].rounded() - edges[column].rounded(), height: height)
            }
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard !bounds.isEmpty else { return }
        GraphiteFinish.drawInset(in: bounds)
        let rim = NSBezierPath(roundedRect: bounds.insetBy(dx: 4, dy: 4), xRadius: 8, yRadius: 8)
        NSColor(graphiteRGB: 0x101113).setFill()
        rim.fill()
        let plate = NSBezierPath(roundedRect: bounds.insetBy(dx: 8, dy: 8), xRadius: 6, yRadius: 6)
        NSColor(graphiteRGB: 0x222225).setFill()
        plate.fill()
        let area = textArea
        let pitch = area.height / CGFloat(rows.count)
        NSColor.white.withAlphaComponent(0.38).setFill()
        for row in 1...rows.count {
            let edge = (area.minY + pitch * CGFloat(row)).rounded()
            NSRect(x: area.minX, y: edge, width: area.width, height: 1).fill()
        }
    }
}
