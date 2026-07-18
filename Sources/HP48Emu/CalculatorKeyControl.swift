import AppKit

@MainActor
final class CalculatorKeyControl: NSControl {
    let calculatorKey: HP50gKey
    var onPressedChange: ((HP50gKey, Bool) -> Void)?

    private let keyTitle: String
    private var keyPressed = false

    init(key: HP50gKey, title: String, accessibilityLabel: String) {
        calculatorKey = key
        keyTitle = title
        super.init(frame: .zero)
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        setAccessibilityLabel(accessibilityLabel)
        setAccessibilityValue("未按下")
        toolTip = accessibilityLabel
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var acceptsFirstResponder: Bool { false }

    override func mouseDown(with event: NSEvent) {
        focusKeyboardRoot()
        setPressed(bounds.contains(convert(event.locationInWindow, from: nil)))
        defer { setPressed(false) }

        guard let window else { return }
        while let next = window.nextEvent(
            matching: [.leftMouseDragged, .leftMouseUp]
        ) {
            let inside = bounds.contains(convert(next.locationInWindow, from: nil))
            if next.type == .leftMouseUp {
                return
            }
            setPressed(inside)
        }
    }

    override func accessibilityPerformPress() -> Bool {
        focusKeyboardRoot()
        setPressed(true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
            self?.setPressed(false)
        }
        return true
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        let fillColor = keyPressed
            ? NSColor(calibratedRed: 0.82, green: 0.62, blue: 0.18, alpha: 1)
            : NSColor(calibratedWhite: 0.12, alpha: 1)
        let borderColor = keyPressed
            ? NSColor(calibratedRed: 0.98, green: 0.80, blue: 0.34, alpha: 1)
            : NSColor(calibratedWhite: 0.42, alpha: 1)
        let path = NSBezierPath(
            roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5),
            xRadius: 6,
            yRadius: 6
        )
        fillColor.setFill()
        path.fill()
        borderColor.setStroke()
        path.lineWidth = 1
        path.stroke()

        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 17, weight: .semibold),
            .foregroundColor: NSColor.white,
            .paragraphStyle: paragraph
        ]
        let titleSize = keyTitle.size(withAttributes: attributes)
        let titleRect = NSRect(
            x: bounds.minX,
            y: bounds.midY - titleSize.height / 2,
            width: bounds.width,
            height: titleSize.height
        )
        keyTitle.draw(in: titleRect, withAttributes: attributes)
    }

    private func setPressed(_ pressed: Bool) {
        guard keyPressed != pressed else { return }
        keyPressed = pressed
        setAccessibilityValue(pressed ? "已按下" : "未按下")
        needsDisplay = true
        onPressedChange?(calculatorKey, pressed)
    }

    private func focusKeyboardRoot() {
        var ancestor = superview
        while let current = ancestor {
            if let keyboardRoot = current as? CalculatorKeyboardView {
                keyboardRoot.window?.makeFirstResponder(keyboardRoot)
                return
            }
            ancestor = current.superview
        }
    }
}
