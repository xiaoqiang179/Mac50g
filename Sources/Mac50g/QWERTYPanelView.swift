import AppKit
import Mac50gL10n

@MainActor
final class QWERTYPanelView: NSView {
    var onInput: ((String) -> Void)?
    var onHeaderChange: ((NSView?) -> Void)?
    var isInputEnabled = true {
        didSet {
            guard oldValue != isInputEnabled else { return }
            if !isInputEnabled { resetModifiers() }
            for button in rows.joined() {
                button.isEnabled = isInputEnabled
                button.alphaValue = isInputEnabled ? 1 : 0.5
            }
        }
    }

    private let reference = RPLReferenceView(frame: .zero)
    private let rows: [[QWERTYButton]]
    private var lowercase = false

    override init(frame frameRect: NSRect) {
        rows = QWERTYLayout.rows.map { row in row.map { QWERTYButton(input: $0) } }
        super.init(frame: frameRect)
        addSubview(reference)
        for button in rows.joined() {
            button.target = self
            button.action = #selector(press(_:))
            addSubview(button)
        }
        localize()
        NotificationCenter.default.addObserver(self, selector: #selector(localize), name: L10n.didChange, object: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window == nil { resetModifiers() }
        onHeaderChange?(window == nil ? nil : superview)
    }

    func button(for input: String) -> QWERTYButton? {
        rows.joined().first { $0.input == input }
    }

    func matchLegends(to keyboard: HP50gKeyboardPanel) {
        let keys = keyboard.subviews.compactMap { $0 as? CalculatorKeyControl }
        for button in rows.joined() {
            if let key = keys.first(where: { $0.cap.title == button.cap.title }) {
                button.matchLegend(to: key)
            }
        }
    }

    @objc func localize() {
        reference.localize()
        for button in rows.joined() { button.updateLabel(lowercase: lowercase) }
    }

    func resetModifiers() {
        if lowercase { setLowercase(false) }
    }

    private func setLowercase(_ active: Bool) {
        lowercase = active
        for button in rows.joined() where button.isLetter || button.isShift {
            button.updateLabel(lowercase: active)
        }
    }

    @objc private func press(_ button: QWERTYButton) {
        guard isInputEnabled else { return }
        // Shift changes only the next letter here. It must not latch either HP shift key.
        if button.isShift {
            setLowercase(!lowercase)
            return
        }
        // AppKit can advance the cell state even for a momentary button. Only Shift latches.
        button.state = .off
        let useLowercase = button.isLetter && lowercase
        if useLowercase { setLowercase(false) }
        onInput?(useLowercase ? button.input.lowercased() : button.input)
    }

    override func layout() {
        super.layout()
        guard !bounds.isEmpty else { return }
        let inset = (bounds.width * 0.025).rounded()
        let width = bounds.width - 2 * inset
        let height = bounds.height
        reference.frame = NSRect(x: inset, y: 0, width: width, height: (height * 0.45).rounded())

        // Use the same pitch across all three letter rows, with half-key indents on the home row.
        let gap = (width * 0.007).rounded()
        let keyHeight = min(max(31, height * 0.063), width * 0.16).rounded()
        // Leave the letter rows together, with separation only between the three key groups.
        let start = reference.frame.maxY + max(8, height * 0.024)
        let end = height - max(12, height * 0.06)
        let groupGap = max(0, (end - start - 6 * keyHeight) / 7)
        let pitch = keyHeight + groupGap
        for (index, row) in rows.enumerated() {
            let group: CGFloat = index < 2 ? 0 : (index < 5 ? 1 : 2)
            let top = (start + CGFloat(index) * pitch + group * groupGap).rounded()
            let widths: [CGFloat] = switch index {
            case 4: [1.5] + Array(repeating: 1, count: 7) + [1.5]
            case 5: [1.6, 1.6, 4.1, 2.7]
            default: Array(repeating: 1, count: row.count)
            }
            let units = widths.reduce(0, +)
            let step = (width + gap) / (index == 3 ? 10 : units)
            var x = inset + (width + gap - step * units) / 2
            for (button, weight) in zip(row, widths) {
                let right = x + weight * step
                button.frame = NSRect(x: x.rounded(), y: top, width: right.rounded() - x.rounded() - gap,
                                      height: keyHeight)
                x = right
            }
        }
    }
}

@MainActor
final class QWERTYButton: NSButton {
    let input: String
    let isLetter: Bool
    var isShift: Bool { input == "⇧" }
    private(set) var cap: CalculatorKeycap
    private var hovered = false { didSet { needsDisplay = true } }

    init(input: String) {
        self.input = input
        isLetter = input.count == 1 && input.first?.isLetter == true
        cap = CalculatorKeycap(qwerty: input)
        super.init(frame: .zero)
        identifier = NSUserInterfaceItemIdentifier(input)
        isBordered = false
        setButtonType(isShift ? .toggle : .momentaryPushIn)
        refusesFirstResponder = true
        wantsLayer = true
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.activeInKeyWindow, .inVisibleRect, .mouseEnteredAndExited],
                                       owner: self, userInfo: nil))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { false }
    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }

    func matchLegend(to key: CalculatorKeyControl) {
        // The split divider can resize just the native keyboard. Track the shared SVG's actual scale.
        NotificationCenter.default.addObserver(self, selector: #selector(nativeFrameChanged(_:)),
                                               name: NSView.frameDidChangeNotification, object: key)
        matchScale(of: key)
    }

    @objc private func nativeFrameChanged(_ notification: Notification) {
        if let key = notification.object as? CalculatorKeyControl { matchScale(of: key) }
    }

    private func matchScale(of key: CalculatorKeyControl) {
        guard !key.bounds.isEmpty, let legend = key.cap.legends(in: key.bounds, travel: 0).last else { return }
        cap.primaryScaleLimit = legend.scale
        needsDisplay = true
    }

    func updateLabel(lowercase: Bool) {
        let labelInput = isLetter && lowercase ? input.lowercased() : input
        if isLetter { cap = CalculatorKeycap(qwerty: labelInput) }
        title = switch input {
        case "LEFT": "←"
        case "RIGHT": "→"
        default: labelInput
        }
        let label = switch input {
        case "⇧": L10n.calculator(lowercase ? "qwerty.uppercase" : "qwerty.lowercase")
        case "LEFT": L10n.calculator("key.left")
        case "RIGHT": L10n.calculator("key.right")
        case "SPC": L10n.calculator("key.space")
        case "ENTER": L10n.calculator("key.enter")
        case "⌫": L10n.calculator("key.backspace")
        default: title
        }
        if isShift { state = lowercase ? .on : .off }
        setAccessibilityLabel(label)
        toolTip = label
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard bounds.width > 8, bounds.height > 8 else { return }
        let latched = isShift && state == .on
        let pressed = isHighlighted || latched
        cap.draw(in: bounds, travel: pressed ? CalculatorKeycap.travel : 0,
                 pressed: pressed, hover: hovered, outlined: latched)
    }
}
