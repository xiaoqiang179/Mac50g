import AppKit
import Mac50gL10n
import Mac50gHost

/// Record only in the dedicated first responder and keep candidates isolated from active bindings.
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
    private let recordButton = NSButton(title: "", target: nil, action: nil)
    private let saveButton = NSButton(title: "", target: nil, action: nil)
    private let cancelButton = NSButton(title: "", target: nil, action: nil)
    private var eventMonitor: Any?
    private var focusFailed = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        buildUI()
        refreshLanguage()
        NotificationCenter.default.addObserver(
            self, selector: #selector(lostWindowFocus),
            name: NSApplication.didResignActiveNotification, object: nil
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    deinit {
        NotificationCenter.default.removeObserver(self)
        // Normal teardown removes the monitor in viewWillMove(toWindow:).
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
        focusFailed = false
        refreshCandidateLabel()
        guard window?.makeFirstResponder(captureView) == true else {
            stopCapturing()
            candidate = nil
            focusFailed = true
            refreshCandidateLabel()
            return
        }
        // AppKit handles menus before keyDown. Consume events only for this window’s dedicated recording responder.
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

    /// End the candidate after saving or switching configurations without sending a cancellation callback.
    func finishRecording() {
        stopCapturing()
        candidate = nil
        focusFailed = false
        refreshCandidateLabel()
    }

    func cancelRecording() {
        let hadCandidate = isRecording || candidate != nil
        finishRecording()
        if hadCandidate { onCancel?() }
    }

    func refreshLanguage() {
        captureView.setAccessibilityLabel(L10n.settings("record.label"))
        recordButton.title = L10n.settings("record.again")
        saveButton.title = L10n.settings("button.save")
        cancelButton.title = L10n.settings("button.cancel")
        recordButton.setAccessibilityLabel(L10n.settings("record.againLabel"))
        saveButton.setAccessibilityLabel(L10n.settings("record.saveLabel"))
        cancelButton.setAccessibilityLabel(L10n.settings("record.cancelLabel"))
        refreshCandidateLabel()
    }

    func refreshCandidateLabel() {
        saveButton.isEnabled = false
        messageLabel.textColor = .secondaryLabelColor
        if let candidate {
            captureView.title = KeyboardEventAdapter.displayName(for: candidate)
            let error = validate(candidate)
            saveButton.isEnabled = error == nil
            messageLabel.stringValue = error ?? L10n.settings("record.candidate")
            messageLabel.textColor = error == nil ? .secondaryLabelColor : .systemRed
        } else if isRecording {
            captureView.title = L10n.settings("record.prompt")
            messageLabel.stringValue = L10n.settings("record.hint")
        } else {
            captureView.title = L10n.settings("record.empty")
            messageLabel.stringValue = focusFailed ? L10n.settings("record.focus") : ""
        }
    }

    private func buildUI() {
        captureView.onKeyDown = { [weak self] event in self?.capture(event) }
        captureView.onResign = { [weak self] in
            // Clicking Save or Cancel may change the responder first. Wait for this action to finish before checking.
            DispatchQueue.main.async { [weak self] in
                guard let self, self.isRecording else { return }
                if let responder = self.window?.firstResponder as? NSView,
                   responder.isDescendant(of: self) { return }
                self.cancelRecording()
            }
        }
        captureView.setAccessibilityElement(true)
        captureView.setAccessibilityRole(.textField)
        messageLabel.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        for button in [recordButton, saveButton, cancelButton] {
            button.bezelStyle = .rounded
            button.target = self
            button.keyEquivalent = ""
        }
        recordButton.identifier = NSUserInterfaceItemIdentifier("shortcut.again")
        saveButton.identifier = NSUserInterfaceItemIdentifier("shortcut.save")
        cancelButton.identifier = NSUserInterfaceItemIdentifier("shortcut.cancel")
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
        candidate = KeyboardEventAdapter.stroke(for: event)
        refreshCandidateLabel()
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
        // Conflict confirmation may present a sheet. Leave its input to the sheet.
        stopCapturing()
        onSave?(candidate)
    }
}

@MainActor
private final class ShortcutCaptureView: NSView {
    var onKeyDown: ((NSEvent) -> Void)?
    var onResign: (() -> Void)?
    var isCapturing = false { didSet { needsDisplay = true } }
    var title = "" {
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
