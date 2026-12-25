import Foundation
import Testing
import Mac50gL10n
@testable import Mac50gAIAssistant

struct TraceComparisonTests {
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
