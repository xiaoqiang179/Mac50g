import AppKit
import Mac50gHost

/// 默认面板的布局与材质。KML 皮肤使用自己的视图和几何信息。
@MainActor
final class CalculatorFaceView: NSView {
    private let lcd: LCDView
    private let keyboard: HP50gKeyboardPanel
    let indicators = CalculatorAnnunciatorView()
    private let status: NSTextField
    private var bezel = NSRect.zero

    init(lcd: LCDView, keyboard: HP50gKeyboardPanel, status: NSTextField) {
        self.lcd = lcd
        self.keyboard = keyboard
        self.status = status
        super.init(frame: .zero)
        autoresizingMask = [.width, .height]
        lcd.layer?.cornerRadius = 8
        lcd.layer?.masksToBounds = true
        for child in [indicators, lcd, keyboard, status] { addSubview(child) }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }

    override func layout() {
        super.layout()
        guard bounds.width > 0, bounds.height > 0 else { return }
        let geometry = LCDBezelGeometry.hp50g
        let width = min(bounds.width, bounds.height * 0.6)
        let scale = width / 576
        let left = (bounds.midX - 274 * scale).rounded()
        // 顶部与系统窗口按钮共用一行，LCD 始终在 AppKit 的无遮挡区域内。
        let top = max(30, safeAreaInsets.top, (33 * scale).rounded())
        let bezelWidth = bounds.width - left * 2
        let horizontalInset = CGFloat(geometry.bezelInset) + 3
        let verticalInset = CGFloat(geometry.bezelInset) - 1
        let margin = CGFloat(geometry.screenContentInset)
        let height = (bezelWidth - 2 * (horizontalInset + margin)) * CGFloat(geometry.outerHeightMultiplier)
            + 2 * (verticalInset + margin)
        bezel = NSRect(x: left, y: top, width: bezelWidth, height: height.rounded())
        lcd.frame = bezel.insetBy(dx: horizontalInset, dy: verticalInset)
        let lightsOnRight = window?.windowTitlebarLayoutDirection == .rightToLeft
        indicators.frame = NSRect(x: lightsOnRight ? bezel.minX + 1 : bezel.maxX - 179,
                                  y: ((top - 24) / 2).rounded(), width: 178, height: 24)
        let keyTop = bezel.maxY + (12 * scale).rounded()
        let keyHeight = min(655 * scale, bounds.height - keyTop - (54 * scale).rounded())
        keyboard.frame = NSRect(x: left, y: keyTop, width: bezelWidth, height: max(0, keyHeight.rounded()))
        status.frame = NSRect(x: left, y: keyboard.frame.maxY + 7, width: bezelWidth, height: 32)
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        GraphiteFinish.drawHousing(in: bounds)
        guard bezel.width > 0 else { return }
        let outer = NSBezierPath(roundedRect: bezel, xRadius: 17, yRadius: 17)
        NSGradient(colors: [0x212224, 0x2c2d2f, 0x303033, 0x4a4b4d].map(NSColor.init(graphiteRGB:)))?
            .draw(in: outer, angle: 90)
        NSGraphicsContext.saveGraphicsState()
        outer.addClip()
        NSGradient(starting: .clear, ending: NSColor.white.withAlphaComponent(0.29))?
            .draw(in: NSRect(x: bezel.minX, y: bezel.maxY - 6, width: bezel.width, height: 6), angle: 90)
        NSGraphicsContext.restoreGraphicsState()
        let inner = NSBezierPath(roundedRect: bezel.insetBy(dx: 5, dy: 5), xRadius: 12, yRadius: 12)
        NSGradient(starting: NSColor(graphiteRGB: 0x101011), ending: NSColor(graphiteRGB: 0x242426))?
            .draw(in: inner, angle: 90)
    }
}

/// 同一块细微的哑光纹理平铺到面板和键面，避免每帧重新生成噪点。
@MainActor
enum GraphiteFinish {
    static func drawHousing(in bounds: NSRect) {
        NSGradient(colors: [0x4e5053, 0x3c3d40, 0x2a2b2e].map(NSColor.init(graphiteRGB:)))?
            .draw(in: bounds, angle: 63)
        drawGrain()
    }

    private static let grain: CGImage? = {
        var state: UInt32 = 50
        let pixels = (0..<(128 * 128)).map { _ -> UInt8 in
            state = state &* 1664525 &+ 1013904223
            return UInt8(state >> 24)
        }
        guard let provider = CGDataProvider(data: Data(pixels) as CFData) else { return nil }
        return CGImage(width: 128, height: 128, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: 128,
                       space: CGColorSpaceCreateDeviceGray(), bitmapInfo: [], provider: provider,
                       decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }()

    static func drawGrain() {
        guard let grain, let context = NSGraphicsContext.current?.cgContext else { return }
        context.saveGState()
        context.setAlpha(0.035)
        context.draw(grain, in: CGRect(x: 0, y: 0, width: 64, height: 64), byTiling: true)
        context.restoreGState()
    }

    static func drawInset(in bounds: NSRect) {
        let rim = NSBezierPath(roundedRect: bounds, xRadius: 8, yRadius: 8)
        NSGradient(colors: [0x0d0e11, 0x36383d, 0x6d7075].map(NSColor.init(graphiteRGB:)))?
            .draw(in: rim, angle: -90)
        NSColor(graphiteRGB: 0x15161a).setFill()
        NSBezierPath(roundedRect: bounds.insetBy(dx: 0.7, dy: 0.7), xRadius: 7.4, yRadius: 7.4).fill()
        let inset = NSBezierPath(roundedRect: bounds.insetBy(dx: 1.4, dy: 1.4), xRadius: 6.6, yRadius: 6.6)
        NSGradient(colors: [0x212327, 0x2a2d31, 0x303338].map(NSColor.init(graphiteRGB:)))?
            .draw(in: inset, angle: -90)
    }
}
