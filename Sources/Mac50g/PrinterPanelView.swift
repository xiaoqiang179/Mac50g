import AppKit

/// 停靠或弹出时 AppKit 会重新应用系统滚动条样式。纸仓始终使用浮层，文本沿用系统设置。
private final class PrinterScrollView: NSScrollView {
    override var scrollerStyle: NSScroller.Style {
        get { super.scrollerStyle }
        set { super.scrollerStyle = documentView is PrinterPaperView ? .overlay : newValue }
    }
}

/// 纸带从切纸口向上延伸，卷轴、操作键与底栏固定在窗口中。
@MainActor
final class PrinterPanelView: NSView {
    let mode = NSSegmentedControl(labels: ["纸带", "文本"], trackingMode: .selectOne, target: nil, action: nil)
    let lineNumbers = NSButton(checkboxWithTitle: "行号", target: nil, action: nil)
    let follow = NSButton(checkboxWithTitle: "自动滚动", target: nil, action: nil)
    let scroll: NSScrollView = PrinterScrollView()
    let deck = PrinterControlDeck()
    let cutter = PrinterCutter()
    let printButton = actionButton("打印", "printer")
    let exportButton = actionButton("导出", "square.and.arrow.down")
    let shareButton = actionButton("共享", "square.and.arrow.up")
    private let rules = [NSBox(), NSBox(), NSBox(), NSBox()]
    private var well = NSRect.zero
    private var shoulder = NSRect.zero
    private var aperture = NSRect.zero
    var onViewportChange: (() -> Void)?

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        mode.segmentStyle = .rounded
        mode.controlSize = .large
        mode.font = .systemFont(ofSize: 14, weight: .medium)
        follow.font = .systemFont(ofSize: 13)
        lineNumbers.font = follow.font
        for rule in rules {
            rule.boxType = .separator
            addSubview(rule)
        }
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = false
        scroll.autohidesScrollers = true
        scroll.borderType = .noBorder
        scroll.drawsBackground = false
        // 文本模式下系统滚动条的出现或消失会改变净宽。
        scroll.contentView.postsFrameChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(clipResized),
            name: NSView.frameDidChangeNotification, object: scroll.contentView)
        for child in [mode, follow, lineNumbers, scroll, cutter, deck, printButton, exportButton, shareButton] {
            addSubview(child)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    @objc private func clipResized() {
        if scroll.contentSize.width != scroll.documentView?.frame.width { needsLayout = true }
    }

    func showText(_ enabled: Bool) {
        lineNumbers.isHidden = !enabled
        cutter.isHidden = enabled
        // 纸仓和机身共用中轴，滚动提示浮在纸仓内，不能占用出纸口的宽度。
        scroll.scrollerStyle = enabled ? NSScroller.preferredScrollerStyle : .overlay
        scroll.verticalScroller?.controlSize = enabled ? .regular : .small
        needsLayout = true
    }

    private static func actionButton(_ name: String, _ symbol: String) -> NSButton {
        let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 21, weight: .regular))
        let button = NSButton(title: name, target: nil, action: nil)
        button.image = image
        button.imagePosition = .imageAbove
        button.isBordered = false
        button.font = .systemFont(ofSize: 14)
        button.contentTintColor = .labelColor
        button.setAccessibilityLabel(name)
        return button
    }

    override func layout() {
        super.layout()
        let w = bounds.width, h = bounds.height
        guard w >= 300, h >= 250 else { return }
        let scale = min(1, max(0, (h - 420) / 540))
        let controls = (48 + 24 * scale).rounded()
        let footer = (62 + 34 * scale).rounded()
        let deckHeight = (100 + 66 * scale).rounded()
        let deckY = h - footer - deckHeight - (10 * scale).rounded()
        let textMode = cutter.isHidden
        let slitY = textMode ? deckY : deckY - (27 + 10 * scale).rounded()
        let middle = (controls / 2).rounded()
        let groupWidth = min(textMode ? 142 : 200, w - (textMode ? 204 : 160))
        mode.frame = NSRect(x: 17, y: middle - 15, width: groupWidth, height: 30)
        follow.frame = NSRect(x: w - 109, y: middle - 11, width: 100, height: 22)
        lineNumbers.frame = NSRect(x: w - 172, y: middle - 11, width: 60, height: 22)
        rules[0].frame = NSRect(x: 0, y: 0, width: w, height: 1)
        let viewport = NSRect(x: 0, y: controls, width: w, height: max(1, slitY - controls))
        scroll.frame = viewport
        scroll.tile()
        onViewportChange?()

        well = viewport.insetBy(dx: 8, dy: 0)
        well.size.height += 16
        let tape = PrinterPaperView.tapeRect(width: scroll.contentSize.width)
        let span = min(w - 18, tape.width + 14)
        shoulder = NSRect(x: 0, y: slitY - 34, width: w, height: deckY - slitY + 34)
        aperture = NSRect(x: max(5, tape.midX - span / 2), y: slitY - 18, width: span, height: 33)
        cutter.frame = NSRect(x: aperture.minX, y: slitY - 22, width: aperture.width, height: 36)
        deck.frame = NSRect(x: 0, y: deckY, width: w, height: deckHeight)
        let y = h - footer
        rules[1].frame = NSRect(x: 14, y: y, width: w - 28, height: 1)
        let column = (w - 24) / 3
        let actionHeight = min(64, footer - 6)
        for (index, button) in [printButton, exportButton, shareButton].enumerated() {
            let x = (12 + column * CGFloat(index)).rounded()
            button.frame = NSRect(x: x, y: y + (footer - actionHeight) / 2,
                                  width: column.rounded(), height: actionHeight)
            if index > 0 {
                rules[index + 1].frame = NSRect(x: x, y: y + footer * 0.27, width: 1, height: footer * 0.46)
            }
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.windowBackgroundColor.setFill()
        bounds.fill()
        guard !cutter.isHidden, !well.isEmpty else { return }
        let dark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let tray = NSBezierPath(roundedRect: well, xRadius: 17, yRadius: 17)
        let tones = dark ? [0x171719, 0x252528, 0x202023] : [0xd1d0d2, 0xeae9eb, 0xd9d8db]
        NSGradient(colors: tones.map(NSColor.init(graphiteRGB:)))?.draw(in: tray, angle: 90)
        NSGraphicsContext.saveGraphicsState()
        tray.addClip()
        NSGradient(starting: NSColor.black.withAlphaComponent(0.14), ending: .clear)?
            .draw(in: NSRect(x: well.minX, y: well.minY, width: well.width, height: 56), angle: 90)
        NSGraphicsContext.restoreGraphicsState()

        // 滚轴后沿位于纸带后方；透明盖板和切刀在滚动区的上层。
        let body = NSBezierPath(roundedRect: shoulder, xRadius: 28, yRadius: 28)
        body.appendRect(NSRect(x: 0, y: shoulder.midY, width: bounds.width, height: shoulder.height / 2))
        NSGraphicsContext.saveGraphicsState()
        body.addClip()
        NSGradient(colors: [0x252527, 0x545456, 0x39393b, 0x414143].map(NSColor.init(graphiteRGB:)))?
            .draw(in: shoulder, angle: 90)
        GraphiteFinish.drawGrain()
        NSGraphicsContext.restoreGraphicsState()
        let lip = NSBezierPath(roundedRect: aperture.insetBy(dx: -2, dy: -2), xRadius: 14, yRadius: 14)
        NSGradient(starting: .black, ending: NSColor(white: 0.52, alpha: 1))?.draw(in: lip, angle: 90)
        NSColor(graphiteRGB: 0x101012).setFill()
        NSBezierPath(roundedRect: aperture, xRadius: 12, yRadius: 12).fill()
    }
}

/// 仿 82240B 的烟茶色透光导纸罩。点击切刀仍须确认清除。
@MainActor
final class PrinterCutter: NSButton {
    var travel: CGFloat = 0 {
        didSet { if oldValue != travel { needsDisplay = true } }
    }
    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 40 else { return }
        let guide = NSBezierPath(roundedRect: NSRect(x: 5, y: 1, width: bounds.width - 10, height: 23),
                                 xRadius: 4, yRadius: 4)
        let colors = [0x34291e, 0x866e51, 0x553e29, 0x251e18].map {
            NSColor(graphiteRGB: $0).withAlphaComponent(isHighlighted ? 0.59 : 0.34)
        }
        NSGradient(colors: colors)?.draw(in: guide, angle: 90)
        NSColor(white: 0, alpha: 0.38).setStroke()
        guide.stroke()
        NSColor(white: 1, alpha: 0.35).setFill()
        NSRect(x: 8, y: 2, width: bounds.width - 16, height: 1).fill()
        let roller = NSBezierPath(roundedRect: NSRect(x: 4, y: 22, width: bounds.width - 8, height: 11),
                                  xRadius: 5, yRadius: 5)
        NSGradient(colors: [0x151516, 0x727173, 0x353537, 0x0f0f10].map(NSColor.init(graphiteRGB:)))?
            .draw(in: roller, angle: 90)
        NSGraphicsContext.saveGraphicsState()
        roller.addClip()
        NSColor.white.withAlphaComponent(0.15).setFill()
        let highlight = 22 + travel.truncatingRemainder(dividingBy: 8)
        for y in [highlight, highlight + 8] {
            NSRect(x: 5, y: y, width: bounds.width - 10, height: 1).fill()
        }
        NSGraphicsContext.restoreGraphicsState()
        let teeth = NSBezierPath()
        let count = Int((bounds.width - 28) / 3)
        let start = (bounds.width - CGFloat(count * 3)) / 2
        teeth.move(to: NSPoint(x: start, y: 22))
        for index in 0..<count {
            let x = start + CGFloat(index * 3)
            teeth.line(to: NSPoint(x: x + 1.5, y: 25))
            teeth.line(to: NSPoint(x: x + 3, y: 22))
        }
        teeth.close()
        NSColor(graphiteRGB: 0xd2ccbf).setFill()
        teeth.fill()
    }
}
