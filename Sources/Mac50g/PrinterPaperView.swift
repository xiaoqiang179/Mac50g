import AppKit
import Mac50gHost

/// Interpolate only printed rows. Repeated feeds resume from the displayed position with bounded pending travel.
struct PrinterPaperMotion {
    private(set) var offset: CGFloat = 0
    private(set) var tear: CGFloat?
    private var start: TimeInterval = 0
    private var distance: CGFloat = 0

    var active: Bool { offset > 0 || tear != nil }

    mutating func advance(by points: CGFloat, at now: TimeInterval) {
        guard points > 0 else { return }
        tear = nil
        distance = min(160, offset + points)
        start = now
        offset = distance
    }

    mutating func detach(at now: TimeInterval) {
        start = now
        offset = 0
        distance = 0
        tear = 0
    }

    mutating func step(at now: TimeInterval) {
        let elapsed = max(0, now - start)
        if tear != nil {
            tear = elapsed >= 0.78 ? nil : elapsed / 0.78
        } else {
            let duration = min(0.42, 0.17 + distance / 500)
            let t = min(1, elapsed / duration)
            offset = distance * (1 - t) * (1 - t)
        }
    }
}

/// Anchor layout to the cutter. Draw only dirty sections of the original 166-column matrix at integer scale.
@MainActor
final class PrinterPaperView: NSView {
    static let lineHeight: CGFloat = 16
    // Screen paper and text-mode graphics use a lighter gray-green than the LCD. Exports keep the original monochrome dots.
    nonisolated static let paperColor = NSColor(graphiteRGB: 0xc6ceba)
    private var paper = HP82240PaperModel()
    private var leader: CGFloat = 0
    private(set) var head: UInt32 = 0
    private var inkTop: CGFloat { bounds.maxY - 34 - CGFloat(head) * Self.lineHeight }
    private var detached: (paper: HP82240PaperModel, inkTop: CGFloat)?
    private var frames: Task<Void, Never>?
    private(set) var motion = PrinterPaperMotion()
    var onTravel: ((CGFloat) -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    static func tapeRect(width: CGFloat) -> NSRect {
        let inset = max(0, min(floor((width - 332) / 2) - 4, max(12, floor((width - 356) / 2))))
        return NSRect(x: inset, y: 0, width: width - 2 * inset, height: 0)
    }

    func fit(_ viewport: NSSize) {
        let oldLeader = leader
        leader = min(144, max(48, floor(viewport.height * 0.24)))
        let height = max(viewport.height, 46 + leader + CGFloat(head) * Self.lineHeight)
        let size = NSSize(width: viewport.width, height: height)
        if frame.size != size || oldLeader != leader {
            setFrameSize(size)
            needsDisplay = true
        }
    }

    func update(_ next: HP82240PaperModel, snapshot: HP82240PrinterSnapshot, following: Bool) {
        let now = CACurrentMediaTime()
        let canAnimate = window?.isVisible == true && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if snapshot.replacesPaper {
            stopMotion()
            if canAnimate && !paper.rawData.isEmpty && next.rawData.isEmpty {
                // Retain a value copy of the torn roll. Subsequent output always goes to the new roll.
                detached = (paper, inkTop - visibleRect.minY)
                motion.detach(at: now)
            }
        } else if snapshot.currentLine > head && canAnimate &&
                    (following || bounds.height <= visibleRect.height + 1) && detached == nil {
            motion.advance(by: CGFloat(snapshot.currentLine - head) * Self.lineHeight, at: now)
        }
        paper = next
        head = snapshot.currentLine
        needsDisplay = true
        if motion.active && frames == nil { startFrames() }
    }

    private func startFrames() {
        frames = Task { [weak self] in
            while let self, !Task.isCancelled {
                motion.step(at: CACurrentMediaTime())
                guard motion.active, window?.isVisible == true,
                      !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else {
                    stopMotion()
                    return
                }
                onTravel?(motion.offset)
                setNeedsDisplay(visibleRect)
                try? await Task.sleep(for: .milliseconds(16))
            }
        }
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if window !== newWindow { stopMotion() }
        super.viewWillMove(toWindow: newWindow)
    }

    func stopMotion() {
        frames?.cancel()
        frames = nil
        motion = PrinterPaperMotion()
        detached = nil
        onTravel?(0)
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let tape = Self.tapeRect(width: bounds.width)
        guard tape.width >= 332 else { return }
        NSGraphicsContext.saveGraphicsState()
        bounds.clip()
        if let t = motion.tear, let detached {
            // Raise the new paper along the guide after the old sheet clears the cutter.
            let remaining = min(1, (1 - t) / 0.46)
            if remaining < 1 {
                drawSheet(paper, tape, dirtyRect, ink: inkTop + (bounds.height - inkTop + leader) * remaining * remaining)
            }
            drawTear(detached.paper, tape, ink: detached.inkTop, progress: t)
        } else {
            drawSheet(paper, tape, dirtyRect, ink: inkTop + motion.offset)
        }
        NSGraphicsContext.restoreGraphicsState()
    }

    private func drawTear(_ old: HP82240PaperModel, _ tape: NSRect, ink: CGFloat, progress: CGFloat) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        let split = min(1, progress / 0.43)
        let slide = max(0, (progress - 0.43) / 0.53)
        let pivot = (tape.minX + tape.width * split).rounded()
        let rise = min(46, bounds.height * 0.18) / tape.width
        let lift = slide * slide * (bounds.height + 24)
        // Pivot at the tear. Keep the right edge in the cutter while the left lifts to expose the teeth.
        if split < 1 {
            context.saveGState()
            context.clip(to: NSRect(x: pivot, y: 0, width: bounds.width - pivot, height: bounds.height))
            drawSheet(old, tape, bounds, ink: ink)
            context.restoreGState()
        }
        context.saveGState()
        if split < 1 {
            context.clip(to: NSRect(x: 0, y: 0, width: pivot, height: bounds.height))
        }
        context.translateBy(x: -slide * 15, y: -lift)
        context.concatenate(CGAffineTransform(a: 1, b: rise, c: 0, d: 1, tx: 0, ty: -pivot * rise))
        drawSheet(old, tape, bounds, ink: ink, torn: true, release: min(1, slide * 5))
        context.restoreGState()
    }

    private func drawSheet(_ model: HP82240PaperModel, _ tape: NSRect, _ dirtyRect: NSRect,
                           ink: CGFloat, torn: Bool = false, release: CGFloat = 0) {
        let top = ink - leader
        guard dirtyRect.maxY > top else { return }
        // Limit shadows to the area near the drawing region to avoid rendering an entire long roll offscreen.
        let shape = outline(tape, top: max(top, dirtyRect.minY - 24), torn: torn)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.23)
        shadow.shadowOffset = NSSize(width: 0, height: -3)
        shadow.shadowBlurRadius = 8
        shadow.set()
        Self.paperColor.setFill()
        shape.fill()
        NSGraphicsContext.restoreGraphicsState()

        NSGraphicsContext.saveGraphicsState()
        shape.addClip()
        let edge = NSColor(graphiteRGB: 0xb1baa6)
        NSGradient(colors: [edge, Self.paperColor, NSColor(graphiteRGB: 0xcdd5c1), Self.paperColor, edge])?
            .draw(in: NSRect(x: tape.minX, y: dirtyRect.minY, width: tape.width, height: dirtyRect.height), angle: 0)
        GraphiteFinish.drawGrain()
        drawInk(model, in: dirtyRect, top: ink)
        let depth: CGFloat = 90 - 78 * release
        let curl = NSRect(x: tape.minX, y: bounds.maxY - depth, width: tape.width, height: depth)
        NSGradient(colors: [0, 0.012, 0.04, 0.09, 0.26].map { NSColor.black.withAlphaComponent($0) })?
            .draw(in: curl, angle: 90)
        NSGraphicsContext.restoreGraphicsState()
    }

    private func outline(_ tape: NSRect, top: CGFloat, torn: Bool) -> NSBezierPath {
        let shape = NSBezierPath()
        let left = tape.minX, right = tape.maxX, bottom = bounds.maxY
        let curl = torn ? 0 : min(12, (tape.width - 332) / 2)
        let depth = min(140, (bottom - top) * 0.65)
        shape.move(to: NSPoint(x: left, y: top))
        let count = Int(tape.width / 12)
        let step = tape.width / CGFloat(count)
        for i in 0..<count {
            let x = left + CGFloat(i) * step
            shape.line(to: NSPoint(x: x + step / 2, y: top + 5))
            shape.line(to: NSPoint(x: x + step, y: top))
        }
        shape.line(to: NSPoint(x: right, y: bottom - depth))
        shape.curve(to: NSPoint(x: right - curl, y: bottom),
                    controlPoint1: NSPoint(x: right, y: bottom - depth / 2),
                    controlPoint2: NSPoint(x: right - curl / 2, y: bottom - depth / 5))
        if torn {
            for i in (0..<count).reversed() {
                let x = left + CGFloat(i) * step
                shape.line(to: NSPoint(x: x + step / 2, y: bottom - 5))
                shape.line(to: NSPoint(x: x, y: bottom))
            }
        }
        shape.line(to: NSPoint(x: left + curl, y: bottom))
        shape.curve(to: NSPoint(x: left, y: bottom - depth),
                    controlPoint1: NSPoint(x: left + curl / 2, y: bottom - depth / 5),
                    controlPoint2: NSPoint(x: left, y: bottom - depth / 2))
        shape.close()
        return shape
    }

    private func drawInk(_ paper: HP82240PaperModel, in dirtyRect: NSRect, top: CGFloat) {
        let first = max(0, Int(floor((dirtyRect.minY - top) / Self.lineHeight)))
        let last = min(Int(paper.lineCount), Int(ceil((dirtyRect.maxY - top) / Self.lineHeight)))
        guard first < last else { return }
        let start = floor(bounds.midX) - 166
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current?.shouldAntialias = false
        NSColor(graphiteRGB: 0x141b16).setFill()
        paper.columns.withUnsafeBytes { buffer in
            let columns = buffer.bindMemory(to: UInt8.self)
            for line in first..<last {
                let ink = NSBezierPath()
                for column in 0..<166 {
                    let bits = columns[line * 166 + column]
                    guard bits != 0 else { continue }
                    for bit in 0..<8 where bits & (1 << bit) != 0 {
                        ink.appendRect(NSRect(x: start + CGFloat(column * 2),
                                              y: top + CGFloat(line * 16 + bit * 2), width: 2, height: 2))
                    }
                }
                ink.fill()
            }
        }
        NSGraphicsContext.restoreGraphicsState()
    }
}
