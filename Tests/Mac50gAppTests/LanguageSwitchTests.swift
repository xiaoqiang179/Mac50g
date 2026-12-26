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
            (LanguagePreference.english, "File", "Open…", "View", "Stop AI Task"),
            (.simplifiedChinese, "文件", "打开…", "显示", "停止 AI 任务"),
            (.english, "File", "Open…", "View", "Stop AI Task")
        ] {
            L10n.preference = language
            let menus = try #require(app.mainMenu).items.compactMap(\.submenu)
            let about = try #require(menus.first?.items.first)
            #expect(about.title == (language == .english ? "About Mac50g" : "关于 Mac50g"))
            #expect(about.action == NSSelectorFromString("showAbout:"))
            #expect(about.target === delegate)
            #expect(delegate.validateMenuItem(about))
            let first = try #require(menus.first { $0.title == file }?.items.first)
            #expect(first.title == (language == .english ? "New Calculator…" : "新建计算器…"))
            #expect(first.keyEquivalent == "n")
            #expect(first.action == NSSelectorFromString("newCalculator:"))
            let fileItems = try #require(menus.first { $0.title == file }?.items)
            #expect(fileItems[1].title == open)
            #expect(fileItems[1].keyEquivalent == "o")
            #expect(fileItems[1].action == NSSelectorFromString("openCalculator:"))
            let recent = language == .english ? "Open Recent" : "最近打开"
            #expect(fileItems[2].title == recent)
            #expect(fileItems[2].submenu?.title == recent)
            for action in ["saveCalculator:", "saveCalculatorAs:"] {
                let item = try #require(fileItems.first { $0.action == NSSelectorFromString(action) })
                #expect(item.target === delegate)
                #expect(item.keyEquivalent == (action == "saveCalculator:" ? "s" : "S"))
                #expect(item.keyEquivalentModifierMask == (action == "saveCalculator:" ? .command : [.command, .shift]))
            }
            #expect(!fileItems.contains { $0.action == NSSelectorFromString("openROM:") })
            #expect(!fileItems.contains { $0.title.contains("KML") || $0.action == NSSelectorFromString("openKML:") })
            let viewItems = try #require(menus.first { $0.title == view }?.items)
            #expect(viewItems.last?.title == stop)
            for (action, key) in [("showPrinter:", "p"), ("showAIAssistant:", "a"), ("showAgentDebugger:", "D")] {
                let item = try #require(viewItems.first { $0.action == NSSelectorFromString(action) })
                #expect(item.target === delegate)
                #expect(item.keyEquivalent == key)
                #expect(item.keyEquivalentModifierMask == [.command, .shift])
                if key == "D" {
                    #expect(item.title == (language == .english ? "Agent Debugger" : "Agent 调试器"))
                    #expect(delegate.validateMenuItem(item))
                }
            }
        }
    }

    @Test func licensesRemainReadableWithoutROMOrSourceTree() throws {
        _ = NSApplication.shared
        let previous = L10n.preference
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let files = [("NOTICE.md", "# Notices\n\n[Emu48](https://example.com)"),
                     ("COPYING", "GNU GENERAL PUBLIC LICENSE"), ("FontLicenses.txt", "GUST"),
                     ("AI-frontend.txt", "Tailwind CSS"), ("AI-backend.txt", "Vercel")]
        defer {
            L10n.preference = previous
            try? FileManager.default.removeItem(at: folder)
        }
        for (file, text) in files {
            try text.write(to: folder.appending(path: file), atomically: true, encoding: .utf8)
        }
        L10n.preference = .english
        // Test offscreen because suites share NSApplication. Avoid taking focus or terminating the test host.
        let about = AboutWindowController(licenseDirectory: folder)
        let viewer = about.licenses
        #expect(about.licensesButton.target === about)
        #expect(about.licensesButton.action == NSSelectorFromString("showLicenses"))
        #expect(about.sourceButton.title == "Source Code")
        #expect(viewer.window?.title == "Open Source Licenses")
        #expect(viewer.picker.numberOfItems == files.count)
        #expect(viewer.textView.string.contains("Emu48"))
        #expect(!viewer.textView.isEditable && viewer.textView.isSelectable)
        #expect(viewer.textView.usesFindBar && viewer.findButton.target === viewer.textView)
        #expect(viewer.findButton.keyEquivalent == "f")
        #expect(viewer.findButton.keyEquivalentModifierMask == .command)
        for (index, entry) in files.enumerated().dropFirst() {
            viewer.picker.selectItem(at: index)
            #expect(viewer.picker.sendAction(viewer.picker.action, to: viewer.picker.target))
            #expect(viewer.textView.string == entry.1)
        }
        L10n.preference = .simplifiedChinese
        #expect(about.licensesButton.title == "开源许可")
        #expect(about.sourceButton.title == "项目源码")
        #expect(viewer.window?.title == "开源许可")
        #expect(viewer.picker.titleOfSelectedItem == "AI 助手后端依赖")
        #expect(viewer.textView.string == "Vercel")

        // Only release bundles identify the exact commit and source checksum.
        try "SHA-256".write(to: folder.appending(path: "SOURCE_MANIFEST.txt"), atomically: true, encoding: .utf8)
        let release = LicenseWindowController(directory: folder)
        release.picker.selectItem(at: files.count)
        #expect(release.picker.sendAction(release.picker.action, to: release.picker.target))
        #expect(release.textView.string == "SHA-256")
        #expect(LicenseWindowController(directory: nil).textView.string.contains("NOTICE.md"))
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
        let workspace = CalculatorWorkspace(calculator: NSViewController(), defaults: nil)
        let controls = workspace.controls
        #expect(controls.assistant.toolTip == "Show AI Assistant (⇧⌘A)")
        #expect(controls.printer.accessibilityLabel() == "HP 82240B Printer")
        let panel = WorkspacePanel(tool: .assistant, content: content)
        _ = panel.view
        #expect(panel.closeButton.toolTip == "Hide AI Assistant")
        L10n.preference = .simplifiedChinese
        #expect(controls.assistant.toolTip == "显示AI 助手 (⇧⌘A)")
        #expect(controls.printer.accessibilityLabel() == "HP 82240B 打印机")
        #expect(panel.closeButton.toolTip == "隐藏AI 助手")
        #expect(panel.closeButton.accessibilityLabel() == "隐藏AI 助手")
        #expect(panel.children.first === content)
        #expect(content.view === draft)
        #expect(draft.string == "草稿")
    }
}
