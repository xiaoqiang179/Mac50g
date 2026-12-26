import AppKit
import Mac50gL10n
import Testing
@testable import Mac50gAIAssistant

@MainActor
@Suite(.serialized)
struct TraceWindowTests {
    @Test func loadingAndReadFailureFollowTheCurrentLanguageWithoutASelectedRun() async throws {
        _ = NSApplication.shared
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .simplifiedChinese
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let controller = AgentDebuggerWindowController(store: TraceStore(directory: url))
        defer { controller.close() }
        let browser = controller.browser
        _ = browser.view
        // Select a stale row absent from the store. The read fails without touching any personal logs.
        let file = TraceFile(url: url.appendingPathComponent("missing.jsonl"), size: 0, modified: Date(), identity: 0)
        browser.history.picked?(TraceSummary(file: file, start: .null, end: .null))
        #expect(browser.footer.stringValue == L10n.app("debug.loading"))
        L10n.preference = .english
        #expect(browser.footer.stringValue == L10n.app("debug.loading"))
        for _ in 0..<100 where browser.footer.stringValue != L10n.app("debug.loadFailed") {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(browser.footer.stringValue == L10n.app("debug.loadFailed"))
        L10n.preference = .simplifiedChinese
        #expect(browser.footer.stringValue == L10n.app("debug.loadFailed"))
        #expect(browser.footer.toolTip == nil)
        #expect(browser.timeline.run == nil)
        #expect(!browser.export.isEnabled)
    }

    @Test func previewRefreshesOpenControlsAndMissingImageWithoutResettingZoom() async throws {
        _ = NSApplication.shared
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .simplifiedChinese
        let preview = TracePreviewController(.image(Data()))
        _ = preview.view
        preview.zoom.selectedSegment = 1
        #expect(preview.zoom.sendAction(preview.zoom.action, to: preview.zoom.target))
        #expect(preview.status.stringValue == L10n.app("debug.previewLoading"))
        L10n.preference = .english
        #expect(preview.status.stringValue == L10n.app("debug.previewLoading"))
        #expect(preview.heading.stringValue == L10n.app("debug.imageSnapshot"))
        #expect(preview.close.title == "Close")
        #expect(preview.zoom.accessibilityLabel() == "Zoom")
        for _ in 0..<100 where preview.status.stringValue != L10n.app("debug.imageMissing") {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(preview.status.stringValue == L10n.app("debug.imageMissing"))
        L10n.preference = .simplifiedChinese
        #expect(preview.status.stringValue == L10n.app("debug.imageMissing"))
        #expect(preview.heading.stringValue == L10n.app("debug.imageSnapshot"))
        #expect(preview.zoom.selectedSegment == 1)
        #expect(preview.image.enclosingScrollView?.magnification == 2)
    }

    @Test func firstFailureExpandsTheEnclosingStepAndRestoresSelection() throws {
        _ = NSApplication.shared
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"tool_start","id":"x","name":"execute_sequence","args":{"steps":[{"cmd":"PR1"}]}}
        {"type":"device_step","toolCallId":"x","stage":"send","step":1,"status":"started"}
        {"type":"mcp_call","toolCallId":"x","stage":"press_key","step":1,"status":"error","error":{"code":"mcp_call_failed"}}
        {"type":"tool_result","id":"x","name":"execute_sequence","result":{"status":"unknown","error":{"code":"missing_receipt"}}}
        {"type":"agent_decision","stage":"sequence_rejected","status":"rejected","reason":"stalled"}
        {"type":"run_end","status":"ok","result":{"status":"unknown"}}
        """.utf8))
        let run = reader.snapshot()
        #expect(run.firstFailure == 2)
        let timeline = TraceTimeline()
        _ = timeline.view
        timeline.display(run, firstIssue: true)
        let item = try #require(timeline.selected)
        #expect(item.label == "press_key")
        let summary = TraceReport.summary(item, run: run).lines.map(\.text).joined(separator: "\n")
        #expect(summary.contains("PR1"))
        #expect(summary.contains("stalled"))
        #expect(summary.contains("mcp_call_failed"))
        timeline.display(run, preserve: true)
        #expect(timeline.selected?.id == 2)
    }

    // Exercise native routing with synthetic records, without personal chats, online models, or a running calculator.
    @Test func debuggerFollowsLocalRecordsAndClosesIndependently() async throws {
        _ = NSApplication.shared
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .simplifiedChinese
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let id = UUID()
        let url = dir.appendingPathComponent("run.jsonl")
        let data = """
        {"type":"run_start","startedAt":"2026-12-25T10:00:18.000Z","model":"deepseek-flash","runId":"\(id.uuidString.lowercased())","turnId":2,"conversationId":"conversation1","executor":"sequence","intent":"生成随机矩阵，求秩并打印原矩阵和秩。"}
        {"type":"session_context","kept":[]}
        {"type":"tool_start","id":"a","name":"search_hp50g_manual"}
        {"type":"tool_result","id":"a","name":"search_hp50g_manual","result":{"mode":"vector"},"durationMs":427}
        {"type":"model_request","iteration":1,"messages":[{"role":"user","content":"before"}]}
        {"type":"model_context","messages":[{"role":"user","content":"assembled"}]}
        {"type":"model_outbound","attempt":2,"messages":[{"role":"user","content":"wire"}],"tools":[{"name":"execute_sequence"}]}
        {"type":"model_response","iteration":1,"durationMs":1521,"modelMetrics":{"usage":{"inputTokens":4531,"outputTokens":3460}},"response":{"calls":[{"id":"b","name":"execute_sequence","arguments":{"steps":[{"push":"'RANM({10,10})'"},{"keys":["evaluate"]},{"cmd":"DUP"},{"cmd":"PR1"},{"cmd":"RANK"},{"cmd":"PR1"}]}}]}}
        {"type":"tool_start","name":"execute_sequence","id":"b","args":{}}
        {"type":"sequence_stage","toolCallId":"b","stage":"schema","status":"rejected","step":1}
        {"type":"tool_result","name":"execute_sequence","id":"b","durationMs":1,"result":{"executed":0,"total":6,"status":"rejected","error":{"code":"invalid_input","message":"push 需要一个完整的 HP 对象，矩阵各行须等宽","step":1,"inputSent":false}}}
        {"type":"agent_decision","stage":"sequence_rejected","status":"retry","reason":"retry_before_input","stalled":1,"limit":2}
        {"type":"model_request","iteration":2,"recovery":true,"messages":[{"role":"user","content":"second"}]}
        {"type":"model_response","iteration":2,"durationMs":1465,"modelMetrics":{"usage":{"inputTokens":8066,"outputTokens":360}},"response":{"calls":[{"id":"c","name":"execute_sequence","arguments":{"steps":[{"push":"{10,10}"},{"push":"'RANM'"},{"cmd":"DUP"},{"cmd":"PR1"},{"cmd":"RANK"},{"cmd":"PR1"}]}}]}}
        {"type":"tool_start","name":"execute_sequence","id":"c","args":{}}
        {"type":"tool_result","name":"execute_sequence","id":"c","durationMs":162,"result":{"executed":0,"total":6,"status":"rejected","error":{"code":"unsupported_object","step":2,"inputSent":false}}}
        {"type":"agent_decision","stage":"sequence_rejected","status":"rejected","reason":"stalled","stalled":2,"limit":2}

        """
        try Data(data.utf8).write(to: url)
        try Data("""
        {"type":"run_start","startedAt":"2026-12-25T10:00:00.000Z","model":"deepseek-flash","runId":"previous","turnId":1,"conversationId":"conversation1","executor":"sequence","intent":"生成随机矩阵并打印"}
        {"type":"run_end","status":"ok","route":"sequence","durationMs":850,"result":{"status":"awaiting_confirmation"}}
        """.utf8).write(to: dir.appendingPathComponent("previous.jsonl"))
        try Data("""
        {"type":"run_start","startedAt":"2026-12-25T09:01:02.000Z","model":"deepseek-flash","runId":"other","turnId":1,"conversationId":"conversation2","executor":"legacy","intent":"计算 2 的 10 次方"}
        {"type":"run_end","status":"ok","route":"calculator","durationMs":1328,"result":{"verified":true}}
        """.utf8).write(to: dir.appendingPathComponent("unrelated.jsonl"))
        let controller = AgentDebuggerWindowController(store: TraceStore(directory: dir))
        let browser = controller.browser
        let window = try #require(controller.window)
        defer { controller.close() }
        controller.present(runID: id)
        for _ in 0..<100 where browser.timeline.run == nil { try await Task.sleep(for: .milliseconds(20)) }
        #expect(browser.watching)
        #expect(window.title == "Agent 调试器")
        #expect(browser.timeline.selected?.error["code"].text == "invalid_input")
        #expect(browser.inspector.text.string.contains("RANM({10,10})"))
        #expect(browser.inspector.text.string.contains("未发键"))
        #expect(browser.inspector.text.string.contains("连续提案被拒，已达上限  2/2"))
        #expect(browser.inspector.text.string.contains("retry_before_input"))
        #expect(browser.history.rows.count == 3)
        // Dispatch wired actions directly so button animations and previews never compete for the main event loop.
        let related = browser.related
        related.state = .on
        #expect(related.sendAction(related.action, to: related.target))
        #expect(browser.history.rows.count == 2)
        #expect(browser.history.rows.allSatisfy { $0.conversationID == "conversation1" })
        related.state = .off
        #expect(related.sendAction(related.action, to: related.target))
        #expect(browser.history.rows.count == 3)
        #expect(browser.export.isEnabled)
        #expect(browser.export.toolTip == L10n.app("debug.export"))
        #expect(browser.timeline.run?.status == "incomplete")
        let handle = try FileHandle(forWritingTo: url)
        _ = try handle.seekToEnd()
        try handle.write(contentsOf: Data("""
        {"type":"run_end","status":"ok","result":{"status":"rejected","keys":[]},"durationMs":3577,"traceIndex":{"terms":["invalid_input","unsupported_object","execute_sequence","RANK"],"corrections":1}}
        """.utf8))
        try handle.close()
        for _ in 0..<150 where browser.timeline.run?.status != "rejected" { try await Task.sleep(for: .milliseconds(20)) }
        #expect(browser.timeline.run?.status == "rejected")
        #expect(browser.timeline.selected?.error["code"].text == "invalid_input")
        let filter = browser.history.filter
        filter.selectItem(at: 5)
        _ = filter.sendAction(filter.action, to: filter.target)
        #expect(browser.history.rows.count == 1)
        #expect(browser.history.rows.first?.hasRetry == true)
        filter.selectItem(at: 0)
        _ = filter.sendAction(filter.action, to: filter.target)
        browser.search.stringValue = "unsupported_object"
        browser.controlTextDidChange(.init(name: NSControl.textDidChangeNotification))
        #expect(browser.history.rows.count == 1)
        browser.search.stringValue = ""
        browser.controlTextDidChange(.init(name: NSControl.textDidChangeNotification))
        #expect(browser.history.rows.count == 3)
        #expect(browser.history.table.selectedRow == 0)
        window.layoutIfNeeded()
        #expect(browser.history.view.bounds.width >= 200)
        #expect(browser.timeline.view.bounds.width >= 225)
        #expect(browser.inspector.view.bounds.width >= 375)
        if let capture = ProcessInfo.processInfo.environment["MAC50G_DEBUGGER_CAPTURE"] {
            let view = browser.view
            let rep = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: rep)
            try rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: capture))
        }
        let tabs = browser.inspector.tabs
        tabs.selectedSegment = 1
        _ = tabs.sendAction(tabs.action, to: tabs.target)
        #expect(browser.inspector.text.string.contains("wire"))
        #expect(!browser.inspector.text.string.contains("before"))
        tabs.selectedSegment = 2
        _ = tabs.sendAction(tabs.action, to: tabs.target)
        let comparison = browser.inspector.comparison
        comparison.selectItem(at: 2)
        _ = comparison.sendAction(comparison.action, to: comparison.target)
        #expect(browser.inspector.text.string.contains("assembled"))
        #expect(browser.inspector.text.string.contains("wire"))
        let pin = browser.inspector.pin
        _ = pin.sendAction(pin.action, to: pin.target)
        #expect(pin.title == L10n.app("debug.unpin"))
        let pinned = try #require(pin.toolTip)
        #expect(pinned.contains("模型调用  #1"))
        #expect(pinned.contains("第 2 次发送"))
        L10n.preference = .english
        let translated = try #require(pin.toolTip)
        #expect(translated.contains("deepseek-flash   Model call  #1"))
        #expect(translated.contains("Send attempt 2"))
        #expect(browser.inspector.text.string.contains("−  " + translated))
        #expect(!browser.inspector.text.string.contains(pinned))
        L10n.preference = .simplifiedChinese
        #expect(pin.toolTip == pinned)
        browser.timeline.filter.stringValue = "RANM"
        browser.timeline.controlTextDidChange(.init(name: NSControl.textDidChangeNotification))
        #expect(browser.timeline.outline.numberOfRows == 2)
        // Reopening the run link on the same reply must reveal the first error despite old filters or the comparison tab.
        controller.present(runID: id)
        for _ in 0..<100 where browser.timeline.selected?.error["code"].text != "invalid_input" {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(browser.timeline.filter.stringValue.isEmpty)
        #expect(browser.timeline.selected?.error["code"].text == "invalid_input")
        #expect(tabs.selectedSegment == 0)
        #expect(browser.inspector.text.string.contains("RANM({10,10})"))
        L10n.preference = .english
        #expect(window.title == "Agent Debugger")
        #expect(tabs.label(forSegment: 1) == "Context")
        controller.close()
        #expect(!browser.watching)
        #expect(!browser.export.isEnabled)
        #expect(browser.timeline.run == nil)
        #expect(pin.title == L10n.app("debug.pin"))
        // A stale reply link cannot silently select another run. Opening from the menu must also clear the stale ID.
        controller.present(runID: UUID())
        for _ in 0..<100 where browser.footer.stringValue != L10n.app("debug.noLink") {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(browser.footer.stringValue == L10n.app("debug.noLink"))
        L10n.preference = .simplifiedChinese
        #expect(browser.footer.stringValue == L10n.app("debug.noLink"))
        #expect(browser.timeline.empty.stringValue == L10n.app("debug.noEvents"))
        #expect(browser.footer.toolTip == nil)
        #expect(browser.timeline.run == nil)
        controller.close()
        controller.present()
        for _ in 0..<100 where browser.timeline.run == nil { try await Task.sleep(for: .milliseconds(20)) }
        #expect(browser.timeline.run?.status == "rejected")
        controller.close()
        controller.present()
        for _ in 0..<100 where browser.timeline.run == nil { try await Task.sleep(for: .milliseconds(20)) }
        #expect(browser.timeline.selected?.error["code"].text == "invalid_input")
        #expect(try String(contentsOf: url, encoding: .utf8).hasPrefix(data))
    }

    @Test func deviceReportPreservesUnknownInputAndSoftkeySlots() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"device_step","stage":"verify","step":3,"status":"unknown","op":{"cmd":"PR1"},"error":{"code":"missing_receipt","inputSent":null},"before":{"stack":{"depth":0,"levels":[]}},"after":{"stack":null,"display":{"text":"LCD readback","softkeys":["EQ","","","","","CLEAR"]}},"printer":{"available":true,"bytes":2,"text":"42"}}
        """.utf8))
        let run = reader.snapshot()
        let event = try #require(run.events.first)
        let text = TraceReport.summary(event, run: run).lines.map(\.text).joined(separator: "\n")
        #expect(text.contains(L10n.app("debug.unconfirmed")))
        #expect(text.contains("F6 CLEAR"))
        #expect(text.contains("F2 "))
        #expect(text.contains("LCD readback"))
        #expect(text.contains("42"))
        #expect(text.contains(L10n.app("debug.emptyStack")))
        #expect(text.contains(L10n.app("debug.missing")))
    }
}
