import AppKit

/// 打印机底座。电源和纸卷状态由宿主的打印机快照驱动。
@MainActor
final class PrinterControlDeck: NSView {
    let powerButton: NSButton = PrinterDeckButton(.power)
    let advanceButton: NSButton = PrinterDeckButton(.advance)
    let clearButton: NSButton = PrinterDeckButton(.clear)
    let statusLabel = NSTextField(labelWithString: "就绪")
    var lightColor: NSColor? {
        didSet { needsDisplay = true }
    }
    var pulse: CGFloat = 0 {
        didSet {
            if pulse != oldValue {
                setNeedsDisplay(NSRect(x: lightCenter.x - 30, y: lightCenter.y - 30, width: 60, height: 60))
            }
        }
    }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        statusLabel.textColor = .white
        statusLabel.lineBreakMode = .byTruncatingTail
        statusLabel.setAccessibilityLabel("打印机状态")
        addSubview(statusLabel)
        addSubview(powerButton)
        addSubview(advanceButton)
        addSubview(clearButton)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }

    private var scale: CGFloat { min(1, bounds.width / 402, max(0.85, bounds.height / 166)) }
    private var lightCenter: NSPoint {
        NSPoint(x: (bounds.width * 0.135).rounded(), y: (bounds.height * 0.19).rounded())
    }
    private var ventLeft: CGFloat { bounds.width - 128 * scale }

    override func layout() {
        super.layout()
        guard bounds.width > 0, bounds.height > 0 else { return }
        let center = lightCenter
        statusLabel.font = .systemFont(ofSize: 16 * scale, weight: .medium)
        let labelHeight = ceil(statusLabel.intrinsicContentSize.height)
        let labelLeft = center.x + (21 * scale).rounded()
        statusLabel.frame = NSRect(x: labelLeft, y: (center.y - labelHeight / 2).rounded(),
                                   width: max(0, ventLeft - labelLeft - 10), height: labelHeight)

        let inset = (17 * scale).rounded()
        let gap = (4 * scale).rounded()
        let stride = (bounds.width - 2 * inset + gap) / 3
        let top = (bounds.height * 0.39).rounded() - 3
        let height = min(59, 43 + max(0, bounds.height - 100) * 0.24).rounded() + 8
        for (index, button) in [powerButton, advanceButton, clearButton].enumerated() {
            let x = inset + CGFloat(index) * stride
            button.frame = NSRect(x: x.rounded(), y: top,
                                  width: max(0, (x + stride - gap).rounded() - x.rounded()),
                                  height: height)
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard !bounds.isEmpty else { return }
        let outline = NSBezierPath(roundedRect: bounds, xRadius: 10, yRadius: 10)
        outline.appendRect(NSRect(x: 0, y: 0, width: bounds.width, height: 12))
        NSGraphicsContext.saveGraphicsState()
        outline.addClip()
        NSGradient(colors: [0x414143, 0x39393b, 0x323234].map(NSColor.init(graphiteRGB:)))?
            .draw(in: bounds, angle: 90)
        GraphiteFinish.drawGrain()
        NSGraphicsContext.restoreGraphicsState()

        let center = lightCenter
        for offset: CGFloat in [-13, 4] {
            let rect = NSRect(x: ventLeft, y: center.y + offset * scale - 3 * scale,
                              width: 96 * scale, height: 6 * scale)
            let lip = NSBezierPath(roundedRect: rect.offsetBy(dx: 0, dy: 1), xRadius: 3, yRadius: 3)
            NSColor.white.withAlphaComponent(0.25).setFill()
            lip.fill()
            let slot = NSBezierPath(roundedRect: rect, xRadius: 3, yRadius: 3)
            NSGradient(starting: NSColor(graphiteRGB: 0x101012), ending: NSColor(graphiteRGB: 0x363638))?
                .draw(in: slot, angle: 90)
        }

        let radius = (8 * scale).rounded()
        let lens = NSBezierPath(ovalIn: NSRect(x: center.x - radius, y: center.y - radius,
                                                width: radius * 2, height: radius * 2))
        NSColor.black.withAlphaComponent(0.55).setStroke()
        lens.lineWidth = 1.5
        lens.stroke()
        NSGraphicsContext.saveGraphicsState()
        if let lightColor {
            let glow = NSShadow()
            glow.shadowColor = lightColor.withAlphaComponent(0.85)
            glow.shadowOffset = .zero
            glow.shadowBlurRadius = 9 + pulse * 7
            glow.set()
            (lightColor.blended(withFraction: pulse * 0.5, of: .white) ?? lightColor).setFill()
            lens.fill()
        } else {
            NSColor(graphiteRGB: 0x202224).setFill()
            lens.fill()
        }
        NSGraphicsContext.restoreGraphicsState()
        NSGradient(starting: NSColor.white.withAlphaComponent(0.20), ending: .clear)?
            .draw(in: lens, angle: 90)
    }
}

/// 保留 NSButton 的事件跟踪、切换和辅助功能行为，按下只改变键面的行程。
@MainActor
private final class PrinterDeckButton: NSButton {
    enum Kind: String {
        case power = "电源"
        case advance = "进纸"
        case clear = "清除"
    }

    private let kind: Kind

    init(_ kind: Kind) {
        self.kind = kind
        super.init(frame: .zero)
        setButtonType(kind == .power ? .pushOnPushOff : .momentaryPushIn)
        isBordered = false
        title = kind.rawValue
        setAccessibilityLabel(title)
        toolTip = switch kind {
        case .power: "打开或关闭打印机"
        case .advance: "进纸一行"
        case .clear: "清除当前纸带…"
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { false }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 12, bounds.height > 12 else { return }
        let pressed = isHighlighted && isEnabled
        let blue = kind == .advance && isEnabled
        let scale = min(1, bounds.width / 118, bounds.height / 60)
        let radius = 11 * scale
        let rect = NSRect(x: 3, y: 5, width: bounds.width - 6, height: bounds.height - 8)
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
        let size = title.size(withAttributes: attributes)
        let gap = 11 * scale
        let textX = face.midX + (23 * scale + gap - size.width) / 2
        let iconCenter = NSPoint(x: textX - gap - 11.5 * scale, y: face.midY)
        NSGraphicsContext.saveGraphicsState()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.45)
        shadow.shadowOffset = NSSize(width: 0, height: -1)
        shadow.shadowBlurRadius = 1.5
        shadow.set()
        title.draw(at: NSPoint(x: textX, y: face.midY - size.height / 2), withAttributes: attributes)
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
            if state == .on && isEnabled { NSColor(graphiteRGB: 0x57f47f).setStroke() }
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
