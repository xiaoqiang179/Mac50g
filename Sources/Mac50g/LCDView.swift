import AppKit

@MainActor
final class LCDView: NSView {
    private let pixelWidth: Int
    private let pixelHeight: Int
    private var pixels: [UInt8]

    init(pixelWidth: Int, pixelHeight: Int) {
        self.pixelWidth = pixelWidth
        self.pixelHeight = pixelHeight
        pixels = [UInt8](repeating: 0, count: pixelWidth * pixelHeight)
        super.init(frame: .zero)
        wantsLayer = true
        layer?.magnificationFilter = .nearest
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var isFlipped: Bool { true }

    func update(pixels: [UInt8]) {
        guard pixels.count == self.pixels.count else { return }
        self.pixels = pixels
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)

        guard let context = NSGraphicsContext.current?.cgContext else { return }
        context.setFillColor(NSColor(calibratedRed: 0.72, green: 0.78, blue: 0.60, alpha: 1).cgColor)
        context.fill(bounds)

        let scale = min(
            bounds.width / CGFloat(pixelWidth),
            bounds.height / CGFloat(pixelHeight)
        )
        let displaySize = NSSize(
            width: CGFloat(pixelWidth) * scale,
            height: CGFloat(pixelHeight) * scale
        )
        let origin = NSPoint(
            x: bounds.midX - displaySize.width / 2,
            y: bounds.midY - displaySize.height / 2
        )

        context.setFillColor(NSColor(calibratedRed: 0.08, green: 0.12, blue: 0.08, alpha: 1).cgColor)
        for row in 0..<pixelHeight {
            for column in 0..<pixelWidth where pixels[row * pixelWidth + column] != 0 {
                context.fill(
                    CGRect(
                        x: origin.x + CGFloat(column) * scale,
                        y: origin.y + CGFloat(row) * scale,
                        width: ceil(scale),
                        height: ceil(scale)
                    )
                )
            }
        }
    }
}
