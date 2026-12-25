import AppKit
import Testing
import WebKit
@testable import Mac50gAIAssistant

@MainActor
struct AIDebuggerScriptHandlerTests {
    @Test func onlyAcceptsRunIDsFromTheCurrentMainFrame() {
        let handler = AIDebuggerScriptHandler()
        let id = UUID()
        let value = id.uuidString.lowercased()
        func parse(_ body: Any, main: Bool = true, scheme: String = "http",
                   host: String = "127.0.0.1", port: Int = 12345) -> UUID? {
            handler.runID(body, mainFrame: main, scheme: scheme, host: host, port: port)
        }

        #expect(parse(value) == nil)
        handler.allowedPort = 12345
        #expect(parse(value) == id)
        #expect(parse(id.uuidString) == id)
        #expect(parse(value, main: false) == nil)
        #expect(parse(value, scheme: "https") == nil)
        #expect(parse(value, host: "localhost") == nil)
        #expect(parse(value, port: 12346) == nil)
        #expect(parse(["runId": value]) == nil)
        #expect(parse("../" + value) == nil)
        #expect(parse(value + ".jsonl") == nil)
        #expect(parse(String(repeating: "x", count: 36)) == nil)
        handler.allowedPort = 12346
        #expect(parse(value) == nil)
        #expect(parse(value, port: 12346) == id)
        handler.allowedPort = nil
        #expect(parse(value, port: 12346) == nil)
    }

    @Test func registersInTheExistingMainFrameScript() throws {
        _ = NSApplication.shared
        let host = AIAssistantViewController(controlSocketPath: "/tmp/unused.sock")
        defer { host.stop() }
        let web = try #require(host.view.subviews.compactMap { $0 as? WKWebView }.first)
        let scripts = web.configuration.userContentController.userScripts
        #expect(scripts.count == 1)
        let script = try #require(scripts.first)
        #expect(script.isForMainFrameOnly)
        #expect(script.source.contains("window.mac50gShowRun"))
        #expect(script.source.contains("messageHandlers.mac50gShowRun.postMessage(runId)"))
    }
}
