import AppKit
import Mac50gL10n

@MainActor
protocol RecentCalculatorFiles: AnyObject {
    var recentDocumentURLs: [URL] { get }
    func noteNewRecentDocumentURL(_ url: URL)
    func clearRecentDocuments(_ sender: Any?)
}

extension NSDocumentController: RecentCalculatorFiles {}

/// Use system recording, ordering, and clearing. Selecting an item reuses the normal file-open validation path.
@MainActor
final class RecentCalculatorMenu: NSObject, NSMenuDelegate {
    private let files: RecentCalculatorFiles
    var onOpen: ((URL) -> Void)?
    var onClear: (() -> Void)?

    init(files: RecentCalculatorFiles = NSDocumentController.shared) {
        self.files = files
    }

    func record(_ url: URL) {
        guard url.pathExtension.lowercased() == "mac50g" else { return }
        files.noteNewRecentDocumentURL(url.standardizedFileURL)
    }

    func makeMenu() -> NSMenu {
        let menu = NSMenu(title: L10n.app("menu.openRecent"))
        menu.delegate = self
        return menu
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let urls = files.recentDocumentURLs.filter { $0.pathExtension.lowercased() == "mac50g" }
        let counts = Dictionary(grouping: urls, by: \.lastPathComponent)
        for url in urls {
            let name = url.lastPathComponent
            let title = counts[name]?.count == 1 ? name : (url.path as NSString).abbreviatingWithTildeInPath
            let item = menu.addItem(withTitle: title, action: #selector(open(_:)), keyEquivalent: "")
            item.representedObject = url
            item.toolTip = url.path
            item.target = self
        }
        if !urls.isEmpty { menu.addItem(.separator()) }
        let clear = menu.addItem(withTitle: L10n.app("menu.clearRecent"),
                                 action: urls.isEmpty ? nil : #selector(clear(_:)), keyEquivalent: "")
        clear.target = self
        clear.isEnabled = !urls.isEmpty
    }

    @objc private func open(_ sender: NSMenuItem) {
        if let url = sender.representedObject as? URL { onOpen?(url) }
    }

    @objc private func clear(_ sender: NSMenuItem) {
        files.clearRecentDocuments(sender)
        onClear?()
    }
}
