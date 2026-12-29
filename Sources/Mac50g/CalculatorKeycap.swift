import AppKit
import Mac50gHost

extension NSColor {
    convenience init(graphiteRGB value: Int) {
        self.init(srgbRed: CGFloat(value >> 16) / 255, green: CGFloat((value >> 8) & 255) / 255,
                  blue: CGFloat(value & 255) / 255, alpha: 1)
    }
}

/// The default keyboard uses upward-positive coordinates. A press moves the key face while keeping the hit area fixed.
@MainActor
struct CalculatorKeycap {
    private let key: HP50gKey?
    private let finish: Finish
    let title: String
    let left: String?
    let right: String?
    let alpha: String?
    var primaryScaleLimit = CGFloat.infinity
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

    private enum Finish {
        case silver, disc, function, number, alpha, leftShift, rightShift, enter
    }

    init(key: HP50gKey, title: String, left: String?, right: String?, alpha: String?) {
        self.key = key
        self.title = title
        self.left = left
        self.right = right
        self.alpha = alpha
        finish = switch key {
        case .soft1, .soft2, .soft3, .soft4, .soft5, .soft6: .silver
        case .up, .down, .left, .right: .disc
        case .apps, .mode, .toolbox, .variables, .store, .next,
             .history, .evaluate, .quote, .symbolic, .backspace,
             .power, .squareRoot, .sine, .cosine, .tangent,
             .exponent, .negate, .variable, .reciprocal: .function
        case .zero, .one, .two, .three, .four, .five, .six, .seven, .eight, .nine,
             .decimal, .space, .on, .multiply, .divide, .subtract, .add: .number
        case .alpha: .alpha
        case .leftShift: .leftShift
        case .rightShift: .rightShift
        case .enter: .enter
        }
    }

    // The extension uses the same key surfaces and outlined legends, without inventing matrix keys.
    init(qwerty input: String) {
        key = nil
        left = nil
        right = nil
        alpha = nil
        title = ["SPC", "ENTER", "⌫"].contains(input) ? input : "qwerty-" + input
        if QWERTYLayout.pairs.contains(input) { finish = .silver }
        else if input == "ENTER" { finish = .enter }
        else if QWERTYLayout.symbols.contains(input) || input == "⌫" { finish = .function }
        else { finish = .number }
    }

    private var palette: (tones: [Int], darkInk: Bool) {
        switch finish {
        case .silver: ([0xd4d3d1, 0xb9b8b8, 0xaaa8aa, 0x969598], true)
        case .disc: ([0x99999e, 0xe7e7e8, 0xbdbdc0, 0x9b9b9f, 0xbcb9b8, 0x838387], true)
        case .function: ([0x696b6f, 0x4b4c50, 0x5c5d61, 0x505155], false)
        case .number: ([0x353639, 0x222326, 0x1c1c1e], false)
        case .alpha: ([0x9cdcb0, 0x86cfa3, 0x77b991], true)
        case .leftShift: ([0x96c5ff, 0x80b3f8, 0x70a1e2], true)
        case .rightShift: ([0xffb095, 0xf6977f, 0xdf826b], true)
        case .enter: ([0x689be9, 0x5185d9, 0x416fbc], false)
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
            shade(path, pressed: pressed, hover: hover, outlined: outlined, pad: bounds)
            drawLegends(in: bounds, travel: travel)
            return
        }

        let (scale, backing, face) = geometry(in: bounds, travel: travel)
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

        if hasLegendStrip {
            let strip = NSBezierPath(roundedRect: backing, xRadius: radius, yRadius: radius)
            NSGradient(starting: NSColor(graphiteRGB: 0x353538), ending: NSColor(graphiteRGB: 0x1e1e20))?
                .draw(in: strip, angle: -90)
            NSColor.white.withAlphaComponent(0.13).setStroke()
            strip.stroke()
        }
        let path = NSBezierPath(roundedRect: face, xRadius: radius - 1, yRadius: radius - 1)
        shade(path, pressed: pressed, hover: hover, outlined: outlined)
        drawLegends(in: bounds, travel: travel)
    }

    // Scale legends separately, align secondary labels to the edges, and leave space between letters and primary labels.
    // Keep the two-color strip on the numeric key base fixed while the key face travels vertically.
    func legends(in bounds: NSRect, travel: CGFloat) -> [Legend] {
        if let direction {
            let tip = direction.iconCenter(in: bounds)
            return [Legend(title, center: NSPoint(x: tip.x, y: tip.y - travel), scale: bounds.width / 130)]
        }
        let (scale, backing, face) = geometry(in: bounds, travel: travel)
        let margin = (hasLegendStrip ? 4 : 6) * scale
        let available = face.width - 2 * margin
        let legendY = hasLegendStrip ? backing.maxY - 7.5 * scale : face.maxY - 10 * scale
        let lw = left.map(Legend.width) ?? 0
        let rw = right.map(Legend.width) ?? 0
        let fit = min(scale, (available - 4 * scale) / max(1, lw + rw))
        var result = [Legend]()
        if let left {
            let center = NSPoint(x: face.minX + margin + lw * fit / 2, y: legendY)
            result.append(Legend(left, center: center, scale: fit))
        }
        if let right {
            let center = NSPoint(x: face.maxX - margin - rw * fit / 2, y: legendY)
            result.append(Legend(right, center: center, scale: fit))
        }
        var y = face.midY - (hasLegendStrip || left == nil ? 0 : 6 * scale)
        // The SVG sheet crops to the ink. Restore the baseline for punctuation on single-label keys.
        switch title {
        case "qwerty-_", "qwerty-,": y -= 6 * scale
        case "qwerty-\"\"", "qwerty-''": y += 5 * scale
        default: break
        }
        if let alpha {
            let center = NSPoint(x: face.maxX - margin - 5 * scale, y: y)
            result.append(Legend("alpha-\(alpha)", center: center, scale: scale))
        }
        let room = available - (alpha == nil ? 0 : 26 * scale)
        let center = NSPoint(x: face.midX, y: y)
        result.append(Legend(title, center: center, scale: min(primaryScaleLimit, scale, room / max(1, Legend.width(title)))))
        return result
    }

    private func geometry(in bounds: NSRect, travel: CGFloat) -> (scale: CGFloat, backing: NSRect, face: NSRect) {
        // A ten-column letter row has half the normal key pitch and no secondary legends.
        let scale = min(bounds.height / 55, bounds.width / (key == nil ? 43 : 86), 1.45)
        var backing = bounds.insetBy(dx: 1.7, dy: 1.5)
        backing.origin.y += 3.4
        backing.size.height -= 3.4
        var face = backing.offsetBy(dx: 0, dy: -travel)
        if hasLegendStrip { face.size.height -= 15 * scale }
        return (scale, backing, face)
    }

    private func drawLegends(in bounds: NSRect, travel: CGFloat) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.saveGState()
        if !palette.darkInk {
            context.setShadow(offset: CGSize(width: 0, height: -0.5), blur: 0.6,
                              color: NSColor.black.withAlphaComponent(0.4).cgColor)
        }
        for legend in legends(in: bounds, travel: travel) {
            // Align to device pixels to avoid resampling small labels at half-pixel positions.
            var rect = legend.frame
            let point = context.convertToDeviceSpace(rect.origin)
            rect.origin = context.convertToUserSpace(CGPoint(x: point.x.rounded(), y: point.y.rounded()))
            legend.image?.draw(in: rect)
        }
        context.restoreGState()
    }

    @MainActor
    struct Legend {
        // Each nested SVG uses 0.1 pt units. Split the sheet on first draw and cache the original paths.
        static let images: [String: NSImage] = {
            let data = Data(PackageResources.KeyLegends_svg)
            guard let root = try? XMLDocument(data: data).rootElement() else { return [:] }
            var images = [String: NSImage]()
            for svg in root.elements(forName: "svg") {
                guard let name = svg.attribute(forName: "data-label")?.stringValue else { continue }
                let image = NSImage(data: Data(svg.xmlString.utf8))
                image?.cacheMode = .never
                images[name] = image
            }
            return images
        }()

        let name: String
        let frame: NSRect
        let scale: CGFloat
        var image: NSImage? { Self.images[name] }

        static func width(_ name: String) -> CGFloat { (images[name]?.size.width ?? 0) / 10 }

        init(_ name: String, center: NSPoint, scale: CGFloat) {
            self.name = name
            self.scale = scale
            let size = Self.images[name]?.size ?? .zero
            let w = size.width * scale / 10
            let h = size.height * scale / 10
            frame = NSRect(x: center.x - w / 2, y: center.y - h / 2, width: w, height: h)
        }
    }

    private func shade(_ path: NSBezierPath, pressed: Bool, hover: Bool, outlined: Bool, pad: NSRect? = nil) {
        let gradient = NSGradient(colors: palette.tones.map(NSColor.init(graphiteRGB:)))
        NSGraphicsContext.saveGraphicsState()
        path.addClip()
        // All four sectors share one metallic reflection across the disc. Press and hover affect one sector at a time.
        if let pad {
            gradient?.draw(in: pad, angle: -65)
        } else {
            gradient?.draw(in: path.bounds, angle: -90)
        }
        if pressed || hover {
            (pressed ? NSColor.black : NSColor.white).withAlphaComponent(pressed ? 0.23 : 0.08).setFill()
            path.fill()
        }
        path.lineWidth = 2
        NSColor.white.withAlphaComponent(pressed ? 0.04 : 0.15).setStroke()
        path.stroke()
        if !pressed {
            // Follow the rounded top edge with a highlight and keep a darker bevel along the bottom.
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
}
