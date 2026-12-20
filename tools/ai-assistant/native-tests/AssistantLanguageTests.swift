import AppKit
import Mac50gL10n
import Testing
import WebKit
@testable import Mac50gAIAssistant

@MainActor
struct AssistantLanguageTests {
    @Test func switchesInPlaceAndKeepsDraft() async throws {
        _ = NSApplication.shared
        let original = L10n.preference
        defer { L10n.preference = original }
        L10n.preference = .english
        let host = AIAssistantViewController(controlSocketPath: "/tmp/unused.sock")
        defer { host.stop() }
        #expect(host.view.window == nil)
        let web = try #require(host.view.subviews.compactMap { $0 as? WKWebView }.first)
        web.loadHTMLString("""
            <textarea>草稿</textarea>
            <script>
            document.documentElement.lang = window.mac50gLanguage;
            window.addEventListener('mac50g-language', () => document.documentElement.lang = window.mac50gLanguage);
            </script>
            """, baseURL: nil)
        for _ in 0..<200 {
            if !web.isLoading && web.url != nil { break }
            try await Task.sleep(for: .milliseconds(25))
        }
        let read = "document.documentElement.lang + ':' + document.querySelector('textarea').value"
        let initial = try await web.evaluateJavaScript(read) as? String
        #expect(initial == "en:草稿")
        L10n.preference = .simplifiedChinese
        #expect(host.title == "Mac50g AI 助手")
        #expect(AIAgentSidecarError.startupTimedOut.errorDescription == "AI 服务启动超时。")
        let changed = try await web.evaluateJavaScript(read) as? String
        #expect(changed == "zh-Hans:草稿")
        #expect(web.configuration.userContentController.userScripts.count == 1)
    }
}
