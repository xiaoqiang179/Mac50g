import AppKit
import Mac50gL10n

/// 默认面板的六枚透光嵌片，顺序与 Emu48 ANNCTRL 的 LA1 到 LA6 对应。
@MainActor
final class CalculatorAnnunciatorView: NSView {
    @MainActor
    private struct Lamp {
        let labelKey: String
        let view = NSImageView()
        let dim: NSImage?
        let lit: NSImage?

        init(_ labelKey: String, _ svg: [UInt8], _ top: Int, _ bottom: Int) {
            let mask = NSImage(data: Data(svg))
            dim = mask.map { Self.image($0, top: 0xa4a9b1, bottom: 0x848991, lit: false) }
            lit = mask.map { Self.image($0, top: top, bottom: bottom, lit: true) }
            view.imageScaling = .scaleProportionallyUpOrDown
            self.labelKey = labelKey
            view.setAccessibilityElement(true)
        }

        // 保留 SVG 轮廓与镂空。按显示器分辨率绘制，状态变化只切换已创建的图像。
        private static func image(_ mask: NSImage, top: Int, bottom: Int, lit: Bool) -> NSImage {
            let lower = NSColor(graphiteRGB: bottom)
            let gradient = NSGradient(starting: NSColor(graphiteRGB: top), ending: lower)
            return NSImage(size: NSSize(width: 28, height: 22), flipped: false) { rect in
                guard let context = NSGraphicsContext.current?.cgContext else { return false }
                let face = rect.insetBy(dx: 5.5, dy: 2.5)
                context.saveGState()
                if lit {
                    context.setShadow(offset: .zero, blur: 4, color: lower.withAlphaComponent(0.75).cgColor)
                } else {
                    context.setShadow(offset: CGSize(width: 0, height: -0.5), blur: 0.5,
                                      color: NSColor.black.withAlphaComponent(0.55).cgColor)
                }
                context.beginTransparencyLayer(auxiliaryInfo: nil)
                mask.draw(in: face)
                context.setBlendMode(.sourceIn)
                gradient?.draw(in: face, angle: -90)
                context.endTransparencyLayer()
                context.restoreGState()
                return true
            }
        }
    }

    private let lamps = [
        Lamp("lamp.leftShift", PackageResources.shift_left_svg, 0xbde4ff, 0x68b5ff),
        Lamp("lamp.rightShift", PackageResources.shift_right_svg, 0xffd9bf, 0xff9277),
        Lamp("lamp.alpha", PackageResources.alpha_svg, 0xc6ffda, 0x71dfa1),
        Lamp("lamp.alert", PackageResources.alert_svg, 0xffe9ac, 0xffbb58),
        Lamp("lamp.busy", PackageResources.busy_svg, 0xfffaf0, 0xdbdad3),
        Lamp("lamp.transmit", PackageResources.transmit_svg, 0xc5f9ff, 0x64dedb)
    ]
    private var displayedMask: UInt8?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        for lamp in lamps { addSubview(lamp.view) }
        NotificationCenter.default.addObserver(
            self, selector: #selector(localize), name: L10n.didChange, object: nil
        )
        localize()
    }

    @objc private func localize() {
        for lamp in lamps {
            let label = L10n.calculator(lamp.labelKey)
            lamp.view.toolTip = label
            lamp.view.setAccessibilityLabel(label)
        }
        let mask = displayedMask ?? 0
        displayedMask = nil
        update(mask)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func update(_ mask: UInt8) {
        guard displayedMask != mask else { return }
        for (index, lamp) in lamps.enumerated() {
            let bit: UInt8 = 1 << index
            if let displayedMask, displayedMask & bit == mask & bit { continue }
            let on = mask & bit != 0
            lamp.view.image = on ? lamp.lit : lamp.dim
            lamp.view.setAccessibilityValue(on ? L10n.calculator("lamp.on") : L10n.calculator("lamp.off"))
        }
        displayedMask = mask
    }

    override func layout() {
        super.layout()
        let step = (bounds.width - 10) / CGFloat(lamps.count)
        for (index, lamp) in lamps.enumerated() {
            lamp.view.frame = NSRect(x: 5 + CGFloat(index) * step, y: 1, width: step, height: bounds.height - 2)
        }
    }

    override func draw(_ dirtyRect: NSRect) {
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
