import Mac50gHost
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
    var isInputAllowed: (() -> Bool)?
    var externalPressed = false {
        didSet { if oldValue != externalPressed { refreshPressedAppearance() } }
    }

    private let keyTitle: String
    private let leftShiftLabel: String?
    private let rightShiftLabel: String?
    private let alphaLabel: String?
    private let style: Style
    private var keyPressed = false
    private var mouseTracking = false
    private var inputGeneration: UInt64 = 0
    private var appearsPressed: Bool { keyPressed || externalPressed }

    init(
        key: HP50gKey,
        title: String,
        accessibilityLabel: String,
        leftShift: String? = nil,
        rightShift: String? = nil,
        alpha: String? = nil,
        style: Style = .standard
    ) {
        calculatorKey = key
        keyTitle = title
        leftShiftLabel = leftShift
        rightShiftLabel = rightShift
        alphaLabel = alpha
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
        guard isInputAllowed?() != false else { return }
        inputGeneration &+= 1
        mouseTracking = true
        setPressed(bounds.contains(convert(event.locationInWindow, from: nil)))
    }

    override func mouseDragged(with event: NSEvent) {
        guard mouseTracking, isInputAllowed?() != false else { return }
        setPressed(bounds.contains(convert(event.locationInWindow, from: nil)))
    }

    override func mouseUp(with event: NSEvent) {
        guard mouseTracking else { return }
        mouseTracking = false
        setPressed(false)
    }

    override func accessibilityPerformPress() -> Bool {
        focusKeyboardRoot()
        guard isInputAllowed?() != false else { return false }
        inputGeneration &+= 1
        let generation = inputGeneration
        setPressed(true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
            guard self?.inputGeneration == generation else { return }
            self?.setPressed(false)
        }
        return true
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        let fillColor = appearsPressed ? pressedColor : normalColor
        let borderColor = appearsPressed
            ? NSColor(calibratedRed: 0.98, green: 0.80, blue: 0.34, alpha: 1)
            : NSColor(calibratedWhite: 0.42, alpha: 1)
        let path = NSBezierPath(rect: bounds.insetBy(dx: 0.5, dy: 0.5))
        fillColor.setFill()
        path.fill()
        borderColor.setStroke()
        path.lineWidth = 1
        path.stroke()

        let subFont = NSFont.systemFont(ofSize: 11, weight: .medium)
        let subTop = bounds.maxY - subFont.ascender - 2
        if let leftText = leftShiftLabel {
            let leftAttributes: [NSAttributedString.Key: Any] = [
                .font: subFont,
                .foregroundColor: NSColor(calibratedRed: 0.35, green: 0.56, blue: 0.88, alpha: 1)
            ]
            leftText.draw(at: NSPoint(x: bounds.minX + 3, y: subTop), withAttributes: leftAttributes)
        }
        if let rightText = rightShiftLabel {
            let rightAttributes: [NSAttributedString.Key: Any] = [
                .font: subFont,
                .foregroundColor: NSColor(calibratedRed: 0.93, green: 0.42, blue: 0.39, alpha: 1)
            ]
            let size = rightText.size(withAttributes: rightAttributes)
            rightText.draw(at: NSPoint(x: bounds.maxX - size.width - 3, y: subTop), withAttributes: rightAttributes)
        }
        if let alphaText = alphaLabel {
            let alphaAttributes: [NSAttributedString.Key: Any] = [
                .font: subFont,
                .foregroundColor: NSColor(calibratedRed: 0.40, green: 0.76, blue: 0.53, alpha: 1)
            ]
            let size = alphaText.size(withAttributes: alphaAttributes)
            let alphaRect = NSRect(
                x: bounds.maxX - size.width - 4,
                y: bounds.midY - size.height / 2,
                width: size.width + 2,
                height: size.height
            )
            alphaText.draw(in: alphaRect, withAttributes: alphaAttributes)
        }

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
        if keyTitle.count >= 6 { return 12 }
        if keyTitle.count >= 4 { return 14 }
        return 18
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
        refreshPressedAppearance()
        onPressedChange?(calculatorKey, pressed)
    }

    func cancelInput() {
        inputGeneration &+= 1
        mouseTracking = false
        setPressed(false)
    }

    private func refreshPressedAppearance() {
        setAccessibilityValue(appearsPressed ? "已按下" : "未按下")
        needsDisplay = true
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
