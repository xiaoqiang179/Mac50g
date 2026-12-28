import Foundation
import Testing
import Mac50gL10n
@testable import Mac50gAIAssistant

struct TraceComparisonTests {
    @Test func responsesContextShowsToolOutputAndEffortWhileHidingReplay() throws {
        var reader = TraceReader()
        let items = [
            #"{"role":"user","content":[{"type":"input_text","text":"screen"}]}"#,
            #"{"type":"reasoning","encrypted_content":"private-data","content":[{"type":"reasoning_text","text":"private-text"}]}"#,
            #"{"type":"function_call","name":"read_calculator","call_id":"c1","arguments":"{}"}"#,
            #"{"type":"function_call_output","call_id":"c1","output":[{"type":"input_text","text":"stack value"},{"type":"input_image","image_url":{"$image":"lcd"}}]}"#
        ].joined(separator: ",")
        let input = """
        {"type":"model_request","eventId":1,"messages":[{"role":"user","content":"initial"}]}
        {"type":"model_context","parentId":1,"messages":[{"role":"user","content":"assembled"}]}
        {"type":"model_outbound","parentId":1,"attempt":1,"instructions":"device rules","input":[\(items)],"tools":[{"type":"function","name":"read_calculator"}],"store":false,"max_output_tokens":16384,"reasoning":{"effort":"medium","summary":"private-summary"},"reasoningEncryptedContent":"private-block","traceImages":{"lcd":"iVBORw0KGgo="}}
        {"type":"model_response","parentId":1,"modelMetrics":{"usage":{"inputTokens":50,"outputTokens":13,"reasoningTokens":8}}}
        """
        reader.consume(Data(input.utf8))
        let run = reader.snapshot()
        let call = try #require(run.modelCalls.first)
        let wire = try #require(run.baseline(near: call))
        #expect(wire.fields["input"].items.count == 4)
        #expect(wire.fields["store"].flag == false)
        #expect(wire.fields["max_output_tokens"].int == 16384)
        #expect(wire.fields["reasoning"]["effort"].text == "medium")
        #expect(wire.fields["usage"]["reasoningTokens"].int == 8)
        let context = TraceReport.context(call, run: run).lines
        let lines = context.map(\.text)
        #expect(lines.contains("device rules"))
        #expect(lines.contains("screen"))
        #expect(lines.contains("stack value"))
        #expect(lines.contains { $0.contains("read_calculator") })
        #expect(lines.contains { $0.contains("c1") })
        #expect(context.contains { $0.style == .image && $0.text == "lcd" })
        #expect(run.images["lcd"] != nil)
        #expect(!lines.contains(L10n.app("debug.outboundMissing")))
        let comparison = TraceReport.comparison(call, run: run, pinned: nil, mode: 2)
        #expect(comparison.lines.contains { $0.style == .added && $0.text.contains("stack value") })
        #expect(!run.events[2].record.formatted().contains("private-"))
        let export = String(decoding: try TraceExport.data(for: run), as: UTF8.self)
        #expect(!export.contains("private-") && !export.contains("stack value") && !export.contains("device rules"))
    }

    @Test func explicitTransportSelectionDoesNotSubstituteTheLastRetry() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"model_request","eventId":1,"messages":[{"content":"initial"}]}
        {"type":"model_context","parentId":1,"messages":[{"content":"local"}]}
        {"type":"model_outbound","parentId":1,"attempt":1,"messages":[{"content":"first attempt"}]}
        {"type":"model_outbound","parentId":1,"attempt":2,"messages":[{"content":"last attempt"}]}
        {"type":"model_outbound","parentId":1,"attempt":3,"issue":"body_unavailable"}
        """.utf8))
        let run = reader.snapshot()
        let first = run.events[2]
        let report = TraceReport.context(first, run: run).lines.map(\.text)
        #expect(report.contains("first attempt"))
        #expect(!report.contains("last attempt"))
        let comparison = TraceReport.comparison(first, run: run, pinned: nil, mode: 2)
        #expect(comparison.lines.contains { $0.text.contains("first attempt") })
        #expect(!comparison.lines.contains { $0.text.contains("last attempt") })
        #expect(run.baseline(near: first)?.eventID == first.id)
        #expect(run.baseline(near: run.events[4]) == nil)
        #expect(run.baseline(near: run.events[0]) == nil)
        let missing = TraceReport.context(run.events[4], run: run).lines.map(\.text)
        #expect(!missing.contains("last attempt"))
        #expect(missing.contains { $0.contains("body_unavailable") })
    }

    private func fixture() -> TraceRun {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"run_start","runId":"one","model":"synthetic"}
        {"type":"model_request","iteration":1,"messages":[{"role":"user","content":"question"}]}
        {"type":"model_context","messages":[{"role":"user","content":"question + handbook"}],"tools":[{"name":"one"}]}
        {"type":"model_outbound","messages":[{"role":"user","content":"wire one"}],"tools":[{"name":"one"}]}
        {"type":"model_response","iteration":1,"response":{"calls":[{"name":"execute_sequence","arguments":{"steps":[{"push":"A"}]}}]}}
        {"type":"model_request","iteration":2,"messages":[{"role":"user","content":"question"}]}
        {"type":"model_outbound","messages":[{"role":"user","content":"wire two"}],"tools":[{"name":"two"}]}
        {"type":"model_response","iteration":2,"response":{"calls":[{"name":"execute_sequence","arguments":{"steps":[{"cmd":"DUP"}]}}]}}
        """.utf8))
        return reader.snapshot()
    }

    @Test func previousAndPinnedComparisonsKeepToolAndMessageDifferences() throws {
        let run = fixture()
        let call = try #require(run.modelCalls.last)
        let first = try #require(run.modelCalls.first)
        let prior = TraceReport.comparison(call, run: run, pinned: nil, mode: 0)
        let pinned = TraceReport.comparison(call, run: run, pinned: run.baseline(near: first), mode: 0)
        #expect(pinned.lines.map(\.text) == prior.lines.map(\.text))
        #expect(prior.lines.contains { $0.style == .failure && $0.text.contains("wire one") })
        #expect(prior.lines.contains { $0.style == .added && $0.text.contains("wire two") })
        #expect(prior.lines.contains { $0.text == "tools[1].name" })
        #expect(prior.lines.contains { $0.text.contains("DUP") })
        #expect(!prior.lines.contains { $0.text.contains("handbook") })
    }

    @Test func attachmentAndTransportAreDifferentStages() throws {
        let run = fixture()
        let first = try #require(run.modelCalls.first)
        let assembly = TraceReport.comparison(first, run: run, pinned: nil, mode: 1)
        #expect(assembly.lines.contains { $0.text.contains("handbook") })
        #expect(!assembly.lines.contains { $0.text.contains("wire one") })
        let wire = TraceReport.comparison(first, run: run, pinned: nil, mode: 2)
        #expect(wire.lines.contains { $0.text.contains("wire one") })
        let missing = TraceReport.comparison(try #require(run.modelCalls.last), run: run, pinned: nil, mode: 2)
        #expect(missing.lines.first?.text == L10n.app("debug.noPair"))
    }
}
