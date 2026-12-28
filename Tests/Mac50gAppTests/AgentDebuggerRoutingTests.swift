import AppKit
import Testing
import WebKit
@testable import Mac50g
@testable import Mac50gAIAssistant

@MainActor
struct AgentDebuggerRoutingTests {
    @Test(.enabled(if: ProcessInfo.processInfo.environment["MAC50G_DEBUGGER_TEST_FIXTURE"] != nil))
    func recordedSDKRequestsReachTheWindowThroughMenuAndWebKit() async throws {
        let env = ProcessInfo.processInfo.environment
        let directory = try #require(env["MAC50G_DEBUGGER_TEST_FIXTURE"])
        // Isolate the integration process’s log directory so the main menu cannot open personal sessions.
        try #require(directory == env["MAC50G_AGENT_LOG_DIR"])
        try #require(URL(fileURLWithPath: directory).lastPathComponent.hasPrefix("mac50g-debugger-check-"))
        let app = NSApplication.shared
        let menu = app.mainMenu, windows = app.windowsMenu
        let delegate = AppDelegate()
        defer {
            NotificationCenter.default.removeObserver(delegate)
            app.mainMenu = menu
            app.windowsMenu = windows
        }
        delegate.configureMenus()
        let host = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 100),
                            styleMask: [.titled], backing: .buffered, defer: false)
        host.makeKeyAndOrderFront(nil)
        defer { host.orderOut(nil) }
        let event = try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [.command, .shift],
            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: host.windowNumber, context: nil, characters: "D",
            charactersIgnoringModifiers: "D", isARepeat: false, keyCode: 2))
        let main = try #require(app.mainMenu)
        let handled = main.performKeyEquivalent(with: event)
        try #require(handled)
        let controller = try #require(app.windows.compactMap { $0.windowController as? AgentDebuggerWindowController }.first)
        defer { controller.close() }
        let browser = controller.browser
        for _ in 0..<150 where browser.timeline.run == nil { try await Task.sleep(for: .milliseconds(20)) }
        let run = try #require(browser.timeline.run)
        #expect(browser.history.rows.count == 1)
        #expect(browser.history.rows.first?.hasRetry == true)
        #expect(run.damaged == 0)
        #expect(run.status == "rejected")
        #expect(run.keyCount == 0)
        #expect(run.usage("inputTokens") == 3150)
        #expect(run.usage("outputTokens") == 390)
        #expect(run.usage("reasoningTokens") == 105)
        #expect(run.images.count == 1)
        #expect(run.events.filter { $0.type == "model_outbound" }.count == 3)
        #expect(run.events.filter { $0.tool && $0.isFailure }.map { $0.arguments["steps"].items.count } == [7, 8])
        #expect(browser.timeline.selected?.label == "schema")
        #expect(browser.inspector.text.string.contains("invalid_input"))
        #expect(browser.inspector.text.string.contains("RANM({8,8})"))
        #expect(browser.inspector.text.string.contains("stalled"))
        let manual = try #require(run.events.first { $0.type == "manual_context" })
        let lookup = try #require(run.events.first { $0.tool && $0.label == "search_manual" })
        #expect(manual.parent == lookup.id)
        #expect(manual.record["phase"].text == "agent")
        #expect(manual.record["toolCallId"].text == "call_0")
        #expect(run.sandbox.attempt == nil)
        #expect(TraceReport.summary(lookup, run: run).lines.contains { $0.style == .image })
        let evidence = TraceReport.summary(manual, run: run).lines
        #expect(evidence.contains { $0.style == .image })
        #expect(evidence.contains { $0.text.contains("合成索引") })
        let tabs = browser.inspector.tabs
        tabs.selectedSegment = 1
        _ = tabs.sendAction(tabs.action, to: tabs.target)
        #expect(browser.inspector.text.string.contains("Synthetic sample 8"))
        #expect(!browser.inspector.text.string.contains("合成索引"))
        #expect(!browser.inspector.text.string.contains("mock-private"))
        let safe = String(decoding: try TraceExport.data(for: run), as: UTF8.self)
        #expect(safe.contains("invalid_input"))
        #expect(safe.contains("unsupported_object"))
        #expect(!safe.contains("RANM"))
        #expect(!safe.contains("Synthetic"))
        let id = try #require(run.start["runId"].text.flatMap(UUID.init(uuidString:)))
        controller.close()
        #expect(!browser.watching)

        // Exercise the real bridge in WebKit’s main frame. loadHTMLString needs no network, assistant, or ROM.
        let config = WKWebViewConfiguration()
        let handler = AIDebuggerScriptHandler()
        handler.allowedPort = 34567
        config.userContentController.add(handler, contentWorld: .page, name: AIDebuggerScriptHandler.messageName)
        let web = WKWebView(frame: .zero, configuration: config)
        defer { web.stopLoading() }
        web.loadHTMLString("""
        <button id="open" onclick="window.webkit.messageHandlers.mac50gShowRun.postMessage('\(id.uuidString)')">Open</button>
        <script>document.getElementById('open').click()</script>
        """, baseURL: URL(string: "http://127.0.0.1:34567/"))
        for _ in 0..<200 where browser.timeline.run == nil { try await Task.sleep(for: .milliseconds(20)) }
        #expect(controller.window?.isVisible == true)
        #expect(browser.timeline.run?.start["runId"].text?.lowercased() == id.uuidString.lowercased())
        #expect(browser.follow.state == .off)
        #expect(browser.timeline.selected?.label == "schema")
        #expect(browser.inspector.tabs.selectedSegment == 0)
        #expect(browser.inspector.text.string.contains("invalid_input"))
        try Data("ok".utf8).write(to: URL(fileURLWithPath: directory).appendingPathComponent("routing.checked"))
    }
}
