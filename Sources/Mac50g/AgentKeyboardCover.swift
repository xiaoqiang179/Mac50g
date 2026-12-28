import AppKit
import Mac50gL10n

/// A visual cover for native and KML layouts. Input ownership is enforced independently at the control gate.
@MainActor
final class AgentKeyboardCover: NSView {
    private let panel = NSView()
    private let bar = NSView()
    private let status = NSTextField(labelWithString: "")
    let takeOver = NSButton(title: "", target: nil, action: nil)
    var onTakeover: (() -> Void)?
    private(set) var phase = ForegroundControlPhase.idle
    override var isFlipped: Bool { true }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        isHidden = true
        wantsLayer = true
        layer?.masksToBounds = true
        panel.wantsLayer = true
        panel.layer?.cornerRadius = 10
        panel.layer?.backgroundColor = NSColor(calibratedWhite: 0.94, alpha: 0.12).cgColor
        panel.layer?.borderWidth = 1
        panel.layer?.borderColor = NSColor.white.withAlphaComponent(0.26).cgColor
        bar.wantsLayer = true
        bar.layer?.cornerRadius = 8
        bar.layer?.backgroundColor = NSColor(calibratedWhite: 0.12, alpha: 0.98).cgColor
        status.font = .systemFont(ofSize: 12, weight: .medium)
        status.textColor = .white
        status.lineBreakMode = .byTruncatingTail
        takeOver.target = self
        takeOver.action = #selector(requestTakeover)
        takeOver.isBordered = false
        takeOver.wantsLayer = true
        takeOver.layer?.backgroundColor = NSColor(calibratedWhite: 0.94, alpha: 1).cgColor
        takeOver.layer?.cornerRadius = 6
        takeOver.setAccessibilityIdentifier("agent.takeOver")
        addSubview(panel)
        panel.addSubview(bar)
        bar.addSubview(status)
        bar.addSubview(takeOver)
        NotificationCenter.default.addObserver(self, selector: #selector(refreshLabels), name: L10n.didChange, object: nil)
        refreshLabels()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func layout() {
        super.layout()
        if phase != .idle || isHidden { panel.frame = bounds }
        // NSView is unflipped inside this flipped container, so y=0 is its lower edge.
        bar.frame = NSRect(x: 0, y: 0, width: bounds.width, height: 34)
        let width = min(max(0, bounds.width * 0.48), takeOver.fittingSize.width + 20)
        takeOver.frame = NSRect(x: bounds.width - width - 5, y: 4, width: width, height: 26)
        status.frame = NSRect(x: 12, y: 8, width: max(0, bounds.width - (takeOver.isHidden ? 0 : width) - 24), height: 18)
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        // The first manual key must work even while the cover is sliding away.
        phase == .idle ? nil : super.hitTest(point)
    }

    func show(_ next: ForegroundControlPhase) {
        guard next != phase else { return }
        phase = next
        refreshLabels()
        panel.layer?.removeAllAnimations()
        if next != .idle {
            isHidden = false
            panel.frame = bounds
        } else if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion || window == nil {
            isHidden = true
        } else {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.34
                context.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                panel.animator().setFrameOrigin(NSPoint(x: 0, y: bounds.height))
            } completionHandler: { [weak self] in
                DispatchQueue.main.async {
                    if self?.phase == .idle { self?.isHidden = true }
                }
            }
        }
    }

    @objc private func requestTakeover() {
        guard phase == .operating else { return }
        onTakeover?()
    }

    @objc private func refreshLabels() {
        let message = switch phase {
        case .operating: "control.operating"
        case .releasing: "control.releasing"
        case .idle: "control.manual"
        }
        status.stringValue = L10n.calculator(message)
        let title = L10n.calculator("control.takeOver")
        takeOver.attributedTitle = NSAttributedString(string: title + "   Esc", attributes: [
            .font: NSFont.systemFont(ofSize: 12, weight: .semibold), .foregroundColor: NSColor.black,
        ])
        takeOver.setAccessibilityLabel(title)
        takeOver.toolTip = L10n.calculator("control.shortcut")
        takeOver.isHidden = phase != .operating
        needsLayout = true
    }
}
