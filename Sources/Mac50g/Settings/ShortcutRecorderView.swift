import AppKit
import Mac50gHost

/// 只在专用 first responder 内录制；候选值与运行配置完全分离。
@MainActor
final class ShortcutRecorderView: NSView {
    var validate: (HostKeyStroke) -> String? = { _ in nil }
    var onSave: ((HostKeyStroke) -> Void)?
    var onCancel: (() -> Void)?
    var onBeginRecording: (() -> Void)?

    private(set) var candidate: HostKeyStroke?
    private(set) var isRecording = false
    private let captureView = ShortcutCaptureView()
    private let messageLabel = NSTextField(wrappingLabelWithString: "")
    private let recordButton = NSButton(title: "Record Again", target: nil, action: nil)
    private let saveButton = NSButton(title: "Save", target: nil, action: nil)
    private let cancelButton = NSButton(title: "Cancel", target: nil, action: nil)
    private var eventMonitor: Any?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        buildUI()
        NotificationCenter.default.addObserver(
            self, selector: #selector(lostWindowFocus),
            name: NSApplication.didResignActiveNotification, object: nil
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    deinit {
        NotificationCenter.default.removeObserver(self)
        // 生命周期正常结束会在 viewWillMove(toWindow:) 移除 monitor。
    }

    override func viewWillMove(toWindow newWindow: NSWindow?) {
        if let window {
            NotificationCenter.default.removeObserver(
                self, name: NSWindow.didResignKeyNotification, object: window
            )
            NotificationCenter.default.removeObserver(
                self, name: NSWindow.willCloseNotification, object: window
            )
        }
        if newWindow !== window { cancelRecording() }
        super.viewWillMove(toWindow: newWindow)
        if let newWindow {
            NotificationCenter.default.addObserver(
                self, selector: #selector(lostWindowFocus),
                name: NSWindow.didResignKeyNotification, object: newWindow
            )
            NotificationCenter.default.addObserver(
                self, selector: #selector(lostWindowFocus),
                name: NSWindow.willCloseNotification, object: newWindow
            )
        }
    }

    func beginRecording(initial: HostKeyStroke? = nil) {
        stopCapturing()
        candidate = initial
        onBeginRecording?()
        isRecording = true
        captureView.isCapturing = true
        captureView.title = initial.map(KeyboardEventAdapter.displayName(for:))
            ?? "Press a key or key combination"
        messageLabel.stringValue = "Escape, Tab, Return and Delete are recorded as keys. Use the buttons to save or cancel."
        messageLabel.textColor = .secondaryLabelColor
        saveButton.isEnabled = initial.map { validate($0) == nil } ?? false
        guard window?.makeFirstResponder(captureView) == true else {
            stopCapturing()
            candidate = nil
            messageLabel.stringValue = "Click Record Again to give the recorder keyboard focus."
            saveButton.isEnabled = false
            return
        }
        // AppKit 菜单处理早于普通 keyDown；监视器只消费本窗口专用录制 responder。
        eventMonitor = NSEvent.addLocalMonitorForEvents(
            matching: [.keyDown, .keyUp, .flagsChanged]
        ) { [weak self] event in
            let consumed = MainActor.assumeIsolated {
                guard let self, self.isRecording, event.window === self.window,
                      self.window?.firstResponder === self.captureView else { return false }
                if event.type == .keyDown { self.capture(event) }
                return true
            }
            return consumed ? nil : event
        }
    }

    /// 保存完成或外部配置切换后结束本次候选，不发出取消回调。
    func finishRecording() {
        stopCapturing()
        candidate = nil
        captureView.title = "No shortcut recorded"
        saveButton.isEnabled = false
    }

    func cancelRecording() {
        let hadCandidate = isRecording || candidate != nil
        finishRecording()
        if hadCandidate { onCancel?() }
    }

    func refreshCandidateLabel() {
        guard let candidate else { return }
        captureView.title = KeyboardEventAdapter.displayName(for: candidate)
    }

    private func buildUI() {
        captureView.onKeyDown = { [weak self] event in self?.capture(event) }
        captureView.onResign = { [weak self] in
            // 点击保存/取消按钮可能先改变 responder；等本轮 action 完成再判断。
            DispatchQueue.main.async { [weak self] in
                guard let self, self.isRecording else { return }
                if let responder = self.window?.firstResponder as? NSView,
                   responder.isDescendant(of: self) { return }
                self.cancelRecording()
            }
        }
        captureView.setAccessibilityLabel("Shortcut recorder")
        captureView.setAccessibilityElement(true)
        captureView.setAccessibilityRole(.textField)
        messageLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        for button in [recordButton, saveButton, cancelButton] {
            button.bezelStyle = .rounded
            button.target = self
            button.keyEquivalent = ""
            button.setAccessibilityLabel(button.title + " shortcut")
        }
        recordButton.action = #selector(recordAgain)
        saveButton.action = #selector(saveCandidate)
        cancelButton.action = #selector(cancelCandidate)
        saveButton.isEnabled = false
        let buttons = NSStackView(views: [recordButton, NSView(), cancelButton, saveButton])
        buttons.orientation = .horizontal
        buttons.spacing = 8
        let stack = NSStackView(views: [captureView, messageLabel, buttons])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor),
            stack.topAnchor.constraint(equalTo: topAnchor),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor),
            captureView.widthAnchor.constraint(equalTo: stack.widthAnchor),
            captureView.heightAnchor.constraint(equalToConstant: 48),
            messageLabel.widthAnchor.constraint(equalTo: stack.widthAnchor),
            buttons.widthAnchor.constraint(equalTo: stack.widthAnchor)
        ])
    }

    private func capture(_ event: NSEvent) {
        guard isRecording, !event.isARepeat else { return }
        let stroke = KeyboardEventAdapter.stroke(for: event)
        candidate = stroke
        captureView.title = KeyboardEventAdapter.displayName(for: stroke)
        let error = validate(stroke)
        saveButton.isEnabled = error == nil
        messageLabel.stringValue = error
            ?? "Candidate only — click Save to apply. Shortcuts use physical key positions."
        messageLabel.textColor = error == nil ? .secondaryLabelColor : .systemRed
        captureView.setAccessibilityValue(captureView.title)
        NSAccessibility.post(element: captureView, notification: .valueChanged)
    }

    private func stopCapturing() {
        isRecording = false
        captureView.isCapturing = false
        if let eventMonitor { NSEvent.removeMonitor(eventMonitor) }
        eventMonitor = nil
    }

    @objc private func lostWindowFocus() { cancelRecording() }
    @objc private func recordAgain() { beginRecording() }
    @objc private func cancelCandidate() {
        finishRecording()
        onCancel?()
    }
    @objc private func saveCandidate() {
        guard let candidate, validate(candidate) == nil else { return }
        // 冲突确认可以显示 sheet；其间不再消费该 sheet 的输入。
        stopCapturing()
        onSave?(candidate)
    }
}

@MainActor
private final class ShortcutCaptureView: NSView {
    var onKeyDown: ((NSEvent) -> Void)?
    var onResign: (() -> Void)?
    var isCapturing = false { didSet { needsDisplay = true } }
    var title = "No shortcut recorded" {
        didSet {
            needsDisplay = true
            setAccessibilityValue(title)
        }
    }
    override var acceptsFirstResponder: Bool { true }
    override var focusRingMaskBounds: NSRect { bounds }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.controlBackgroundColor.setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 7, yRadius: 7).fill()
        (isCapturing ? NSColor.controlAccentColor : NSColor.separatorColor).setStroke()
        let outline = NSBezierPath(roundedRect: bounds.insetBy(dx: 1, dy: 1), xRadius: 7, yRadius: 7)
        outline.lineWidth = isCapturing ? 2 : 1
        outline.stroke()
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        paragraph.lineBreakMode = .byTruncatingTail
        (title as NSString).draw(in: NSRect(x: 10, y: bounds.midY - 10, width: bounds.width - 20, height: 22), withAttributes: [
            .font: NSFont.systemFont(ofSize: 16, weight: .medium),
            .foregroundColor: NSColor.labelColor,
            .paragraphStyle: paragraph
        ])
    }

    override func drawFocusRingMask() { bounds.fill() }

    override func keyDown(with event: NSEvent) {
        if isCapturing { onKeyDown?(event) } else { super.keyDown(with: event) }
    }
    override func keyUp(with event: NSEvent) {
        if !isCapturing { super.keyUp(with: event) }
    }
    override func flagsChanged(with event: NSEvent) {
        if !isCapturing { super.flagsChanged(with: event) }
    }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard isCapturing, window?.firstResponder === self else {
            return super.performKeyEquivalent(with: event)
        }
        onKeyDown?(event)
        return true
    }
    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { onResign?() }
        return resigned
    }
}
