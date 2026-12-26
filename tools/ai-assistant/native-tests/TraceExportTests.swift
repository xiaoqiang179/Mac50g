import Foundation
import Mac50gL10n
import Testing
@testable import Mac50gAIAssistant

struct TraceExportTests {
    @Test func confirmationSourcesStayBoundToHostDecisions() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"confirmation_result","status":"approved","reason":"automatic","id":"private-id","durationMs":7}
        {"type":"confirmation_result","status":"approved","reason":"user"}
        {"type":"confirmation_result","status":"declined","reason":"user"}
        {"type":"confirmation_result","status":"approved"}
        {"type":"confirmation_result","status":"declined","reason":"automatic"}
        {"type":"confirmation_result","status":"approved","reason":"private-text"}
        {"type":"agent_decision","status":"approved","reason":"automatic"}
        """.utf8))
        let run = reader.snapshot()
        let subtitles = run.events.map { run.subtitle($0) }
        try #require(subtitles.count == 7)
        #expect(subtitles[0] == L10n.app("debug.approvedAutomatically") + "  ·  7 ms")
        #expect(subtitles[1] == L10n.app("debug.approvedManually"))
        #expect(subtitles[2] == TraceText.label("declined"))
        #expect(subtitles[3] == TraceText.label("approved"))
        #expect(subtitles[4] == TraceText.label("declined"))
        let data = try TraceExport.data(for: run)
        #expect(!String(decoding: data, as: UTF8.self).contains("private-"))
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let events = try #require(json["events"] as? [[String: Any]])
        let reasons = events.map { $0["reason"] as? String }
        #expect(reasons == ["automatic", "user", "user", nil, "other", "other", "other"])
    }

    @Test func reviewExportKeepsOnlyTheKnownCompletionAndStage() throws {
        for state in ["complete", "partial", "uncertain", "private-value"] {
            var reader = TraceReader()
            reader.consume(Data("""
            {"type":"agent_decision","stage":"supplement","status":"pending","claim":{"answer":"private-claim"}}
            {"type":"run_end","result":{"verified":true,"completion":"\(state)","answer":"private-answer","checks":[{"finding":"private-finding"}]}}
            """.utf8))
            let data = try TraceExport.data(for: reader.snapshot())
            #expect(!String(decoding: data, as: UTF8.self).contains("private-"))
            let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
            #expect(json["completion"] as? String == TraceCompletion(rawValue: state)?.rawValue)
            let events = try #require(json["events"] as? [[String: Any]])
            #expect(events[0]["stage"] as? String == "supplement")
            #expect(TraceText.label("supplement") != "supplement")
        }
    }

    @Test func onlyRecognizedDiagnosticsSurviveExport() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"run_start","runId":"private-id","intent":"private-question","model":"private-model","executor":"sequence"}
        {"type":"model_request","iteration":1,"messages":[{"content":"private-prompt"}],"tools":["private-tool"]}
        {"type":"model_response","iteration":1,"response":{"text":"private-text"},"modelMetrics":{"transportRetries":2,"usage":{"inputTokens":15,"outputTokens":9,"other":"private-metric"}}}
        {"type":"tool_start","name":"execute_sequence","id":"private-id","args":{"steps":[{"push":"private-number"}]}}
        {"type":"device_step","stage":"receipt","status":"error","step":1,"inputSent":null,"accepted":["private-key"],"error":{"code":"receipt_lost","message":"private-detail"}}
        {"type":"tool_result","name":"execute_sequence","id":"private-id","result":{"status":"unknown","error":{"code":"private-provider","inputSent":null},"printer":{"text":"private-paper"}}}
        {"type":"private-new-event","stage":"private-stage","iteration":"private-number","status":"private-status","traceImages":{"i":"private-image"}}
        {"type":"run_end","durationMs":72,"result":{"status":"unknown","answer":"private-answer","keys":["private-key"]}}
        """.utf8))
        let run = reader.snapshot()
        let data = try TraceExport.data(for: run)
        #expect(!String(decoding: data, as: UTF8.self).contains("private"))
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let events = try #require(json["events"] as? [[String: Any]])
        #expect(json["firstFailure"] as? Int == 4)
        #expect(json["keys"] as? Int == 1)
        #expect(json["outputTokens"] as? Int == 9)
        #expect(events[1]["transportRetries"] as? Int == 2)
        #expect(events[2]["error"] as? String == "other")
        #expect(events[3]["inputSent"] is NSNull)
        #expect(events[3]["error"] as? String == "receipt_lost")
        #expect(events[4]["type"] as? String == "other")
    }

    @Test func missingCountsStayMissingAndZeroStaysZero() throws {
        var reader = TraceReader()
        reader.consume(Data("""
        {"type":"model_request"}
        {"type":"tool_result","result":{"status":"rejected","error":{"inputSent":false}}}
        {"type":"run_end","result":{"keys":[]}}
        """.utf8))
        let data = try TraceExport.data(for: reader.snapshot())
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(json["keys"] as? Int == 0)
        #expect(json["inputTokens"] == nil)
        let events = try #require(json["events"] as? [[String: Any]])
        #expect(events[1]["inputSent"] as? Bool == false)
        #expect(events[0]["inputSent"] == nil)
    }
}
