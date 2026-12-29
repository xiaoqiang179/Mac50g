import AppKit
import Emu48LegacyCore
import Mac50gHost

@MainActor
final class LCDView: NSView {
    let geometry: LCDBezelGeometry
    private(set) var pixels: [UInt8]
    private let palette = LCDAppearance.hp50g

    static func geometry(for model: HPEmu48LegacyModel) -> LCDBezelGeometry {
        guard let info = hpemu48_legacy_model_info(model)?.pointee, info.canLoad != 0 else {
            preconditionFailure("Unsupported calculator model")
        }
        var geometry = LCDBezelGeometry.hp50g
        geometry.pixelWidth = Int(info.lcdWidth)
        geometry.pixelHeight = Int(info.lcdHeight)
        return geometry
    }

    init(pixelWidth: Int, pixelHeight: Int) {
        geometry = LCDBezelGeometry(pixelWidth: pixelWidth, pixelHeight: pixelHeight,
                                    bezelInset: LCDBezelGeometry.hp50g.bezelInset,
                                    screenContentInset: LCDBezelGeometry.hp50g.screenContentInset)
        pixels = [UInt8](repeating: 0, count: pixelWidth * pixelHeight)
        super.init(frame: .zero)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var isFlipped: Bool { true }

    func update(pixels: [UInt8]) {
        guard pixels.count == self.pixels.count else { return }
        guard pixels != self.pixels else { return }
        self.pixels = pixels
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 0, bounds.height > 0, !pixels.isEmpty else { return }

        // Off pixels and pixel gaps share the screen background.
        color(palette.background).setFill()
        bounds.fill()

        // Inset the content within the green LCD glass to keep text and menus away from the edge.
        let contentInset = CGFloat(geometry.screenContentInset)
        let pixelBounds = bounds.insetBy(dx: contentInset, dy: contentInset)
        guard pixelBounds.width > 0, pixelBounds.height > 0 else { return }

        // Leave a thin gap around lit pixels to reveal the background.
        let pixelWidth = geometry.pixelWidth
        let pixelHeight = geometry.pixelHeight
        let cellWidth = pixelBounds.width / CGFloat(pixelWidth)
        let cellHeight = pixelBounds.height / CGFloat(pixelHeight)
        let insetX = cellWidth * CGFloat(palette.gapFraction) / 2
        let insetY = cellHeight * CGFloat(palette.gapFraction) / 2

        color(palette.foreground).setFill()
        for row in 0..<pixelHeight {
            for column in 0..<pixelWidth
            where pixels[row * pixelWidth + column] != 0 {
                let rect = NSRect(
                    x: pixelBounds.minX + CGFloat(column) * cellWidth + insetX,
                    y: pixelBounds.minY + CGFloat(row) * cellHeight + insetY,
                    width: cellWidth - insetX * 2,
                    height: cellHeight - insetY * 2
                )
                rect.fill()
            }
        }

        drawGlassHighlight()
        drawInnerShadow()
    }

    private func color(_ rgb: LCDAppearance.RGB, alpha: CGFloat = 1) -> NSColor {
        NSColor(
            srgbRed: CGFloat(rgb.red),
            green: CGFloat(rgb.green),
            blue: CGFloat(rgb.blue),
            alpha: alpha
        )
    }

    /// Overlay a soft white glass reflection from top left to bottom right.
    private func drawGlassHighlight() {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        let colors = [
            NSColor(calibratedWhite: 1, alpha: 0).cgColor,
            NSColor(calibratedWhite: 1, alpha: CGFloat(palette.highlightAlpha)).cgColor,
            NSColor(calibratedWhite: 1, alpha: 0).cgColor
        ] as CFArray
        guard let gradient = CGGradient(
            colorsSpace: CGColorSpaceCreateDeviceRGB(),
            colors: colors,
            locations: [0, 0.25, 1]
        ) else { return }
        context.drawLinearGradient(
            gradient,
            start: CGPoint(x: bounds.minX, y: bounds.minY),
            end: CGPoint(x: bounds.maxX, y: bounds.maxY),
            options: []
        )
    }

    /// A dark inward gradient at the glass edge gives the screen a slight recess.
    private func drawInnerShadow() {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        let edge: CGFloat = 5
        let color = CGColor(red: 0, green: 0, blue: 0, alpha: 0.30)
        guard let clearColor = color.copy(alpha: 0) else { return }

        context.saveGState()
        context.clip(to: bounds)

        func edgeGradient(from start: CGPoint, to end: CGPoint) {
            guard let gradient = CGGradient(
                colorsSpace: CGColorSpaceCreateDeviceRGB(),
                colors: [color, clearColor] as CFArray,
                locations: [0, 1]
            ) else { return }
            context.drawLinearGradient(gradient, start: start, end: end, options: [])
        }

        // Top edge (minY in flipped coordinates).
        edgeGradient(
            from: CGPoint(x: bounds.minX, y: bounds.minY),
            to: CGPoint(x: bounds.minX, y: bounds.minY + edge)
        )
        // Bottom edge.
        edgeGradient(
            from: CGPoint(x: bounds.minX, y: bounds.maxY),
            to: CGPoint(x: bounds.minX, y: bounds.maxY - edge)
        )
        // Left edge.
        edgeGradient(
            from: CGPoint(x: bounds.minX, y: bounds.minY),
            to: CGPoint(x: bounds.minX + edge, y: bounds.minY)
        )
        // Right edge.
        edgeGradient(
            from: CGPoint(x: bounds.maxX, y: bounds.minY),
            to: CGPoint(x: bounds.maxX - edge, y: bounds.minY)
        )

        context.restoreGState()
    }
}
