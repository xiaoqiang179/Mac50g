import Foundation
import Testing
@testable import Mac50gAIAssistant

struct TraceStoreTests {
    @Test func redactionPreservesLargeNumericTextAndFiltersUnlabeledSecrets() {
        let prefix = String(repeating: "矩阵 1 2 3 -4 ", count: 10_000)
        let value = prefix + "BeArEr sensitive1 SK-sensitive2"
        #expect(TraceDecoder.clean(value) == prefix + "[…] […]")
        #expect(TraceDecoder.clean("password=hidden\nresult 42") == "[…]\nresult 42")
        #expect(TraceDecoder.clean("Authorization: Basic hidden\n42") == "[…]\n42")
        #expect(TraceDecoder.clean("https://name:hidden@internal.invalid/record") == "[…]")
    }

    @Test func budgetBlockedRequestsRemainVisibleWithoutIncreasingUsage() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"run_start","intent":"request","agentBuild":"version-test"}
        {"type":"model_request","iteration":1}
        {"type":"model_response","iteration":1,"modelMetrics":{"usage":{"inputTokens":32,"outputTokens":7,"cachedInputTokens":20}}}
        {"type":"model_request","iteration":2}
        {"type":"model_error","iteration":2,"blocked":"budget","error":{"message":"insufficient budget"}}
        {"type":"run_end","status":"error","error":{"message":"stopped"}}
        """.utf8))
        let run = reader.snapshot()
        #expect(run.modelCalls.count == 2)
        #expect(run.countedCalls.count == 1)
        #expect(run.modelCalls.last?.status == "blocked")
        #expect(run.usage("cachedInputTokens") == 20)
        #expect(run.usage("reasoningTokens") == nil)
        let summary = TraceReport.summary(run.events[0], run: run).lines.map(\.text).joined(separator: "\n")
        #expect(summary.contains("version-test"))
        let export = try TraceExport.data(for: run)
        let diagnostic = try #require(try JSONSerialization.jsonObject(with: export) as? [String: Any])
        #expect(diagnostic["calls"] as? Int == 1)
        #expect(diagnostic["inputTokens"] as? Int == 32)
    }

    @Test func indexPreservesLongFinalResultsAndDistinguishesLocalRoutes() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = TraceStore(directory: dir)
        let large = String(repeating: "阵", count: 27_000)
        let input = """
        {"type":"run_start","runId":"test","executor":"sequence","intent":"\(large)"}
        {"type":"run_end","status":"ok","route":"recap","result":{"status":"rejected","answer":"\(large)"}}
        incomplete
        """
        try Data(input.utf8).write(to: dir.appendingPathComponent("long.jsonl"))
        try Data("""
        {"type":"run_start","runId":"old"}
        {"type":"run_end","status":"ok","route":"recap"}
        """.utf8).write(to: dir.appendingPathComponent("old.jsonl"))
        try Data().write(to: dir.appendingPathComponent("new.jsonl"))
        let entries = try await store.catalog()
        #expect(entries.count == 3)
        let summary = try #require(entries.first { $0.runID == "test" })
        #expect(summary.intent == large)
        #expect(summary.status == "rejected")
        #expect(summary.executor == "sequence")
        #expect(summary.route == "recap")
        #expect(entries.first { $0.runID == "old" }?.executor == "")
        #expect(try await store.read(summary).status == summary.status)
    }

    @Test func lateReceiptsCannotStealAnotherIterationsRequest() {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"tool_start","id":"x","name":"same","iteration":1}
        {"type":"tool_start","id":"x","name":"same","iteration":2}
        {"type":"tool_result","id":"x","name":"same","iteration":1,"result":{"status":"completed"}}
        {"type":"tool_result","id":"x","name":"same","iteration":2,"result":{"status":"unknown"}}
        {"type":"run_end","status":"ok","result":{"mismatch":true}}
        """.utf8))
        let run = reader.snapshot()
        #expect(run.events.map(\.status) == ["completed", "unknown", "mismatch"])
        #expect(run.firstFailure == 1)
        #expect(run.status == "mismatch")
        #expect(TraceRun.failed("insufficient"))
    }

    @Test func sensitiveJSONInsideLegacyStringsAndTextAttachmentsIsFiltered() throws {
        var decoder = TraceDecoder()
        let embedded = #"[{"headers":{"x":"hidden"},"replay":{"value":"hidden"},"reasoning_content":"hidden","keep":"ok","args":"{\"approvalToken\":\"hidden\",\"step\":3}"}]"#
        let data = try JSONSerialization.data(withJSONObject: [
            "type": "model_request", "messages": [["content": embedded]], "traceTexts": ["t": embedded],
            "text": ["$text": "t"], "arguments": #"   { "value": 3.00e5 }"#,
            "proxy-authorization": "Basic hidden", "error": """
            Authorization: Basic hidden
            Cookie: foo=1; key=hidden
            API key: "hidden with spaces"
            Reasoning_content: something hidden
            keep this
            """
        ])
        let decoded = decoder.decode(data)
        let value = try #require(decoded)
        #expect(!value.formatted().contains("hidden"))
        #expect(value["text"].text == value["messages"].items.first?["content"].text)
        #expect(value["text"].display.contains("step"))
        #expect(value["text"].display.contains("ok"))
        #expect(value["arguments"].text == #"   { "value": 3.00e5 }"#)
        #expect(value["error"].display.hasSuffix("keep this"))
    }

    @Test func legacyRejectionsPreserveBothProposalsAndSeparateTheHostStatus() throws {
        // Legacy parse failures emitted empty arguments. The model event still holds the original proposal.
        let input = """
        {"type":"run_start","runId":"legacy"}
        {"type":"model_request","phase":"agent","iteration":1}
        {"type":"model_response","phase":"agent","iteration":1,"modelMetrics":{"usage":{"inputTokens":4531,"outputTokens":3460}},"response":{"calls":[{"name":"execute_sequence","id":"x","arguments":{"steps":[{"push":"'RANM({10,10})'"}]}}]}}
        {"type":"tool_start","iteration":1,"id":"x","name":"execute_sequence","args":{}}
        {"type":"tool_result","iteration":1,"id":"x","name":"execute_sequence","result":{"status":"rejected","executed":0,"error":{"step":1,"code":"invalid_input","inputSent":false}}}
        {"type":"model_request","phase":"agent","iteration":2}
        {"type":"model_response","phase":"agent","iteration":2,"modelMetrics":{"usage":{"inputTokens":8066,"outputTokens":360}},"response":{"calls":[{"name":"execute_sequence","id":"x","arguments":{"steps":[{"push":"{10,10}"},{"push":"'RANM'"}]}}]}}
        {"type":"tool_start","iteration":2,"id":"x","name":"execute_sequence","args":{}}
        {"type":"tool_result","iteration":2,"id":"x","name":"execute_sequence","result":{"status":"rejected","executed":0,"error":{"step":2,"code":"unsupported_object","inputSent":false}}}
        {"type":"run_end","status":"ok","result":{"status":"rejected","keys":[]}}
        """
        var reader = TraceReader()
        reader.consume(Data(input.utf8))
        let run = reader.snapshot()
        #expect(run.status == "rejected")
        #expect(run.keyCount == 0)
        #expect(run.firstFailure == 2)
        #expect(run.events[2].arguments["steps"].items.first?["push"].text == "'RANM({10,10})'")
        #expect(run.events[4].arguments["steps"].items.last?["push"].text == "'RANM'")
        #expect(run.events[2].error["inputSent"].flag == false)
        #expect(run.events[4].error["step"].int == 2)
        #expect(run.modelCalls.count == 2)
        #expect(run.usage("inputTokens") == 12_597)
        #expect(run.usage("outputTokens") == 3_820)
        #expect(run.usage("reasoningTokens") == nil)
    }

    @Test func damagedRowsPartialWritesReferencesAndRedaction() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"run_start","eventId":1,"reasoning":"hidden","apiKey":"hidden","replay":{"signature":"hidden"}}
        corrupt
        {"type":"model_request","eventId":2,"traceTexts":{"t1":"原始资料"}}
        {"type":"model_context","parentId":2,"system":{"$text":"t1"},"error":"Bearer hidden"}
        {"type":"new_event","unknown":true}
        {"type":"run_
        """.utf8))
        let run = reader.snapshot()
        #expect(run.partial)
        #expect(run.damaged == 1)
        #expect(run.keyCount == nil)
        #expect(run.status == "incomplete")
        #expect(run.events[2].parent == 1)
        #expect(run.events[2].record["system"].text == "原始资料")
        #expect(run.events[3].record["unknown"].flag == true)
        #expect(!run.events.map { $0.record.formatted() }.joined().contains("hidden"))
        reader.consume(Data("end\",\"status\":\"ok\",\"result\":{\"status\":\"unknown\"}}\n".utf8))
        let finished = reader.snapshot()
        #expect(!finished.partial)
        #expect(finished.status == "unknown")
        #expect(finished.events.count == 5)
    }

    @Test func appendsTruncationAndSymlinksAreIsolated() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let store = TraceStore(directory: dir)
        #expect(try await store.catalog().isEmpty)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let url = dir.appendingPathComponent("history.jsonl")
        try Data("{\"type\":\"run_start\",\"runId\":\"first\",\"intent\":\"题目\"}\n".utf8).write(to: url)
        try FileManager.default.createSymbolicLink(at: dir.appendingPathComponent("link.jsonl"), withDestinationURL: url)
        let index = try await store.catalog()
        #expect(index.count == 1)
        let entry = try #require(index.first)
        #expect(entry.intent == "题目")
        #expect(try await store.read(entry).events.count == 1)
        let handle = try FileHandle(forWritingTo: url)
        _ = try handle.seekToEnd()
        try handle.write(contentsOf: Data("{\"type\":\"run_end\",\"status\":\"ok\",\"result\":{\"status\":\"verified\"}}\n".utf8))
        try handle.close()
        let newList = try await store.catalog()
        let updated = try #require(newList.first)
        #expect(updated.status == "verified")
        #expect(try await store.read(updated).events.count == 2)
        try Data("{\"type\":\"run_start\",\"runId\":\"second\"}\n".utf8).write(to: url, options: .atomic)
        let replacedList = try await store.catalog()
        let replaced = try #require(replacedList.first)
        #expect(try await store.read(replaced).start["runId"].text == "second")
        #expect(try await store.read(replaced).events.count == 1)
    }
}
