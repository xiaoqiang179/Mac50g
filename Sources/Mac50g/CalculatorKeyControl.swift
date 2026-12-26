import Mac50gHost
import AppKit
import Mac50gL10n

@MainActor
final class CalculatorKeyControl: NSControl {
    let calculatorKey: HP50gKey
    var onPressedChange: ((HP50gKey, Bool) -> Void)?
    var isInputAllowed: (() -> Bool)?
    var externalPressed = false {
        didSet { if oldValue != externalPressed { refreshPressedAppearance() } }
    }

    var aiHighlighted = false {
        didSet { if oldValue != aiHighlighted { needsDisplay = true } }
    }
    let cap: CalculatorKeycap
    private var hovered = false {
        didSet { if oldValue != hovered { needsDisplay = true } }
    }
    private var wasPressed = false
    private var travel: CGFloat = 0
    private var rebound: Task<Void, Never>?
    private var keyPressed = false
    private var mouseTracking = false
    private var inputGeneration: UInt64 = 0
    private var appearsPressed: Bool { keyPressed || externalPressed }

    init(
        key: HP50gKey,
        title: String,
        leftShift: String? = nil,
        rightShift: String? = nil,
        alpha: String? = nil
    ) {
        calculatorKey = key
        cap = CalculatorKeycap(key: key, title: title, left: leftShift, right: rightShift, alpha: alpha)
        super.init(frame: .zero)
        wantsLayer = true
        var options: NSTrackingArea.Options = [.activeInKeyWindow, .inVisibleRect, .mouseEnteredAndExited]
        if cap.direction != nil { options.insert(.mouseMoved) }
        addTrackingArea(NSTrackingArea(rect: .zero, options: options, owner: self, userInfo: nil))
        setAccessibilityElement(true)
        setAccessibilityRole(.button)
        localize()
    }

    func localize() {
        let label = calculatorKey.localizedName
        setAccessibilityLabel(label)
        if cap.direction == nil { toolTip = label }
        updateAccessibilityValue()
    }

    private func updateAccessibilityValue() {
        setAccessibilityValue(appearsPressed ? L10n.calculator("key.pressed") : L10n.calculator("key.released"))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var acceptsFirstResponder: Bool { false }

    override func mouseDown(with event: NSEvent) {
        focusKeyboardRoot()
        guard isInputAllowed?() != false else { return }
        inputGeneration &+= 1
        mouseTracking = true
        setPressed(contains(event))
    }

    override func mouseDragged(with event: NSEvent) {
        guard mouseTracking, isInputAllowed?() != false else { return }
        setPressed(contains(event))
    }

    override func mouseUp(with event: NSEvent) {
        guard mouseTracking else { return }
        mouseTracking = false
        setPressed(false)
    }

    override func accessibilityPerformPress() -> Bool {
        focusKeyboardRoot()
        guard isInputAllowed?() != false else { return false }
        inputGeneration &+= 1
        let generation = inputGeneration
        setPressed(true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
            guard self?.inputGeneration == generation else { return }
            self?.setPressed(false)
        }
        return true
    }

    private func contains(_ event: NSEvent) -> Bool {
        cap.contains(convert(event.locationInWindow, from: nil), in: bounds)
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard cap.contains(convert(point, from: superview), in: bounds) else { return nil }
        return super.hitTest(point)
    }

    override func accessibilityFrame() -> NSRect {
        guard let window, let direction = cap.direction else { return super.accessibilityFrame() }
        let center = direction.iconCenter(in: bounds)
        let radius = bounds.width * 0.14
        let rect = NSRect(x: center.x - radius, y: center.y - radius, width: 2 * radius, height: 2 * radius)
        return window.convertToScreen(convert(rect, to: nil))
    }

    override func mouseEntered(with event: NSEvent) { hovered = contains(event) }
    override func mouseMoved(with event: NSEvent) { hovered = contains(event) }
    override func mouseExited(with event: NSEvent) { hovered = false }

    override func draw(_ dirtyRect: NSRect) {
        cap.draw(in: bounds, travel: travel, pressed: appearsPressed, hover: hovered, outlined: aiHighlighted)
    }

    private func setPressed(_ pressed: Bool) {
        guard keyPressed != pressed else { return }
        keyPressed = pressed
        refreshPressedAppearance()
        onPressedChange?(calculatorKey, pressed)
    }

    func cancelInput() {
        inputGeneration &+= 1
        mouseTracking = false
        setPressed(false)
    }

    private func refreshPressedAppearance() {
        guard appearsPressed != wasPressed else { return }
        wasPressed = appearsPressed
        rebound?.cancel()
        travel = appearsPressed ? CalculatorKeycap.travel : 0
        // Animate only the returning key face. Keep the base, secondary labels above digits, and actual input timing fixed.
        if !appearsPressed, window != nil, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            let start = CACurrentMediaTime()
            rebound = Task { [weak self] in
                while let self, !Task.isCancelled {
                    let remaining = max(0, 1 - (CACurrentMediaTime() - start) / 0.09)
                    travel = CalculatorKeycap.travel * remaining * remaining
                    needsDisplay = true
                    if remaining == 0 { break }
                    try? await Task.sleep(for: .milliseconds(12))
                }
            }
        }
        updateAccessibilityValue()
        needsDisplay = true
    }

    private func focusKeyboardRoot() {
        var ancestor = superview
        while let current = ancestor {
            if let keyboardRoot = current as? CalculatorKeyboardView {
                keyboardRoot.window?.makeFirstResponder(keyboardRoot)
                return
            }
            ancestor = current.superview
        }
    }
}

extension HP50gKey {
    var localizedName: String { L10n.calculator("key.\(rawValue)") }
}
