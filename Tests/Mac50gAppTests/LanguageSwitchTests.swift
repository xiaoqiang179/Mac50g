import AppKit
import Mac50gL10n
import Testing
@testable import Mac50g

@MainActor @Suite(.serialized)
struct LanguageSwitchTests {
    @Test func menusUpdateWithoutRelaunch() throws {
        let app = NSApplication.shared
        let previous = L10n.preference
        let original = app.mainMenu
        let windows = app.windowsMenu
        let delegate = AppDelegate()
        defer {
            NotificationCenter.default.removeObserver(delegate)
            app.mainMenu = original
            app.windowsMenu = windows
            L10n.preference = previous
        }
        L10n.preference = .english
        delegate.configureMenus()
        for (language, file, open, view, stop) in [
            (LanguagePreference.english, "File", "Open ROM…", "View", "Stop AI Task"),
            (.simplifiedChinese, "文件", "打开 ROM…", "显示", "停止 AI 任务"),
            (.english, "File", "Open ROM…", "View", "Stop AI Task")
        ] {
            L10n.preference = language
            let menus = try #require(app.mainMenu).items.compactMap(\.submenu)
            let first = try #require(menus.first { $0.title == file }?.items.first)
            #expect(first.title == open)
            #expect(first.keyEquivalent == "o")
            #expect(first.action == NSSelectorFromString("openROM:"))
            let viewItems = try #require(menus.first { $0.title == view }?.items)
            #expect(viewItems.last?.title == stop)
            for (action, key) in [("showPrinter:", "p"), ("showAIAssistant:", "a")] {
                let item = try #require(viewItems.first { $0.action == NSSelectorFromString(action) })
                #expect(item.target === delegate)
                #expect(item.keyEquivalent == key)
                #expect(item.keyEquivalentModifierMask == [.command, .shift])
            }
        }
    }

    @Test func dockedAssistantKeepsDocumentAndLabels() throws {
        _ = NSApplication.shared
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .english
        let content = NSViewController()
        let draft = NSTextView()
        draft.string = "草稿"
        content.view = draft
        let host = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 420, height: 600),
                            styleMask: [.titled], backing: .buffered, defer: false)
        host.isReleasedWhenClosed = false
        defer { host.close() }
        let panel = WorkspacePanel(tool: .assistant, window: host, content: content)
        panel.move(to: .docked)
        let dock = try #require(host.titlebarAccessoryViewControllers.first?.view as? NSButton)
        #expect(dock.title == "Dock")
        L10n.preference = .simplifiedChinese
        #expect(dock.title == "停靠")
        #expect(dock.toolTip == "将AI 助手停靠在计算器窗口中")
        #expect(panel.placement == .docked)
        #expect(content.view === draft)
        #expect(draft.string == "草稿")
    }
}
