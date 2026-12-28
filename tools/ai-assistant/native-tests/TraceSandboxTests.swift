import AppKit
import Mac50gL10n
import Testing
@testable import Mac50gAIAssistant

@MainActor
@Suite(.serialized)
struct TraceSandboxTests {
    private func run(_ rows: String) -> TraceRun {
        var reader = TraceReader()
        reader.consume(Data(rows.utf8))
        return reader.snapshot()
    }

    @Test func manualLookupNeedsNoDeviceAndHistoryCannotAdvanceTheLCD() throws {
        let manual = run("""
        {"type":"tool_start","id":"m","name":"search_manual","phase":"agent","iteration":1}
        {"type":"manual_context","toolCallId":"m","phase":"agent","iteration":1,"query":"private-topic","mode":"text"}
        {"type":"tool_result","id":"m","name":"search_manual","phase":"agent","iteration":1,"result":{"mode":"text"}}
        """)
        let lookup = try #require(manual.events.first)
        #expect(manual.sandbox.attempt == nil)
        #expect(manual.title(lookup) == TraceText.label("search_hp50g_manual"))
        #expect(TraceReport.summary(lookup, run: manual).lines.contains { $0.text == "private-topic" })
        let trace = run("""
        {"type":"sandbox_step","stage":"observe","role":"sandbox","attempt":1,"display":{"text":"prior"}}
        {"type":"tool_start","id":"r","name":"read_history"}
        {"type":"sandbox_step","toolCallId":"r","role":"sandbox","stage":"history","attempt":1,"status":"ok",\
        "from":7,"count":3,"total":9,"entries":["private-history"]}
        {"type":"tool_result","id":"r","name":"read_history","result":{"role":"sandbox","attempt":1,"status":"ok",\
        "from":7,"count":3,"total":9}}
        """)
        #expect(trace.sandbox.latest == 0)
        let event = try #require(trace.events.last)
        let detail = L10n.app("debug.sandbox.historyPage", "7", "3", "9")
        #expect(event.sandboxStage == "history")
        #expect(trace.subtitle(trace.events[1]).contains(detail))
        #expect(TraceReport.sandbox(event, run: trace).lines.contains { $0.text == detail })
        let safe = String(decoding: try TraceExport.data(for: trace), as: UTF8.self)
        #expect(safe.contains("read_history"))
        #expect(!safe.contains("private-history"))
        #expect(!safe.contains("\"total\""))
    }

    @Test func evaluationAndAlgebraicReadingsStayOnTheirOwnPrivateFrames() throws {
        let trace = run("""
        {"type":"sandbox_step","attempt":1,"role":"sandbox","stage":"program","evaluation":{"depth":0,"body":"14 2 * -","position":1},"status":"error","outcome":"romError"}
        {"type":"sandbox_step","attempt":1,"role":"sandbox","stage":"program","evaluation":{"depth":1,"body":"14 2 * 9 -","position":1},"status":"ok"}
        {"type":"sandbox_step","attempt":1,"role":"sandbox","stage":"run","algebraicValue":"23","status":"ok"}
        """)
        let rows = trace.events.map { TraceReport.summary($0, run: trace).lines.map(\.text) }
        try #require(rows.count == 3)
        #expect(rows[0].contains(L10n.app("debug.sandbox.evalDepth", "0")))
        #expect(rows[0].contains("14 2 * -"))
        #expect(rows[1].contains(L10n.app("debug.sandbox.evalDepth", "1")))
        #expect(rows[1].contains("14 2 * 9 -"))
        #expect(rows[2].contains(L10n.app("debug.sandbox.algValue")) && rows[2].contains("23"))
        let redacted = String(decoding: try TraceExport.data(for: trace), as: UTF8.self)
        #expect(!redacted.contains("14 2") && !redacted.contains("algebraicValue"))
    }

    @Test func foregroundCountsAndSandboxEvidenceStaySeparateAcrossRestores() throws {
        let trace = run("""
        {"type":"run_start","intent":"probe"}
        {"type":"device_step","stage":"baseline_read"}
        {"type":"tool_start","id":"x","name":"sandbox","iteration":1}
        {"type":"sandbox_step","eventId":6,"toolCallId":"x","iteration":1,"attempt":1,"role":"sandbox","stage":"program",\
        "status":"ok","outcome":"romError","receipt":"b4ad8f27b-1","operation":"enter","text":"« DUP »",\
        "instance":"test-instance","session":"old","revision":8,"requested":3,"submitted":2,"confirmed":[["leftShift","space"],\
        ["enter"]],"edges":[{"row":7,"mask":4,"pressed":true},{"row":1,"mask":1,"pressed":true},{"row":1,"mask":1,\
        "pressed":false},{"row":7,"mask":4,"pressed":false},{"row":0,"mask":1,"pressed":true},{"row":0,"mask":1,\
        "pressed":false}],"usage":{"keys":16,"paperBytes":4,"instructions":512},"image":{"type":"image",\
        "data":{"$image":"lcd"}},"display":{"kind":"error","text":"Invalid Syntax","modifiers":5,"focus":{"text":"focus"},\
        "softKeys":[{"key":"soft1","state":"labeled","label":"A"},{"key":"soft2","state":"blank"},{"key":"soft3",\
        "state":"unreadable"},{"key":"soft4","state":"absent"},{"key":"soft6","state":"labeled","label":"END"}]},\
        "stack":{"depth":2,"levels":[{"level":1,"type":"real","value":"73"},{"level":2,"type":"program","value":null}]},\
        "printer":{"bytes":4,"text":"tape","addedBytes":0}}
        {"type":"sandbox_step","toolCallId":"x","iteration":1,"attempt":1,"role":"sandbox","stage":"save","status":"ok","checkpoint":"cp1"}
        {"type":"sandbox_step","toolCallId":"x","iteration":1,"attempt":2,"role":"sandbox","stage":"restore","status":"ok","checkpoint":"cp1","receipt":"b4ad8f27b-2","session":"new","display":{"text":"restored"},"stack":null,"printer":{"bytes":0}}
        {"type":"sandbox_step","attempt":2,"role":"sandbox","stage":"finish","status":"verified","usage":{"keys":16}}
        {"type":"run_end","status":"ok","result":{"keys":[]}}
        """)
        try #require(trace.events.count == 8)
        let step = trace.events[3]
        #expect(trace.firstFailure == step.id)
        #expect(step.parent == 2)
        #expect(trace.sandbox.latest == 5)
        #expect(trace.sandbox.discarded(step))
        #expect(trace.sandbox.discarded(trace.events[4]))
        #expect(!trace.sandbox.discarded(trace.events[5]))
        #expect(trace.title(trace.events[1]).contains(L10n.app("debug.foreground")))
        #expect(trace.title(step).contains(L10n.app("debug.sandbox")))
        #expect(trace.subtitle(step).contains(L10n.app("debug.sandbox.discarded")))
        #expect(trace.stats.contains(L10n.app("debug.foregroundKeys", "0")))
        #expect(trace.stats.contains(L10n.app("debug.sandbox.presses", "3")))
        let report = TraceReport.summary(step, run: trace)
        #expect(report.lines.filter { $0.style == .keys }.map(\.text) == ["leftShift+space", "enter"])
        #expect(report.lines.filter { $0.style == .image }.map(\.text) == ["lcd"])
        let text = report.lines.map(\.text).joined(separator: "\n").replacingOccurrences(of: "\u{00a0}", with: " ")
        for token in ["b4ad8f27b-1", "« DUP »", "test-instance", "old", "Invalid Syntax", "alpha", "focus", "F1 A",
                      "F2 " + L10n.app("debug.emptySoftkey"), "F3 " + L10n.app("debug.unrecognizedSoftkey"),
                      "F4 " + L10n.app("debug.sandbox.absent"), "F5 —", "F6 END", "real   73", "program   —",
                      "tape", "↓7/4", "↑7/4", L10n.app("debug.sandbox.added", "0"),
                      L10n.app("debug.sandbox.actions", "3", "2", "2"), L10n.app("debug.sandbox.romError")] {
            #expect(text.contains(token), "Missing \(token)")
        }
        let restored = TraceReport.summary(trace.events[5], run: trace).lines.map(\.text)
        #expect(restored.contains(L10n.app("debug.missing")))
        #expect(restored.contains(L10n.app("debug.imageMissing")))
        #expect(!restored.contains(L10n.app("debug.emptyStack")))
        #expect(!restored.contains("tape"))
        #expect(TraceBranch.build(trace, filter: "DUP").first?.children.first?.event.id == step.id)
    }

    @Test func invalidRolesRejectedRestoresAndStaleFramesCannotTakeOverThePreview() throws {
        let trace = run("""
        {"type":"sandbox_step","role":"sandbox","stage":"start","attempt":1,"status":"ok","display":{"text":"original"}}
        {"type":"sandbox_step","role":"sandbox","stage":"restore","attempt":2,"status":"rejected","error":{"code":"bad_checkpoint"}}
        {"type":"sandbox_step","role":"foreground","stage":"run","attempt":3,"status":"ok","display":{"text":"private"}}
        """)
        try #require(trace.events.count == 3)
        #expect(trace.sandbox.latest == 0)
        #expect(trace.sandbox.presses == nil)
        #expect(!trace.sandbox.discarded(trace.events[0]))
        #expect(trace.subtitle(trace.events[1]).contains("bad_checkpoint"))
        #expect(!TraceReport.sandbox(trace.events[2], run: trace).lines.contains { $0.text.contains("private") })
        let restarted = run("""
        {"type":"sandbox_step","role":"sandbox","stage":"observe","attempt":1,"status":"ok","display":{"text":"old"}}
        {"type":"sandbox_step","role":"sandbox","stage":"restart","attempt":2,"status":"ok"}
        {"type":"sandbox_step","role":"sandbox","stage":"observe","attempt":1,"status":"ok","display":{"text":"late"}}
        """)
        #expect(restarted.sandbox.latest == 1)
        #expect(restarted.events.filter { restarted.sandbox.discarded($0) }.count == 2)
        let stopped = run("""
        {"type":"sandbox_step","role":"sandbox","stage":"start","attempt":1,"status":"ok","display":{"text":"old"}}
        {"type":"sandbox_step","role":"sandbox","stage":"run","attempt":1,"status":"interrupted","outcome":"stopped","stop":"instructions","stack":null}
        """)
        #expect(stopped.sandbox.latest == 1)
        #expect(stopped.subtitle(try #require(stopped.events.last)).contains(L10n.app("debug.sandbox.stop.instructions")))
    }

    @Test func citationsLinkOnlyToTheRecordedLocalEdition() throws {
        let guide = TraceManualPage.Book.guide
        let trace = run("""
        {"type":"tool_start","id":"m","name":"sandbox"}
        {"type":"manual_context","toolCallId":"m","mode":"reference","blocks":[{"id":"u-1","original":"excerpt","attached":true}]}
        {"type":"sandbox_step","toolCallId":"m","role":"sandbox","stage":"manual","attempt":1,"status":"ok","query":"program",\
        "references":[{"id":"u-1","bookId":"u","pdf":"\(guide.rawValue)","edition":"\(guide.digest)","startPage":61,\
        "endPage":62,"regionPages":[62]},{"id":"u-2","bookId":"u","pdf":"\(guide.rawValue)","edition":"unknown","startPage":63,\
        "endPage":64},{"id":"a-1","bookId":"a","pdf":"\(guide.rawValue)","edition":"\(guide.digest)","startPage":12,\
        "endPage":13}]}
        """)
        try #require(trace.events.count == 3)
        let context = TraceReport.sandbox(trace.events[1], run: trace)
        #expect(context.lines.contains { $0.text == L10n.app("debug.referenceMode") })
        #expect(context.lines.contains { $0.text == "excerpt" })
        let report = TraceReport.summary(trace.events[2], run: trace)
        #expect(report.lines.flatMap(\.pages).map(\.number) == [61, 62])
        #expect(report.lines.contains { $0.text == "program" })
        #expect(report.lines.contains { $0.text.contains("u-2") })
        #expect(report.lines.contains { $0.text == L10n.app("debug.sandbox.regions", "62") })
    }

    @Test func exportedSandboxStepsRetainOnlyClosedCategories() throws {
        let trace = run("""
        {"type":"sandbox_step","role":"sandbox","stage":"program","attempt":98,"iteration":99,"status":"interrupted",\
        "instance":"private-instance","session":"private-session","task":"private-task","receipt":"private-id",\
        "checkpoint":"private-checkpoint","text":"private-program","image":{"data":{"$image":"private-png"}},\
        "display":{"text":"private-screen"},"printer":{"text":"private-tape"},"stack":{"depth":1,\
        "levels":[{"value":"private-stack"}]},"references":[{"pdf":"private-manual"}],"confirmed":[["private-key"]],\
        "error":{"code":"private-error","message":"private-reason","inputSent":true},"token":"credential"}
        {"type":"sandbox_step","role":"sandbox","stage":"private-stage","status":"private-status","query":"private-query"}
        """)
        let record = try #require(trace.events.first?.record)
        #expect(!record["token"].exists)
        #expect(record["text"].text == "private-program")
        let data = try TraceExport.data(for: trace)
        let object = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let events = try #require(object["events"] as? [[String: Any]])
        try #require(events.count == 2)
        for entry in events { #expect(Set(entry.keys) == ["index", "type", "stage", "status"]) }
        #expect(events[0]["stage"] as? String == "program")
        #expect(events[0]["status"] as? String == "interrupted")
        #expect(events[1]["stage"] as? String == "other")
        #expect(events[1]["status"] as? String == "other")
        #expect(!String(decoding: data, as: UTF8.self).contains("private"))
    }

    @Test func latestLCDTracksAppendsUntilTheUserSelectsAnEarlierEvent() async throws {
        _ = NSApplication.shared
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .english
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appendingPathComponent("sandbox.jsonl")
        let bitmap = try #require(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 131, pixelsHigh: 80,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: 0, bitsPerPixel: 0))
        let png = try #require(bitmap.representation(using: .png, properties: [:])).base64EncodedString()
        let id = UUID()
        let initial = """
        {"type":"run_start","runId":"\(id.uuidString.lowercased())","startedAt":"2026-12-25T10:01:18.000Z","intent":"test"}
        {"type":"tool_start","id":"a","name":"sandbox"}
        {"type":"sandbox_step","toolCallId":"a","stage":"run","status":"ok","role":"sandbox","attempt":1,\
        "receipt":"b4ad8f27b-1","traceImages":{"screen":"\(png)"},"image":{"type":"image","data":{"$image":"screen"}},\
        "display":{"text":"original"},"confirmed":[["leftShift","space"]]}

        """
        let restored = """
        {"type":"sandbox_step","toolCallId":"a","stage":"restore","status":"ok","role":"sandbox","attempt":2,"receipt":"b4ad8f27b-2","image":{"type":"image","data":{"$image":"screen"}},"display":{"text":"restored"}}
        {"type":"sandbox_step","toolCallId":"a","stage":"manual","status":"ok","role":"sandbox","attempt":2,"query":"UserRPL"}

        """
        let next = """
        {"type":"sandbox_step","toolCallId":"a","stage":"observe","status":"ok","role":"sandbox","attempt":2,"receipt":"b4ad8f27b-3","image":{"type":"image","data":{"$image":"lost"}},"display":{"text":"next"}}

        """
        try Data(initial.utf8).write(to: file)
        let controller = AgentDebuggerWindowController(store: TraceStore(directory: directory))
        let browser = controller.browser
        let inspector = browser.inspector
        let timeline = browser.timeline
        defer { controller.close() }
        browser.start(runID: id)
        func waitForCount(_ count: Int) async throws {
            for _ in 0..<160 where timeline.run?.events.count != count { try await Task.sleep(for: .milliseconds(25)) }
            try #require(timeline.run?.events.count == count)
        }
        try await waitForCount(3)
        inspector.tabs.selectedSegment = 4
        #expect(inspector.tabs.sendAction(inspector.tabs.action, to: inspector.tabs.target))
        #expect(timeline.selected?.id == 2)
        #expect(inspector.tabs.label(forSegment: 4) == "Sandbox")
        L10n.preference = .simplifiedChinese
        #expect(inspector.tabs.label(forSegment: 4) == "沙箱")
        #expect(inspector.followLCD.title == "跟随最新沙箱屏幕")
        #expect(timeline.selected?.id == 2)
        #expect(inspector.followsSandbox && !inspector.followLCD.isHidden)
        #expect(inspector.text.string.contains("\u{fffc}"))
        let storage = try #require(inspector.text.textStorage)
        let chip = (storage.string as NSString).range(of: "leftShift+space")
        try #require(chip.location != NSNotFound)
        #expect(storage.attribute(.backgroundColor, at: chip.location, effectiveRange: nil) != nil)

        let handle = try FileHandle(forWritingTo: file)
        defer { try? handle.close() }
        _ = try handle.seekToEnd()
        try handle.write(contentsOf: Data(restored.utf8))
        try await waitForCount(5)
        #expect(timeline.selected?.id == 3)
        #expect(inspector.text.string.contains("restored"))
        #expect(inspector.text.string.contains("\u{fffc}"))
        let outline = timeline.outline
        let old = try #require((0..<outline.numberOfRows).first { (outline.item(atRow: $0) as? TraceBranch)?.event.id == 2 })
        outline.selectRowIndexes([old], byExtendingSelection: false)
        #expect(!inspector.followsSandbox)
        try handle.write(contentsOf: Data(next.utf8))
        try await waitForCount(6)
        #expect(timeline.selected?.id == 2)
        #expect(inspector.text.string.contains(L10n.app("debug.sandbox.discarded")))
        #expect(inspector.text.string.contains("original"))
        inspector.followLCD.state = .on
        #expect(inspector.followLCD.sendAction(inspector.followLCD.action, to: inspector.followLCD.target))
        #expect(timeline.selected?.id == 5)
        #expect(!inspector.text.string.contains("\u{fffc}"))
        #expect(inspector.text.string.contains(L10n.app("debug.imageMissing")))
        browser.stop()
        #expect(!browser.watching && inspector.text.string.isEmpty)
        #expect(try String(contentsOf: file, encoding: .utf8) == initial + restored + next)
    }

    // Optional visual check for a single isolated JSONL fixture. No personal log discovery or device connection.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["MAC50G_SANDBOX_TRACE"] != nil))
    func recordedSandboxPreview() async throws {
        _ = NSApplication.shared
        let environment = ProcessInfo.processInfo.environment
        let previous = L10n.preference
        defer { L10n.preference = previous }
        if environment["MAC50G_SANDBOX_PREVIEW_LANGUAGE"] == "zh-Hans" { L10n.preference = .simplifiedChinese }
        let path = try #require(environment["MAC50G_SANDBOX_TRACE"])
        let trace = run(try String(contentsOfFile: path, encoding: .utf8))
        let latest = try #require(trace.sandbox.latest)
        let exported = String(decoding: try TraceExport.data(for: trace), as: UTF8.self)
        for event in trace.events where event.isSandbox {
            for field in ["instance", "session", "conversation", "receipt"] {
                if let identity = event.record[field].text, identity.count >= 8 {
                    #expect(!exported.contains(identity))
                }
            }
        }
        for field in ["traceImages", "traceTexts", "confirmed", "softKeys", "references", "printer"] {
            #expect(!exported.contains("\"\(field)\""))
        }
        let inspector = TraceInspector()
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 590, height: 960),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.contentViewController = inspector
        window.setContentSize(NSSize(width: 590, height: 960))
        // The content view is transparent over the window chrome. Keep controls readable in a standalone PNG.
        func addBackdrop(to view: NSView) {
            let backdrop = NSBox(frame: view.bounds)
            backdrop.boxType = .custom
            backdrop.borderWidth = 0
            backdrop.fillColor = .windowBackgroundColor
            backdrop.autoresizingMask = [.width, .height]
            view.addSubview(backdrop, positioned: .below, relativeTo: nil)
        }
        addBackdrop(to: inspector.view)
        defer { window.orderOut(nil) }
        inspector.tabs.selectedSegment = 4
        func check(_ event: TraceEvent, name: String) throws {
            inspector.show(event, in: trace)
            #expect(inspector.text.string.contains(trace.title(event)))
            if event.record["image"].exists { #expect(inspector.text.string.contains("\u{fffc}")) }
            guard let directory = environment["MAC50G_SANDBOX_DUMPS"], !directory.isEmpty else { return }
            let output = URL(fileURLWithPath: directory, isDirectory: true)
            try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
            let view = inspector.view
            view.layoutSubtreeIfNeeded()
            window.display()
            try #require(view.bounds.height >= 720)
            let bitmap = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: bitmap)
            let data = try #require(bitmap.representation(using: .png, properties: [:]))
            try data.write(to: output.appendingPathComponent("sandbox-debugger-\(name).png"))
        }
        try check(trace.events[latest], name: "latest")
        inspector.followLCD.state = .off
        for name in ["run", "program", "manual", "restore"] {
            if let event = trace.events.last(where: { $0.isSandbox && $0.label == name }) { try check(event, name: name) }
        }
        if let event = trace.events.last(where: { trace.sandbox.discarded($0) && $0.record["image"].exists }) {
            try check(event, name: "discarded")
        }
        guard let id = trace.start["runId"].text.flatMap(UUID.init(uuidString:)),
              let directory = environment["MAC50G_SANDBOX_DUMPS"], !directory.isEmpty else { return }
        // Test the normal run selection and timeline using exactly this recording and no personal catalog.
        let files = FileManager.default
        let folder = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? files.removeItem(at: folder) }
        try files.copyItem(at: URL(fileURLWithPath: path), to: folder.appendingPathComponent("sandbox.jsonl"))
        let controller = AgentDebuggerWindowController(store: TraceStore(directory: folder))
        let browser = controller.browser
        let host = try #require(controller.window)
        defer { browser.stop(); controller.close() }
        host.setContentSize(NSSize(width: 1450, height: 930))
        browser.start(runID: id)
        for _ in 0..<180 where browser.timeline.run == nil { try await Task.sleep(for: .milliseconds(25)) }
        let active = try #require(browser.timeline.run)
        try #require(active.damaged == 0 && active.events.count == trace.events.count)
        let tabs = browser.inspector.tabs
        tabs.selectedSegment = 4
        try #require(tabs.sendAction(tabs.action, to: tabs.target))
        try #require(browser.timeline.selected?.id == latest)
        let view = browser.view
        addBackdrop(to: view)
        view.layoutSubtreeIfNeeded()
        host.display()
        let bitmap = try #require(view.bitmapImageRepForCachingDisplay(in: view.bounds))
        view.cacheDisplay(in: view.bounds, to: bitmap)
        let data = try #require(bitmap.representation(using: .png, properties: [:]))
        try data.write(to: URL(fileURLWithPath: directory).appendingPathComponent("sandbox-debugger-window.png"))
    }
}
