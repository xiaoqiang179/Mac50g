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
            #expect(menus.first { $0.title == view }?.items.last?.title == stop)
        }
    }
}
