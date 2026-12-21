import AppKit
import Emu48LegacyCore
import Mac50gHost

@MainActor
final class LCDView: NSView {
    let geometry: LCDBezelGeometry
    private var pixels: [UInt8]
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

        // 屏幕底色（关态像素与像素间隙共用）。
        color(palette.background).setFill()
        bounds.fill()

        // 像素内容在绿色 LCD 玻璃内部再缩进，避免文字和菜单贴边。
        let contentInset = CGFloat(geometry.screenContentInset)
        let pixelBounds = bounds.insetBy(dx: contentInset, dy: contentInset)
        guard pixelBounds.width > 0, pixelBounds.height > 0 else { return }

        // 开态像素：四周留出细微像素间隙，露出底色。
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

    /// 沿左上到右下叠加一层柔和的白色玻璃反光。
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

    /// 玻璃边缘一圈向内的暗渐变，营造屏幕略微凹陷的观感。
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

        // 上边（flipped 坐标下 minY 为顶部）。
        edgeGradient(
            from: CGPoint(x: bounds.minX, y: bounds.minY),
            to: CGPoint(x: bounds.minX, y: bounds.minY + edge)
        )
        // 下边。
        edgeGradient(
            from: CGPoint(x: bounds.minX, y: bounds.maxY),
            to: CGPoint(x: bounds.minX, y: bounds.maxY - edge)
        )
        // 左边。
        edgeGradient(
            from: CGPoint(x: bounds.minX, y: bounds.minY),
            to: CGPoint(x: bounds.minX + edge, y: bounds.minY)
        )
        // 右边。
        edgeGradient(
            from: CGPoint(x: bounds.maxX, y: bounds.minY),
            to: CGPoint(x: bounds.maxX - edge, y: bounds.minY)
        )

        context.restoreGState()
    }
}
