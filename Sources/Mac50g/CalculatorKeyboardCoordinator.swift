import AppKit
import Mac50gL10n
import Mac50gHost

/// Keep host shortcuts and contact ownership identical for either native calculator.
@MainActor
protocol CalculatorKeyboardSession: AnyObject {
    var hasLoadedROM: Bool { get }
    func setKey(_ key: HP50gKey, pressed: Bool, source: String?)
    func setMatrixKey(output: Int, input: Int, pressed: Bool, source: String?)
    func enqueueUserStroke(_ stroke: HP50gStroke)
    func cancelUserKeyboardInput()
    func cancelKeyboardInput()
}

extension EmulatorSession: CalculatorKeyboardSession {}

/// Resolve custom physical shortcuts only here. Legacy views handle Follow Current Interface mode alone.
@MainActor
final class CalculatorKeyboardCoordinator: NSObject {
    private let session: any CalculatorKeyboardSession
    var inputReady: (any CalculatorKeyboardSession, NSWindow) -> Bool
    private weak var rootView: CalculatorKeyboardView?
    private weak var keyboardPanel: HP50gKeyboardPanel?
    private weak var skinView: Emu48KMLSkinView?
    private let identifier = UUID().uuidString
    private var configuration = KeyboardShortcutConfiguration.defaults()
    private var resolver: ShortcutResolver?
    private var router = ShortcutInputRouter()
    private var consumedKeyCodes: Set<UInt16> = []
    private nonisolated(unsafe) var eventMonitor: Any?
    private var cancelling = false
    /// Logical keys held by external AI/MCP clients for on-screen highlighting.
    private var aiPressedKeys: Set<HP50gKey> = []
    /// Ignore on-screen, KML, and physical key input during an AI task.
    private var userInputLocked = false
    var onTakeover: ((NSWindow?) -> Bool)?
    var permitsManualInput: (() -> Bool)?

    init(session: any CalculatorKeyboardSession, rootView: CalculatorKeyboardView, panel: HP50gKeyboardPanel,
         inputReady: @escaping (any CalculatorKeyboardSession, NSWindow) -> Bool = { session, window in
             NSApp?.isActive == true && session.hasLoadedROM && window.isKeyWindow
         }) {
        self.session = session
        self.inputReady = inputReady
        self.rootView = rootView
        keyboardPanel = panel
        super.init()

        rootView.isInputAllowed = { [weak self] in self?.isInputScopeActive == true }
        rootView.onInputCancellation = { [weak self] in self?.cancelInput() }
        rootView.onKeyChange = { [weak self] key, pressed in
            guard let self else { return }
            refreshHighlights()
            session.setKey(key, pressed: pressed, source: "native/\(identifier)/\(key.rawValue)")
        }
        panel.isInputAllowed = { [weak self] in self?.isInputScopeActive == true }
        panel.onKeyChange = { [weak rootView] key, pressed in
            rootView?.setScreenKey(key, pressed: pressed)
        }
        eventMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .keyUp, .flagsChanged]) {
            [weak self] event in
            let consumed = MainActor.assumeIsolated {
                guard let self else { return false }
                // A detached document must not swallow a key-up meant for its replacement.
                guard self.rootView?.window != nil else {
                    self.consumedKeyCodes.removeAll()
                    return false
                }
                return self.handle(event) == nil
            }
            return consumed ? nil : event
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(applicationDeactivated),
                           name: NSApplication.didResignActiveNotification, object: nil)
        if session is EmulatorSession {
            center.addObserver(self, selector: #selector(handleUserInputLock(_:)),
                               name: .mac50gControlUserInputLock, object: nil)
        }
        for name in [NSWindow.didResignKeyNotification, NSWindow.willCloseNotification,
                     NSWindow.willBeginSheetNotification] {
            center.addObserver(self, selector: #selector(windowInputEnded(_:)), name: name, object: nil)
        }
    }

    deinit {
        if let eventMonitor { NSEvent.removeMonitor(eventMonitor) }
        NotificationCenter.default.removeObserver(self)
    }

    var interfaceDescription: String {
        guard let skinView else { return L10n.calculator("keyboard.default") }
        return L10n.calculator("keyboard.skin", skinView.skin.title ?? L10n.calculator("keyboard.current"))
    }

    func setUserInputLocked(_ locked: Bool) {
        userInputLocked = locked
        if locked {
            releaseUserFacingKeys()
        }
    }

    private var isInputScopeActive: Bool {
        guard !userInputLocked, permitsManualInput?() != false, let rootView, let window = rootView.window,
              inputReady(session, window), window.attachedSheet == nil else { return false }
        let responder = window.firstResponder
        return responder === rootView || (skinView != nil && responder === skinView)
    }

    func connect(_ panel: QWERTYPanelView) {
        if let keyboardPanel { panel.matchLegends(to: keyboardPanel) }
        panel.onInput = { [weak self, weak panel] input in
            guard let panel, let stroke = QWERTYInput.strokes[input] else { return }
            self?.type(stroke, from: panel)
        }
    }

    private func type(_ stroke: HP50gStroke, from panel: QWERTYPanelView) {
        // Only a click in this session may reclaim focus from the assistant. Recheck after focus callbacks.
        guard panel.isInputEnabled, let rootView, let window = panel.window, window === rootView.window,
              !userInputLocked, permitsManualInput?() != false, inputReady(session, window),
              window.attachedSheet == nil, window.makeFirstResponder(skinView ?? rootView),
              isInputScopeActive else { return }
        session.enqueueUserStroke(stroke)
    }

    func apply(_ configuration: KeyboardShortcutConfiguration) {
        guard self.configuration != configuration else { return }
        cancelInput()
        self.configuration = configuration
        resolver = try? ShortcutResolver(configuration: configuration)
        let custom = configuration.mode == .custom
        rootView?.customMode = custom
        skinView?.customMode = custom
    }

    func installSkin(_ skin: Emu48KMLSkinView) {
        cancelInput()
        skinView = skin
        skin.customMode = configuration.mode == .custom
        skin.isInputAllowed = { [weak self] in self?.isInputScopeActive == true }
        skin.onInputCancellation = { [weak self] in self?.cancelInput() }
        let skinIdentifier = UUID().uuidString
        skin.onButtonMatrixChange = { [weak self] buttonID, output, input, pressed in
            self?.session.setMatrixKey(output: output, input: input, pressed: pressed,
                                       source: "kml/\(skinIdentifier)/\(buttonID)")
        }
        refreshHighlights()
    }

    func cancelInput() {
        guard !cancelling else { return }
        cancelling = true
        releaseTrackedUserKeys()
        // Changing focus between the assistant and calculator must leave active control sequences running.
        if userInputLocked {
            session.cancelUserKeyboardInput()
        } else {
            session.cancelKeyboardInput()
        }
        cancelling = false
    }

    /// Locking ordinary input releases only UI-held keys. A full `cancelKeyboardInput` would also clear active AI taps.
    private func releaseUserFacingKeys() {
        guard !cancelling else { return }
        cancelling = true
        releaseTrackedUserKeys()
        cancelling = false
    }

    private func releaseTrackedUserKeys() {
        send(router.cancel())
        rootView?.cancelInput()
        keyboardPanel?.cancelInput()
        skinView?.resetInput()
    }

    @objc private func handleUserInputLock(_ notification: Notification) {
        let locked = notification.userInfo?["locked"] as? Bool ?? false
        setUserInputLocked(locked)
    }

    func debugKeyDown(_ stroke: HostKeyStroke) {
        guard configuration.mode == .custom, session.hasLoadedROM,
              KeyboardEventAdapter.reservedReason(for: stroke) == nil,
              let resolver else { return }
        send(router.keyDown(stroke, resolver: resolver))
    }

    func debugKeyUp(_ keyCode: UInt16) {
        guard configuration.mode == .custom else { return }
        send(router.keyUp(keyCode: keyCode))
    }

    func debugModifiers(_ modifiers: HostKeyModifiers) {
        guard configuration.mode == .custom else { return }
        send(router.modifiersChanged(modifiers))
    }

    func handle(_ event: NSEvent) -> NSEvent? {
        // Consume key-up events for previously intercepted keys even after a mode change or a switch to Settings.
        if event.type == .keyUp, consumedKeyCodes.remove(event.keyCode) != nil {
            send(router.keyUp(keyCode: event.keyCode))
            return nil
        }
        // Takeover also works while the assistant has focus. Preserve the normal Esc → ON binding otherwise.
        if event.type == .keyDown, event.keyCode == 53 {
            if event.isARepeat, consumedKeyCodes.contains(event.keyCode) { return nil }
            if !event.isARepeat, onTakeover?(event.window) == true {
                consumedKeyCodes.insert(event.keyCode)
                return nil
            }
        }
        guard isInputScopeActive else { return event }
        if event.type == .keyDown, event.isARepeat, consumedKeyCodes.contains(event.keyCode) {
            return nil
        }
        guard configuration.mode == .custom else { return event }

        switch event.type {
        case .keyDown:
            // Let AppKit handle reserved menu shortcuts. Consume other unbound keys here so old mappings cannot resurface.
            guard KeyboardEventAdapter.reservedReason(for: event) == nil else { return event }
            consumedKeyCodes.insert(event.keyCode)
            if let resolver {
                send(router.keyDown(KeyboardEventAdapter.stroke(for: event),
                                    isRepeat: event.isARepeat, resolver: resolver))
            }
            return nil
        case .keyUp:
            send(router.keyUp(keyCode: event.keyCode))
            return nil
        case .flagsChanged:
            send(router.modifiersChanged(KeyboardEventAdapter.modifiers(for: event.modifierFlags)))
            return nil
        default:
            return event
        }
    }

    private func send(_ changes: [ShortcutKeyChange]) {
        for change in changes {
            session.setKey(change.key, pressed: change.pressed, source: change.source)
        }
        refreshHighlights()
    }

    /// Track external AI/MCP presses in the highlight set and remove them on release,
    /// matching the visual feedback of a mouse click.
    func setAIKeyVisual(_ key: HP50gKey, pressed: Bool) {
        if pressed {
            aiPressedKeys.insert(key)
        } else {
            aiPressedKeys.remove(key)
        }
        refreshHighlights()
    }

    /// Clear all external AI/MCP key highlights on cancellation.
    func clearAIVisual() {
        guard !aiPressedKeys.isEmpty else { return }
        aiPressedKeys.removeAll()
        refreshHighlights()
    }

    private func refreshHighlights() {
        let externalKeys = router.activeKeys.union(aiPressedKeys)
        keyboardPanel?.setExternalPressedKeys(externalKeys.union(rootView?.activeKeys ?? []), aiKeys: aiPressedKeys)
        skinView?.setCustomPressedKeys(externalKeys)
    }

    @objc private func applicationDeactivated() { cancelInput() }

    @objc private func windowInputEnded(_ notification: Notification) {
        guard let window = notification.object as? NSWindow, window === rootView?.window else { return }
        cancelInput()
    }
}
