import AppKit

/// NSToolbar-style Preferences window with two tabs: General / Audio.
@MainActor
final class PreferencesWindowController: NSWindowController {
    private let generalVC = GeneralPreferencesViewController()
    private let audioVC = AudioPreferencesViewController()

    private enum Tab: String, CaseIterable {
        case general = "General"
        case audio   = "Audio"

        var identifier: NSToolbarItem.Identifier {
            NSToolbarItem.Identifier(rawValue)
        }

        var label: String { rawValue }

        var image: NSImage {
            switch self {
            case .general: NSImage(systemSymbolName: "gearshape", accessibilityDescription: nil)!
            case .audio:   NSImage(systemSymbolName: "speaker.wave.2", accessibilityDescription: nil)!
            }
        }
    }

    init() {
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 500, height: 320),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Preferences"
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
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func switchTo(tab: Tab) {
        switch tab {
        case .general:
            window?.contentViewController = generalVC
        case .audio:
            window?.contentViewController = audioVC
        }
    }
}

// MARK: - NSToolbarDelegate

extension PreferencesWindowController: NSToolbarDelegate {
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
        guard let tab = Tab.allCases.first(where: {
            $0.identifier == sender.itemIdentifier
        }) else { return }
        switchTo(tab: tab)
    }
}
