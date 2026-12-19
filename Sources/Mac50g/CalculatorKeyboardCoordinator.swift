import AppKit
import Mac50gL10n
import Mac50gHost

/// 计算器范围只有此处解析自定义实体键；旧视图仅保留跟随界面模式。
@MainActor
final class CalculatorKeyboardCoordinator: NSObject {
    private let session: EmulatorSession
    private let inputReady: (EmulatorSession, NSWindow) -> Bool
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
    /// 外部控制（AI/MCP agent）注入按键时保持按下的逻辑键集合，用于界面高亮。
    private var aiPressedKeys: Set<HP50gKey> = []
    /// AI 任务运行期间忽略屏幕键盘、KML 与实体键。
    private var userInputLocked = false

    init(session: EmulatorSession, rootView: CalculatorKeyboardView, panel: HP50gKeyboardPanel,
         inputReady: @escaping (EmulatorSession, NSWindow) -> Bool = { session, window in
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
                return self.handle(event) == nil
            }
            return consumed ? nil : event
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(applicationDeactivated),
                           name: NSApplication.didResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(handleUserInputLock(_:)),
                           name: .mac50gControlUserInputLock, object: nil)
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
        guard !userInputLocked, let rootView, let window = rootView.window,
              inputReady(session, window), window.attachedSheet == nil else { return false }
        let responder = window.firstResponder
        return responder === rootView || (skinView != nil && responder === skinView)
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
        // 在助手和计算器之间切换焦点时，不中断正在执行的控制序列。
        if userInputLocked {
            session.cancelUserKeyboardInput()
        } else {
            session.cancelKeyboardInput()
        }
        cancelling = false
    }

    /// 锁定普通输入时只清用户界面上按住的键。全量 `cancelKeyboardInput` 会把已经开始的 AI tap 一起清掉。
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

    private func handle(_ event: NSEvent) -> NSEvent? {
        // 先消费此前由计算器截获的 keyUp，即使期间换模式或切到设置窗口。
        if event.type == .keyUp, consumedKeyCodes.remove(event.keyCode) != nil {
            send(router.keyUp(keyCode: event.keyCode))
            return nil
        }
        guard isInputScopeActive else { return event }
        if event.type == .keyDown, event.isARepeat, consumedKeyCodes.contains(event.keyCode) {
            return nil
        }
        guard configuration.mode == .custom else { return event }

        switch event.type {
        case .keyDown:
            // 菜单保留项继续交给 AppKit；其余未绑定键也由此处消费，不能冒泡复活旧映射。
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

    /// 外部控制（AI/MCP agent）按键的界面视觉反馈入口。按下加入高亮集合，释放移除，
    /// 让屏幕按键呈现与鼠标点击一致的效果。
    func setAIKeyVisual(_ key: HP50gKey, pressed: Bool) {
        if pressed {
            aiPressedKeys.insert(key)
        } else {
            aiPressedKeys.remove(key)
        }
        refreshHighlights()
    }

    /// 取消时清除全部外部控制（AI/MCP agent）按键的界面高亮。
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
