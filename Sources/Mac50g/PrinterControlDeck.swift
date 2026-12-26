import AppKit
import Mac50gL10n

/// The host printer snapshot drives the control deck’s power and roll indicators.
@MainActor
final class PrinterControlDeck: NSView {
    let powerButton: NSButton = PrinterDeckButton(.power)
    let advanceButton: NSButton = PrinterDeckButton(.advance)
    let clearButton: NSButton = PrinterDeckButton(.clear)
    let printButton = actionButton("printer")
    let exportButton = actionButton("square.and.arrow.down")
    let shareButton = actionButton("square.and.arrow.up")

    var lightColor: NSColor? {
        didSet { updatePowerLight() }
    }
    var pulse: CGFloat = 0 {
        didSet { if pulse != oldValue { updatePowerLight() } }
    }

    func refreshLocalization() {
        func configure(_ button: NSButton, _ title: String, _ help: String? = nil) {
            button.title = title
            if button.image != nil { button.imagePosition = .imageOnly }
            button.toolTip = help ?? title
            button.setAccessibilityLabel(title)
        }
        configure(powerButton, L10n.printer("power"), L10n.printer("power.help"))
        configure(advanceButton, L10n.printer("feed"), L10n.printer("feed.help"))
        configure(clearButton, L10n.printer("clear"), L10n.printer("clear.help"))
        configure(printButton, L10n.printer("print"))
        configure(exportButton, L10n.printer("export"))
        configure(shareButton, L10n.printer("share"))
    }

    private func updatePowerLight() {
        powerButton.contentTintColor = lightColor?.blended(withFraction: pulse * 0.5, of: .white)
        powerButton.needsDisplay = true
    }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        refreshLocalization()
        for button in [powerButton, advanceButton, clearButton, printButton, exportButton, shareButton] {
            addSubview(button)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private static func actionButton(_ symbol: String) -> NSButton {
        let button = NSButton(title: "", target: nil, action: nil)
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 19, weight: .regular))
        button.imagePosition = .imageOnly
        button.isBordered = false
        button.contentTintColor = .white
        return button
    }

    override var isFlipped: Bool { true }
    private var dividerX: CGFloat { (bounds.width * 0.59).rounded() }

    override func layout() {
        super.layout()
        guard bounds.width > 0, bounds.height > 0 else { return }
        // Keep text on Feed and use icons for the other keys. Center each control group in its available width.
        let gap: CGFloat = 2
        let keyWidth = min(56, (dividerX - 24 - 2 * gap) / 3.6).rounded()
        let feedWidth = (keyWidth * 1.6).rounded()
        let groupWidth = 2 * keyWidth + feedWidth + 2 * gap
        var x = ((dividerX - groupWidth) / 2).rounded()
        for button in [powerButton, advanceButton, clearButton] {
            let width = button === advanceButton ? feedWidth : keyWidth
            button.frame = NSRect(x: x, y: 4, width: width, height: bounds.height - 8)
            x += width + gap
        }
        let column = min(56, (bounds.width - dividerX - 8) / 3)
        x = (dividerX + bounds.width - 3 * column) / 2
        for button in [printButton, exportButton, shareButton] {
            button.frame = NSRect(x: x.rounded(), y: 4, width: (x + column).rounded() - x.rounded(),
                                  height: bounds.height - 8)
            x += column
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard !bounds.isEmpty else { return }
        NSGradient(colors: [0x414143, 0x39393b, 0x323234].map(NSColor.init(graphiteRGB:)))?
            .draw(in: bounds, angle: 90)
        GraphiteFinish.drawGrain()
        NSColor.white.withAlphaComponent(0.33).setFill()
        NSRect(x: dividerX, y: 10, width: 1, height: bounds.height - 20).fill()
    }
}

/// Preserve NSButton tracking, toggling, and accessibility. Animate only the travel of the key face.
@MainActor
private final class PrinterDeckButton: NSButton {
    enum Kind { case power, advance, clear }

    private let kind: Kind

    init(_ kind: Kind) {
        self.kind = kind
        super.init(frame: .zero)
        setButtonType(kind == .power ? .pushOnPushOff : .momentaryPushIn)
        isBordered = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { false }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 12, bounds.height > 12 else { return }
        let pressed = isHighlighted && isEnabled
        let blue = kind == .advance && isEnabled
        let scale = min(0.8, bounds.height / 50)
        let radius = 8 * scale
        let rect = NSRect(x: 3, y: 3, width: bounds.width - 6, height: bounds.height - 5)
        let rim = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(pressed ? 0.4 : 0.85)
        shadow.shadowOffset = NSSize(width: 0, height: pressed ? -0.5 : -2)
        shadow.shadowBlurRadius = 3
        shadow.set()
        NSColor(graphiteRGB: 0x101012).setFill()
        rim.fill()
        NSGraphicsContext.restoreGraphicsState()

        let travel: CGFloat = pressed ? 1.8 : 0
        var face = rect.insetBy(dx: 1.6, dy: 1.7)
        face.origin.y += 2 - travel
        face.size.height -= 2
        let cap = NSBezierPath(roundedRect: face, xRadius: radius - 1.5, yRadius: radius - 1.5)
        let tones = blue ? [0x8ab9f6, 0x6395d7, 0x446ba0] : [0x646466, 0x49494b, 0x39393b]
        NSGradient(colors: tones.map(NSColor.init(graphiteRGB:)))?.draw(in: cap, angle: -90)
        NSGraphicsContext.saveGraphicsState()
        cap.addClip()
        GraphiteFinish.drawGrain()
        NSBezierPath(rect: NSRect(x: 0, y: face.maxY - radius,
                                  width: bounds.width, height: radius)).addClip()
        NSColor.white.withAlphaComponent(0.42).setStroke()
        cap.lineWidth = 2
        cap.stroke()
        NSGraphicsContext.restoreGraphicsState()
        if pressed {
            NSColor.black.withAlphaComponent(0.23).setFill()
            cap.fill()
        }

        let color = NSColor.white.withAlphaComponent(isEnabled ? 0.98 : 0.42)
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 18 * scale, weight: .semibold),
            .foregroundColor: color
        ]
        let label = kind == .advance ? title : ""
        let size = label.size(withAttributes: attributes)
        let gap = label.isEmpty ? 0 : 8 * scale
        let textX = face.midX + (23 * scale + gap - size.width) / 2
        let iconCenter = NSPoint(x: textX - gap - 11.5 * scale, y: face.midY)
        NSGraphicsContext.saveGraphicsState()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.45)
        shadow.shadowOffset = NSSize(width: 0, height: -1)
        shadow.shadowBlurRadius = 1.5
        shadow.set()
        label.draw(at: NSPoint(x: textX, y: face.midY - size.height / 2), withAttributes: attributes)
        drawIcon(at: iconCenter, scale: scale, color: color)
        NSGraphicsContext.restoreGraphicsState()
    }

    private func drawIcon(at center: NSPoint, scale: CGFloat, color: NSColor) {
        let transform = NSAffineTransform()
        transform.translateX(by: center.x, yBy: center.y)
        transform.scale(by: scale)
        transform.concat()
        color.set()
        let path = NSBezierPath()
        path.lineCapStyle = .round
        path.lineJoinStyle = .round
        path.lineWidth = 2
        switch kind {
        case .power:
            if state == .on && isEnabled { contentTintColor?.setStroke() }
            path.lineWidth = 2.6
            path.appendArc(withCenter: NSPoint(x: 0, y: -1), radius: 10,
                           startAngle: 121, endAngle: 419)
            path.move(to: NSPoint(x: 0, y: 12))
            path.line(to: NSPoint(x: 0, y: 1))
        case .advance:
            path.move(to: NSPoint(x: -9.5, y: -3))
            path.line(to: NSPoint(x: 0, y: 9.5))
            path.line(to: NSPoint(x: 9.5, y: -3))
            path.close()
            path.fill()
            path.removeAllPoints()
            path.move(to: NSPoint(x: -8.5, y: -8))
            path.line(to: NSPoint(x: 8.5, y: -8))
        case .clear:
            path.appendRoundedRect(NSRect(x: -7, y: -11, width: 14, height: 18),
                                   xRadius: 2, yRadius: 2)
            path.move(to: NSPoint(x: -9.5, y: 7))
            path.line(to: NSPoint(x: 9.5, y: 7))
            path.move(to: NSPoint(x: -3.5, y: 7))
            path.line(to: NSPoint(x: -3.5, y: 10.5))
            path.line(to: NSPoint(x: 3.5, y: 10.5))
            path.line(to: NSPoint(x: 3.5, y: 7))
            for x: CGFloat in [-2.3, 2.3] {
                path.move(to: NSPoint(x: x, y: 3.5))
                path.line(to: NSPoint(x: x, y: -7))
            }
        }
        path.stroke()
    }
}
