import AppKit
import Testing
import WebKit
@testable import Mac50gAIAssistant

@MainActor
struct AssistantWindowTokenTests {
    private func load(_ web: WKWebView, origin: URL?) async throws {
        web.loadHTMLString("""
            <script>
            window.childResult = '';
            window.addEventListener('message', event => window.childResult = event.data);
            </script>
            <iframe sandbox="allow-scripts" srcdoc="<script>
              let safe = typeof window.mac50gWindowToken === 'undefined';
              try { if (parent.mac50gWindowToken) safe = false; } catch {}
              parent.postMessage(safe ? 'isolated' : 'exposed', '*');
            </script>"></iframe>
            """, baseURL: origin)
        for _ in 0..<200 {
            if !web.isLoading && web.url != nil,
               let child = try? await web.evaluateJavaScript("window.childResult") as? String, !child.isEmpty {
                #expect(child == "isolated")
                return
            }
            try await Task.sleep(for: .milliseconds(25))
        }
        Issue.record("The isolated document did not finish loading.")
    }

    @Test func onlyTheCurrentLoopbackMainFrameCanReadTheWindowToken() async throws {
        _ = NSApplication.shared
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let content = config.userContentController
        let sidecar = try #require(URL(string: "http://127.0.0.1:40771"))
        let first = UUID()
        AIAssistantViewController.installBridge(in: content, server: sidecar, token: first)
        #expect(content.userScripts.count == 1 && content.userScripts[0].isForMainFrameOnly)
        let web = WKWebView(frame: .zero, configuration: config)
        let check = """
            (() => {
              const descriptor = Object.getOwnPropertyDescriptor(window, 'mac50gWindowToken');
              return descriptor && !descriptor.writable && !descriptor.enumerable && !descriptor.configurable
                && !location.href.includes(descriptor.value) && descriptor.value === '\(first.uuidString.lowercased())';
            })()
            """
        try await load(web, origin: sidecar)
        #expect(try await web.evaluateJavaScript(check) as? Bool == true)
        // Reloads on the same sidecar retain the credential. A new document gets a different one.
        try await load(web, origin: sidecar)
        #expect(try await web.evaluateJavaScript(check) as? Bool == true)
        AIAssistantViewController.installBridge(in: content, server: sidecar, token: UUID())
        try await load(web, origin: sidecar)
        #expect(try await web.evaluateJavaScript(check) as? Bool == false)
        for page in [URL(string: "http://127.0.0.1:40772"), URL(string: "https://example.invalid:40771"), nil] {
            try await load(web, origin: page)
            #expect(try await web.evaluateJavaScript("typeof window.mac50gWindowToken") as? String == "undefined")
        }
        // Do not even embed a secret when a host passes a non-loopback address.
        AIAssistantViewController.installBridge(in: content, server: URL(string: "http://example.invalid:40771"), token: UUID())
        #expect(!content.userScripts[0].source.contains("mac50gWindowToken"))
        AIAssistantViewController.installBridge(in: content)
        #expect(!content.userScripts[0].source.contains("mac50gWindowToken"))
    }
}
