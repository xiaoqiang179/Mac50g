import AppKit
import Mac50gHost

extension NSColor {
    convenience init(graphiteRGB value: Int) {
        self.init(srgbRed: CGFloat(value >> 16) / 255, green: CGFloat((value >> 8) & 255) / 255,
                  blue: CGFloat(value & 255) / 255, alpha: 1)
    }
}

/// 默认键盘的绘制坐标向上为正。按下只改变键面的位置，不移动命中区。
@MainActor
struct CalculatorKeycap {
    let key: HP50gKey
    let title: String
    let left: String?
    let right: String?
    let alpha: String?
    static let travel: CGFloat = 1.6

    enum Direction: Int {
        case right = 0, up = 90, left = 180, down = 270

        func iconCenter(in rect: NSRect) -> NSPoint {
            let angle = CGFloat(rawValue) * .pi / 180
            return NSPoint(x: rect.midX + cos(angle) * rect.width * 0.31,
                           y: rect.midY + sin(angle) * rect.height * 0.31)
        }
    }

    var direction: Direction? {
        switch key {
        case .left: .left
        case .right: .right
        case .up: .up
        case .down: .down
        default: nil
        }
    }

    func contains(_ point: NSPoint, in bounds: NSRect) -> Bool {
        guard bounds.contains(point) else { return false }
        guard let direction else { return true }
        let x = point.x - bounds.midX, y = point.y - bounds.midY
        guard hypot(x, y) <= bounds.width / 2 else { return false }
        if abs(x) > abs(y) { return direction == (x < 0 ? .left : .right) }
        return direction == (y < 0 ? .down : .up)
    }

    private var hasLegendStrip: Bool {
        switch key {
        case .zero, .one, .two, .three, .four, .five, .six, .seven, .eight, .nine, .decimal, .space, .enter: true
        default: false
        }
    }

    private var tones: [Int] {
        switch key {
        case .alpha: [0x9cdcb0, 0x86cfa3, 0x77b991]
        case .leftShift: [0x96c5ff, 0x80b3f8, 0x70a1e2]
        case .rightShift: [0xffb095, 0xf6977f, 0xdf826b]
        case .enter: [0x689be9, 0x5185d9, 0x416fbc]
        default: hasLegendStrip ? [0x78787a, 0x616163, 0x707073] : [0x38383a, 0x2e2e30, 0x3a3a3c]
        }
    }

    func draw(in bounds: NSRect, travel: CGFloat, pressed: Bool, hover: Bool, outlined: Bool) {
        guard bounds.width > 8, bounds.height > 8 else { return }
        if let direction {
            let center = NSPoint(x: bounds.midX, y: bounds.midY)
            let angle = CGFloat(direction.rawValue)
            let path = NSBezierPath()
            let tip = direction.iconCenter(in: bounds)
            path.move(to: NSPoint(x: center.x + (tip.x - center.x) * 0.04,
                                  y: center.y + (tip.y - center.y) * 0.03))
            path.appendArc(withCenter: center, radius: bounds.width / 2 - 3.5,
                           startAngle: angle - 44.4, endAngle: angle + 44.4)
            path.close()
            path.lineJoinStyle = .round
            shade(path, pressed: pressed, hover: hover, outlined: outlined)
            label(title, center: NSPoint(x: tip.x, y: tip.y - travel), size: bounds.width * 0.17,
                  color: .white, width: bounds.width / 4)
            return
        }

        let scale = min(bounds.height / 55, bounds.width / 86, 1.45)
        let radius = 8 * scale
        let rim = NSRect(x: 1, y: 2, width: bounds.width - 2, height: bounds.height - 3)
        let base = NSBezierPath(roundedRect: rim, xRadius: radius, yRadius: radius)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowOffset = NSSize(width: 0, height: -1.2)
        shadow.shadowBlurRadius = 2.5
        shadow.shadowColor = NSColor.black.withAlphaComponent(pressed ? 0.35 : 0.85)
        shadow.set()
        NSColor(graphiteRGB: 0x19191b).setFill()
        base.fill()
        NSGraphicsContext.restoreGraphicsState()

        var face = rim.insetBy(dx: 0.7, dy: 0.5)
        face.origin.y += 2.4
        face.size.height -= 2.4
        let legendHeight = 15 * scale
        if hasLegendStrip {
            let strip = NSBezierPath(roundedRect: face, xRadius: radius, yRadius: radius)
            NSGradient(starting: NSColor(graphiteRGB: 0x353538), ending: NSColor(graphiteRGB: 0x1e1e20))?
                .draw(in: strip, angle: -90)
            NSColor.white.withAlphaComponent(0.13).setStroke()
            strip.stroke()
            face.size.height -= legendHeight
        }
        let top = face.maxY + (hasLegendStrip ? legendHeight : -travel)
        face.origin.y -= travel
        let path = NSBezierPath(roundedRect: face, xRadius: radius - 1, yRadius: radius - 1)
        shade(path, pressed: pressed, hover: hover, outlined: outlined)
        let margin = (hasLegendStrip ? 4 : 6) * scale
        let available = face.width - 2 * margin
        let legendY = top - legendHeight / 2 - (hasLegendStrip ? 0 : scale)
        let isAlpha = key == .alpha
        let legendSize = max(9, scale * 11.8)
        let font = NSFont.systemFont(ofSize: legendSize, weight: .medium)
        let lw = left?.size(withAttributes: [.font: font]).width ?? 0
        let rw = right?.size(withAttributes: [.font: font]).width ?? 0
        let fit = min(1, (available - 4) / max(1, lw + rw))
        if let left {
            label(left, center: NSPoint(x: face.minX + margin + lw * fit / 2, y: legendY),
                  size: legendSize, color: NSColor(graphiteRGB: isAlpha ? 0x14519e : 0x8bcaff), width: lw * fit)
        }
        if let right {
            label(right, center: NSPoint(x: face.maxX - margin - rw * fit / 2, y: legendY),
                  size: legendSize, color: NSColor(graphiteRGB: isAlpha ? 0xa03c26 : 0xffac87), width: rw * fit)
        }
        let y = face.midY - (hasLegendStrip || left == nil ? 0 : 5.5 * scale)
        if let alpha {
            label(alpha, center: NSPoint(x: face.maxX - margin - 5 * scale, y: y),
                  size: 12.5 * scale, color: NSColor(graphiteRGB: 0x95dda1), width: 12 * scale)
        }
        label(title, center: NSPoint(x: face.midX, y: y), size: titleSize * scale, weight: .semibold,
              color: isAlpha ? NSColor(graphiteRGB: 0x102c20) : .white,
              width: available - (alpha == nil ? 0 : 21 * scale))
    }

    private var titleSize: CGFloat {
        switch key {
        case .leftShift, .rightShift: 30
        case .multiply, .divide, .subtract, .add, .negate: 22
        case .enter, .space: 19
        case .backspace: 22
        case .alpha: 17
        case .soft1, .soft2, .soft3, .soft4, .soft5, .soft6: 21
        default: hasLegendStrip ? 25 : (title.count >= 4 ? 17 : 20)
        }
    }

    private func shade(_ path: NSBezierPath, pressed: Bool, hover: Bool, outlined: Bool) {
        let colors = tones.map(NSColor.init(graphiteRGB:))
        NSGradient(colors: colors)?.draw(in: path, angle: -90)
        if pressed || hover {
            (pressed ? NSColor.black : NSColor.white).withAlphaComponent(pressed ? 0.23 : 0.08).setFill()
            path.fill()
        }
        NSGraphicsContext.saveGraphicsState()
        path.addClip()
        path.lineWidth = 2
        NSColor.white.withAlphaComponent(pressed ? 0.04 : 0.15).setStroke()
        path.stroke()
        if !pressed {
            // 键帽顶缘的高光沿圆角延伸，底部保留一条较暗的倒角。
            let edge = path.bounds
            NSGradient(starting: NSColor.white.withAlphaComponent(0.4),
                       ending: .clear)?.draw(in: NSRect(x: edge.minX, y: edge.maxY - 1.8,
                                                        width: edge.width, height: 1.8), angle: -90)
            NSGradient(starting: NSColor.black.withAlphaComponent(0.36),
                       ending: .clear)?.draw(in: NSRect(x: edge.minX, y: edge.minY,
                                                        width: edge.width, height: 2.5), angle: 90)
        }
        GraphiteFinish.drawGrain()
        NSGraphicsContext.restoreGraphicsState()
        path.lineWidth = outlined ? 2 : 1
        (outlined ? NSColor(graphiteRGB: 0x69bdff) : NSColor.black.withAlphaComponent(0.55)).setStroke()
        path.stroke()
    }

    private func label(_ text: String, center: NSPoint, size: CGFloat, weight: NSFont.Weight = .medium,
                       color: NSColor, width: CGFloat) {
        guard width > 0 else { return }
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color,
            .kern: size > 14 ? 0.25 : 0
        ]
        let box = text.size(withAttributes: attrs)
        guard let context = NSGraphicsContext.current?.cgContext, box.width > 0 else { return }
        context.saveGState()
        context.translateBy(x: center.x, y: center.y)
        context.scaleBy(x: min(1, width / box.width), y: 1)
        context.setShadow(offset: CGSize(width: 0, height: -0.6), blur: 1,
                          color: NSColor.black.withAlphaComponent(0.45).cgColor)
        text.draw(at: NSPoint(x: -box.width / 2, y: -box.height / 2), withAttributes: attrs)
        context.restoreGState()
    }
}
