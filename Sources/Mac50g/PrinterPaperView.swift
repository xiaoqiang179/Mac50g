import AppKit
import Mac50gHost

/// 以切纸口为基准排版。只画脏区内的原始 166 列点阵，保留整数倍像素。
@MainActor
final class PrinterPaperView: NSView {
    static let lineHeight: CGFloat = 16
    private var paper = HP82240PaperModel()
    private var leader: CGFloat = 0
    private var inkTop: CGFloat { bounds.maxY - 34 - CGFloat(paper.lineCount) * Self.lineHeight }
    private var paperTop: CGFloat { inkTop - leader }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
        setAccessibilityLabel("HP 82240B 纸带")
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
        let height = max(viewport.height, 46 + leader + CGFloat(paper.lineCount) * Self.lineHeight)
        let size = NSSize(width: viewport.width, height: height)
        if frame.size != size || oldLeader != leader {
            setFrameSize(size)
            needsDisplay = true
        }
    }

    func update(_ next: HP82240PaperModel) {
        paper = next
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        let tape = Self.tapeRect(width: bounds.width)
        guard tape.width >= 332, dirtyRect.maxY >= paperTop else { return }
        // 长纸卷仅在当前绘图区附近产生阴影，避免离屏绘制整卷。
        let shape = outline(tape, top: max(paperTop, dirtyRect.minY - 24))
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.23)
        shadow.shadowOffset = NSSize(width: 0, height: -3)
        shadow.shadowBlurRadius = 8
        shadow.set()
        NSColor(graphiteRGB: 0xfcfaf6).setFill()
        shape.fill()
        NSGraphicsContext.restoreGraphicsState()

        NSGraphicsContext.saveGraphicsState()
        shape.addClip()
        NSGradient(colors: [0xeeeae5, 0xfaf7f3, 0xfffdf9, 0xfaf7f4, 0xeeeae8].map(NSColor.init(graphiteRGB:)))?
            .draw(in: NSRect(x: tape.minX, y: dirtyRect.minY, width: tape.width, height: dirtyRect.height), angle: 0)
        GraphiteFinish.drawGrain()
        drawInk(in: dirtyRect, top: inkTop)
        let curl = NSRect(x: tape.minX, y: bounds.maxY - 90, width: tape.width, height: 90)
        NSGradient(colors: [0, 0.012, 0.04, 0.09, 0.26].map { NSColor.black.withAlphaComponent($0) })?
            .draw(in: curl, angle: 90)
        NSGraphicsContext.restoreGraphicsState()
    }

    private func outline(_ tape: NSRect, top: CGFloat) -> NSBezierPath {
        let shape = NSBezierPath()
        let left = tape.minX, right = tape.maxX, bottom = bounds.maxY
        let curl = min(12, (tape.width - 332) / 2)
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
        shape.line(to: NSPoint(x: left + curl, y: bottom))
        shape.curve(to: NSPoint(x: left, y: bottom - depth),
                    controlPoint1: NSPoint(x: left + curl / 2, y: bottom - depth / 5),
                    controlPoint2: NSPoint(x: left, y: bottom - depth / 2))
        shape.close()
        return shape
    }

    private func drawInk(in dirtyRect: NSRect, top: CGFloat) {
        let first = max(0, Int(floor((dirtyRect.minY - top) / Self.lineHeight)))
        let last = min(Int(paper.lineCount), Int(ceil((dirtyRect.maxY - top) / Self.lineHeight)))
        guard first < last else { return }
        let start = floor(bounds.midX) - 166
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current?.shouldAntialias = false
        NSColor(graphiteRGB: 0x222023).setFill()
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
