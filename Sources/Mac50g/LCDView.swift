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
        layer?.contentsGravity = .resizeAspect
        layer?.backgroundColor = CGColor(
            red: 0.72, green: 0.78, blue: 0.60, alpha: 1
        )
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
        // Set layer contents directly — bypasses draw(_:) and the AppKit
        // display cycle so the LCD updates immediately when new data arrives.
        // Core Animation composites the CGImage on the GPU at the next vsync.
        layer?.contents = Self.makeLCDImage(
            pixels: pixels,
            pixelWidth: pixelWidth,
            pixelHeight: pixelHeight
        )
    }

    /// Build a CGImage from the LCD pixel buffer.
    ///
    /// When used as `CALayer.contents`, Core Animation treats the first row
    /// of image data as the bottom of the content.  `isGeometryFlipped` on
    /// the layer then flips this vertically so that the bottom of the image
    /// maps to the top of the view — matching our `isFlipped = true`
    /// coordinate system where row 0 is at the top.  We therefore write
    /// pixel row 0 into bitmap row 0; no manual reversal is needed.
    private static func makeLCDImage(
        pixels: [UInt8],
        pixelWidth: Int,
        pixelHeight: Int
    ) -> CGImage? {
        let bytesPerRow = pixelWidth * 4
        var bitmap = [UInt8](repeating: 0, count: pixelHeight * bytesPerRow)

        // LCD colours: background ≈ #B8C799, foreground ≈ #141F14
        let bgR: UInt8 = 184; let bgG: UInt8 = 199; let bgB: UInt8 = 153
        let fgR: UInt8 = 20;  let fgG: UInt8 = 31;  let fgB: UInt8 = 20

        for row in 0..<pixelHeight {
            var offset = row * bytesPerRow
            for col in 0..<pixelWidth {
                if pixels[row * pixelWidth + col] != 0 {
                    bitmap[offset]     = fgR
                    bitmap[offset + 1] = fgG
                    bitmap[offset + 2] = fgB
                } else {
                    bitmap[offset]     = bgR
                    bitmap[offset + 1] = bgG
                    bitmap[offset + 2] = bgB
                }
                bitmap[offset + 3] = 255
                offset += 4
            }
        }

        guard let provider = CGDataProvider(data: Data(bitmap) as CFData) else {
            return nil
        }
        return CGImage(
            width: pixelWidth,
            height: pixelHeight,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: bytesPerRow,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent
        )
    }
}
