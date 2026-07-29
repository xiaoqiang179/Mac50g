import AppKit
import Mac50gHost

@MainActor
final class PrinterPaperPrintView: NSView {
    private let image: CGImage

    init(raster: HP82240PaperRaster) throws {
        image = try HP82240PaperDocumentEncoder.makeImage(
            width: raster.width,
            height: raster.height,
            bytesPerRow: raster.bytesPerRow,
            pixels: raster.grayscalePixels
        )
        super.init(frame: NSRect(
            x: 0,
            y: 0,
            width: raster.width,
            height: raster.height
        ))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.white.setFill()
        dirtyRect.fill()
        NSImage(
            cgImage: image,
            size: NSSize(width: image.width, height: image.height)
        ).draw(
            in: bounds,
            from: .zero,
            operation: .copy,
            fraction: 1,
            respectFlipped: true,
            hints: [.interpolation: NSImageInterpolation.none]
        )
    }
}
