import AppKit
import Mac50gL10n
import Carbon

/// AppKit preferences with a dedicated, resizable keyboard editor.
@MainActor
final class PreferencesWindowController: NSWindowController {
    private let generalVC = GeneralPreferencesViewController()
    private let audioVC = AudioPreferencesViewController()
    private let keyboardVC: KeyboardPreferencesViewController
    private let printerVC = PrinterPreferencesViewController()
    var keyboardEditingEnabled = true {
        didSet {
            guard oldValue != keyboardEditingEnabled else { return }
            if !keyboardEditingEnabled, let window, window.contentViewController === keyboardVC {
                // A shortcut being recorded or confirmed belongs to the previous calculator.
                if let sheet = window.attachedSheet { window.endSheet(sheet, returnCode: .cancel) }
                switchTo(tab: .general)
            }
            if let item = window?.toolbar?.items.first(where: { $0.itemIdentifier == Tab.keyboard.identifier }) {
                configureKeyboardItem(item)
            }
        }
    }

    private func configureKeyboardItem(_ item: NSToolbarItem) {
        item.isEnabled = validateToolbarItem(item)
        item.toolTip = keyboardEditingEnabled ? nil : L10n.settings("keyboard.unavailable")
    }

    private enum Tab: String, CaseIterable {
        case general = "General"
        case audio   = "Audio"
        case keyboard = "Keyboard"
        case printer = "Printer"

        var identifier: NSToolbarItem.Identifier {
            NSToolbarItem.Identifier(rawValue)
        }

        var label: String {
            switch self {
            case .general: L10n.settings("tab.general")
            case .audio: L10n.settings("tab.audio")
            case .keyboard: L10n.settings("tab.keyboard")
            case .printer: L10n.settings("tab.printer")
            }
        }

        var image: NSImage {
            switch self {
            case .general: NSImage(systemSymbolName: "gearshape", accessibilityDescription: nil)!
            case .audio:   NSImage(systemSymbolName: "speaker.wave.2", accessibilityDescription: nil)!
            case .keyboard: NSImage(systemSymbolName: "keyboard", accessibilityDescription: nil)!
            case .printer: NSImage(systemSymbolName: "printer", accessibilityDescription: nil)!
            }
        }
    }

    init(keyboardViewController: KeyboardPreferencesViewController) {
        keyboardVC = keyboardViewController
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 500, height: 320),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = L10n.settings("window.title")
        window.center()

        super.init(window: window)

        let toolbar = NSToolbar(identifier: "PreferencesToolbar")
        toolbar.delegate = self
        toolbar.displayMode = .iconAndLabel
        toolbar.selectedItemIdentifier = Tab.general.identifier
        window.toolbar = toolbar
        if #available(macOS 11.0, *) {
            window.toolbarStyle = .preference
        }

        window.contentViewController = generalVC
        NotificationCenter.default.addObserver(self, selector: #selector(refreshLanguage),
            name: L10n.didChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(refreshKeyboard),
            name: AppSettings.didChangeNotification, object: nil)
        DistributedNotificationCenter.default().addObserver(self, selector: #selector(refreshKeyboard),
            name: Notification.Name(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        DistributedNotificationCenter.default().removeObserver(self)
    }

    @objc private func refreshLanguage() {
        guard let window else { return }
        window.title = L10n.settings("window.title")
        for item in window.toolbar?.items ?? [] {
            if let tab = Tab(rawValue: item.itemIdentifier.rawValue) {
                item.label = tab.label
                if tab == .keyboard { configureKeyboardItem(item) }
            }
        }
        // Update in place to preserve the current tab and any shortcut being recorded.
        if generalVC.isViewLoaded { generalVC.refreshLanguage() }
        if audioVC.isViewLoaded { audioVC.refreshLanguage() }
        if keyboardVC.isViewLoaded { keyboardVC.refreshLanguage() }
        if printerVC.isViewLoaded { printerVC.refreshLanguage() }
    }

    @objc private func refreshKeyboard() { keyboardVC.refreshConfiguration() }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func switchTo(tab: Tab) {
        window?.toolbar?.selectedItemIdentifier = tab.identifier
        switch tab {
        case .general:
            window?.contentViewController = generalVC
        case .audio:
            window?.contentViewController = audioVC
        case .keyboard:
            window?.contentViewController = keyboardVC
        case .printer:
            window?.contentViewController = printerVC
        }
        let size = tab == .keyboard ? keyboardVC.preferredContentSize : NSSize(width: 500, height: 320)
        window?.contentMinSize = tab == .keyboard ? NSSize(width: 720, height: 650) : size
        if tab == .keyboard { window?.styleMask.insert(.resizable) }
        else { window?.styleMask.remove(.resizable) }
        window?.setContentSize(size)
    }
}

// MARK: - NSToolbarDelegate

extension PreferencesWindowController: NSToolbarDelegate, NSToolbarItemValidation {
    func validateToolbarItem(_ item: NSToolbarItem) -> Bool {
        item.itemIdentifier != Tab.keyboard.identifier || keyboardEditingEnabled
    }

    func toolbar(
        _ toolbar: NSToolbar,
        itemForItemIdentifier itemIdentifier: NSToolbarItem.Identifier,
        willBeInsertedIntoToolbar flag: Bool
    ) -> NSToolbarItem? {
        guard let tab = Tab.allCases.first(where: {
            $0.identifier == itemIdentifier
        }) else { return nil }

        let item = NSToolbarItem(itemIdentifier: itemIdentifier)
        item.label = tab.label
        item.image = tab.image
        item.target = self
        item.action = #selector(toolbarItemSelected(_:))
        if tab == .keyboard { configureKeyboardItem(item) }
        return item
    }

    func toolbarAllowedItemIdentifiers(
        _ toolbar: NSToolbar
    ) -> [NSToolbarItem.Identifier] {
        Tab.allCases.map(\.identifier)
    }

    func toolbarSelectableItemIdentifiers(
        _ toolbar: NSToolbar
    ) -> [NSToolbarItem.Identifier] {
        Tab.allCases.map(\.identifier)
    }

    func toolbarDefaultItemIdentifiers(
        _ toolbar: NSToolbar
    ) -> [NSToolbarItem.Identifier] {
        Tab.allCases.map(\.identifier)
    }

    @objc private func toolbarItemSelected(_ sender: NSToolbarItem) {
        guard validateToolbarItem(sender), let tab = Tab.allCases.first(where: {
            $0.identifier == sender.itemIdentifier
        }) else { return }
        switchTo(tab: tab)
    }
}
