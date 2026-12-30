import AppKit
import Mac50gL10n

/// AppKit reapplies system scroller styles on expansion. Keep the paper bay overlay-only and let text follow the system.
private final class PrinterScrollView: NSScrollView {
    override var scrollerStyle: NSScroller.Style {
        get { super.scrollerStyle }
        set { super.scrollerStyle = documentView is PrinterPaperView ? .overlay : newValue }
    }
}

/// Paper extends upward from the cutter. Keep both toolbar heights fixed and resize only the paper bay.
@MainActor
final class PrinterPanelView: NSView {
    let mode = NSSegmentedControl(labels: ["", ""], trackingMode: .selectOne, target: nil, action: nil)
    let lineNumbers = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    let follow = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    let scroll: NSScrollView = PrinterScrollView()
    let deck = PrinterControlDeck()
    let cutter = PrinterCutter()
    private let icon = NSImageView()
    private var closeButton: NSButton?
    private let divider = NSBox()
    private var well = NSRect.zero
    private var shoulder = NSRect.zero
    private var aperture = NSRect.zero
    var onViewportChange: (() -> Void)?

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        mode.segmentStyle = .rounded
        mode.controlSize = .regular
        mode.font = .systemFont(ofSize: 13, weight: .medium)
        follow.font = .systemFont(ofSize: 13)
        lineNumbers.font = follow.font
        refreshLocalization()
        icon.image = NSImage(systemSymbolName: "printer", accessibilityDescription: "HP 82240B")?
            .withSymbolConfiguration(.init(pointSize: 21, weight: .regular))
        icon.contentTintColor = .labelColor
        icon.toolTip = "HP 82240B"
        divider.boxType = .separator
        divider.isHidden = true
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = false
        scroll.autohidesScrollers = true
        scroll.borderType = .noBorder
        scroll.wantsLayer = true
        scroll.backgroundColor = WorkspacePanel.contentColor
        scroll.drawsBackground = false
        // System scrollers can appear or disappear in text mode, changing the usable width.
        scroll.contentView.postsFrameChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(clipResized),
            name: NSView.frameDidChangeNotification, object: scroll.contentView)
        for child in [icon, mode, lineNumbers, follow, divider, scroll, cutter, deck] {
            addSubview(child)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    @objc private func clipResized() {
        if scroll.contentSize.width != scroll.documentView?.frame.width { needsLayout = true }
    }

    func refreshLocalization() {
        mode.setLabel(L10n.printer("mode.paper"), forSegment: 0)
        mode.setLabel(L10n.printer("mode.text"), forSegment: 1)
        mode.setAccessibilityLabel(L10n.printer("mode.label"))
        lineNumbers.title = L10n.printer("mode.numbers")
        lineNumbers.toolTip = L10n.printer("mode.numbers.help")
        lineNumbers.setAccessibilityLabel(lineNumbers.toolTip)
        follow.title = L10n.printer("mode.follow")
        follow.toolTip = L10n.printer("mode.follow.help")
        follow.setAccessibilityLabel(follow.toolTip)
        cutter.toolTip = L10n.printer("tear.help")
        cutter.setAccessibilityLabel(L10n.printer("tear.label"))
        deck.refreshLocalization()
        needsLayout = true
    }

    func showText(_ enabled: Bool) {
        lineNumbers.isHidden = !enabled
        cutter.isHidden = enabled
        scroll.drawsBackground = enabled
        scroll.layer?.cornerRadius = enabled ? WorkspacePanel.cornerRadius : 0
        scroll.layer?.masksToBounds = enabled
        // Center the paper bay on the housing. Overlay scroll indicators in the bay to preserve the full slot width.
        scroll.scrollerStyle = enabled ? NSScroller.preferredScrollerStyle : .overlay
        scroll.verticalScroller?.controlSize = enabled ? .regular : .small
        needsLayout = true
    }

    func installCloseButton(_ button: NSButton) {
        closeButton = button
        addSubview(button)
        divider.isHidden = false
        needsLayout = true
    }

    private func layoutToolbar(width: CGFloat) {
        closeButton?.frame = NSRect(x: width - 34, y: 10, width: 24, height: 24)
        divider.frame = NSRect(x: width - 44, y: 10, width: 1, height: 24)
        let right = width - (closeButton == nil ? 12 : 52)
        let textMode = !lineNumbers.isHidden
        let gap: CGFloat = textMode ? 6 : 12
        let followWidth = ceil(follow.intrinsicContentSize.width)
        let numbersWidth = textMode ? ceil(lineNumbers.intrinsicContentSize.width) : 0
        let available = right - followWidth - gap - (textMode ? numbersWidth + gap : 0)
        // Keep control titles legible in both languages at the narrowest dock width.
        icon.isHidden = available - 48 < max(114, mode.intrinsicContentSize.width)
        icon.frame = NSRect(x: 12, y: 9, width: 26, height: 26)
        let left: CGFloat = icon.isHidden ? 10 : 48
        mode.frame = NSRect(x: left, y: 9, width: min(148, max(0, available - left)), height: 26)
        var x = mode.frame.maxX + gap
        if textMode {
            lineNumbers.frame = NSRect(x: x, y: 11, width: numbersWidth, height: 22)
            x += numbersWidth + gap
        }
        follow.frame = NSRect(x: x, y: 11, width: followWidth, height: 22)
    }

    override func layout() {
        super.layout()
        let w = bounds.width, h = bounds.height
        guard w >= 300, h >= 250 else { return }
        layoutToolbar(width: w)
        let deckY = h - 48
        let slitY = cutter.isHidden ? deckY : deckY - 8
        let top = WorkspacePanel.toolbarHeight
        let viewport = NSRect(x: 0, y: top, width: w, height: slitY - top)
        well = viewport.insetBy(dx: WorkspacePanel.inset, dy: 0)
        // Paper edges and cutter span the same width. Keep text scrolling inside the bay.
        scroll.frame = cutter.isHidden ? well : viewport
        scroll.tile()
        onViewportChange?()

        well.size.height += 16
        let tape = PrinterPaperView.tapeRect(width: scroll.contentSize.width)
        let span = min(w - 18, tape.width + 14)
        shoulder = NSRect(x: 0, y: slitY - 18, width: w, height: 26)
        aperture = NSRect(x: tape.midX - span / 2, y: slitY - 12, width: span, height: 18)
        cutter.frame = NSRect(x: aperture.minX, y: slitY - PrinterCutter.outletOffset,
                              width: aperture.width, height: 24)
        deck.frame = NSRect(x: 0, y: deckY, width: w, height: 48)
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard !cutter.isHidden, !well.isEmpty else { return }
        let radius = WorkspacePanel.cornerRadius
        let tray = NSBezierPath(roundedRect: well, xRadius: radius, yRadius: radius)
        NSGradient(colors: [WorkspacePanel.contentColor, NSColor(graphiteRGB: 0x292b2f),
                            NSColor(graphiteRGB: 0x1b1c20)])?.draw(in: tray, angle: 90)
        NSGraphicsContext.saveGraphicsState()
        tray.addClip()
        NSGradient(starting: NSColor.black.withAlphaComponent(0.14), ending: .clear)?
            .draw(in: NSRect(x: well.minX, y: well.minY, width: well.width, height: 56), angle: 90)
        NSGraphicsContext.restoreGraphicsState()

        // Place the back of the roller behind the paper and the cutter above the scroll area.
        let body = NSBezierPath(roundedRect: shoulder, xRadius: 14, yRadius: 14)
        body.appendRect(NSRect(x: 0, y: shoulder.midY, width: bounds.width, height: shoulder.height / 2))
        NSGraphicsContext.saveGraphicsState()
        body.addClip()
        NSGradient(colors: [0x252527, 0x545456, 0x39393b, 0x414143].map(NSColor.init(graphiteRGB:)))?
            .draw(in: shoulder, angle: 90)
        GraphiteFinish.drawGrain()
        NSGraphicsContext.restoreGraphicsState()
        let lip = NSBezierPath(roundedRect: aperture.insetBy(dx: -2, dy: -2), xRadius: 10, yRadius: 10)
        NSGradient(starting: .black, ending: NSColor(white: 0.52, alpha: 1))?.draw(in: lip, angle: 90)
        NSColor(graphiteRGB: 0x101012).setFill()
        NSBezierPath(roundedRect: aperture, xRadius: 12, yRadius: 12).fill()
    }
}

/// Fine-toothed cutter at the lower edge of the paper. Clicking still requires confirmation before clearing.
@MainActor
final class PrinterCutter: NSButton {
    static let outletOffset: CGFloat = 16

    var travel: CGFloat = 0 {
        didSet { if oldValue != travel { needsDisplay = true } }
    }
    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 40 else { return }
        let outlet = Self.outletOffset
        let shade = NSColor.black.withAlphaComponent(isHighlighted ? 0.55 : 0.18)
        NSGradient(starting: .clear, ending: shade)?.draw(
            in: NSRect(x: 5, y: 0, width: bounds.width - 10, height: outlet), angle: 90)
        // Overlap the viewport edge so the paper disappears behind the front lip of the slot.
        let roller = NSBezierPath(roundedRect: NSRect(x: 4, y: outlet - 2, width: bounds.width - 8, height: 7),
                                  xRadius: 2, yRadius: 2)
        NSGradient(colors: [0x151516, 0x49494a, 0x101012].map(NSColor.init(graphiteRGB:)))?
            .draw(in: roller, angle: 90)
        NSColor.white.withAlphaComponent(0.15).setFill()
        let highlight = outlet + travel.truncatingRemainder(dividingBy: 5)
        NSRect(x: 6, y: highlight, width: bounds.width - 12, height: 1).fill()
        let teeth = NSBezierPath()
        let count = Int((bounds.width - 28) / 3)
        let start = (bounds.width - CGFloat(count * 3)) / 2
        teeth.move(to: NSPoint(x: start, y: outlet))
        for index in 0..<count {
            let x = start + CGFloat(index * 3)
            teeth.line(to: NSPoint(x: x + 1.5, y: outlet + 2))
            teeth.line(to: NSPoint(x: x + 3, y: outlet))
        }
        teeth.close()
        NSColor(graphiteRGB: 0xd2ccbf).setFill()
        teeth.fill()
    }
}
