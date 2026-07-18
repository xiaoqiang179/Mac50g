import AppKit

@MainActor
final class CalculatorKeyControl: NSControl {
    enum Style {
        case standard
        case alpha
        case leftShift
        case rightShift
    }

    let calculatorKey: HP50gKey
    var onPressedChange: ((HP50gKey, Bool) -> Void)?

    private let keyTitle: String
    private let style: Style
    private var keyPressed = false

    init(
        key: HP50gKey,
        title: String,
        accessibilityLabel: String,
        style: Style = .standard
    ) {
        calculatorKey = key
        keyTitle = title
        self.style = style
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
        let fillColor = keyPressed ? pressedColor : normalColor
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
            .font: NSFont.systemFont(ofSize: titleFontSize, weight: .semibold),
            .foregroundColor: style == .alpha ? NSColor.black : NSColor.white,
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

    private var titleFontSize: CGFloat {
        if keyTitle.count >= 6 { return 11 }
        if keyTitle.count >= 4 { return 13 }
        return 17
    }

    private var normalColor: NSColor {
        switch style {
        case .standard:
            return NSColor(calibratedWhite: 0.12, alpha: 1)
        case .alpha:
            return NSColor(calibratedRed: 0.40, green: 0.76, blue: 0.53, alpha: 1)
        case .leftShift:
            return NSColor(calibratedRed: 0.35, green: 0.56, blue: 0.88, alpha: 1)
        case .rightShift:
            return NSColor(calibratedRed: 0.93, green: 0.42, blue: 0.39, alpha: 1)
        }
    }

    private var pressedColor: NSColor {
        normalColor.blended(withFraction: 0.32, of: .white) ?? normalColor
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
