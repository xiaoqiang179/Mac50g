import AppKit
import Mac50gL10n
import Testing
@testable import Mac50gAIAssistant

@MainActor
struct TraceReportLanguageTests {
    private func read(_ records: String) -> TraceRun {
        var reader = TraceReader()
        reader.consume(Data(records.utf8))
        return reader.snapshot()
    }

    @Test func pairedReceiptChangesLanguageInPlaceAndKeepsTheRawDiagnostic() throws {
        _ = NSApplication.shared
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .simplifiedChinese
        let run = read("""
        {"type":"tool_start","id":"a","name":"execute_sequence","errorText":{"en":"earlier description"}}
        {"type":"tool_result","id":"a","name":"execute_sequence","result":{"status":"rejected","executed":0,"total":1,"error":{"code":"invalid_input","step":1,"inputSent":false,"message":"原始诊断"}},"errorText":{"en":"Invalid input for this step.","zh-Hans":"这一步的输入无效。"}}
        """)
        let event = try #require(run.events.first)
        #expect(run.events.count == 1)
        let original = TraceReport.json(event).lines
        let controller = AgentDebuggerWindowController(store: TraceStore())
        defer { controller.close() }
        _ = controller.browser.view
        let inspector = controller.browser.inspector
        inspector.show(event, in: run)
        #expect(inspector.text.string.contains("这一步的输入无效。"))
        L10n.preference = .english
        let summary = inspector.text.string
        #expect(summary.contains("Invalid input for this step."))
        #expect(summary.contains("invalid_input  ·  Step 1"))
        #expect(summary.contains("Not sent"))
        #expect(!summary.contains("earlier description"))
        #expect(!summary.contains("这一步的输入无效。"))
        #expect(!summary.contains("原始诊断"))
        #expect(TraceReport.json(event).lines == original)
        #expect(original.contains { $0.text.contains("原始诊断") && $0.text.contains("这一步的输入无效。") })
        let exported = String(decoding: try TraceExport.data(for: run), as: UTF8.self)
        #expect(exported.contains("invalid_input"))
        #expect(!exported.contains("Invalid input") && !exported.contains("原始诊断"))
    }

    @Test func stageDecisionAndUnpairedReceiptShowOnlyTheSelectedExplanation() {
        let previous = L10n.preference
        defer { L10n.preference = previous }
        let run = read("""
        {"type":"sequence_stage","stage":"schema","error":{"code":"invalid_input","message":"原始诊断"},"errorText":{"en":"Check the step.","zh-Hans":"请检查步骤。"}}
        {"type":"device_step","stage":"verify","error":{"code":"stack_mismatch","message":"原始诊断","inputSent":null},"errorText":{"en":"Check the step.","zh-Hans":"请检查步骤。"}}
        {"type":"agent_decision","stage":"sequence_rejected","error":{"code":"unsupported_command","message":"原始诊断"},"errorText":{"en":"Check the step.","zh-Hans":"请检查步骤。"}}
        {"type":"tool_result","name":"execute_sequence","result":{"error":{"code":"invalid_input","message":"原始诊断"}},"errorText":{"en":"Check the step.","zh-Hans":"请检查步骤。"}}
        """)
        #expect(run.events.count == 4)
        for preference in [LanguagePreference.english, .simplifiedChinese] {
            L10n.preference = preference
            for event in run.events {
                let lines = TraceReport.summary(event, run: run).lines.map(\.text)
                let selected = preference == .english ? "Check the step." : "请检查步骤。"
                #expect(lines.filter { $0 == selected }.count == 1)
                #expect(!lines.contains { $0.contains("errorText") || $0.contains("原始诊断") })
                #expect(TraceReport.json(event).lines.contains { $0.text.contains("原始诊断") })
            }
        }
    }

    @Test func legacySequenceFailuresKeepTheirCodesAndExternalErrorsKeepTheirWording() {
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .english
        let run = read("""
        {"type":"sequence_stage","stage":"schema","error":{"code":"invalid_input","message":"原始诊断"}}
        {"type":"tool_start","name":"execute_sequence","id":"x","errorText":{"en":"Recorded fallback"}}
        {"type":"tool_result","name":"execute_sequence","id":"x","result":{"error":{"code":"invalid_input","message":"原始诊断"}},"errorText":{"en":" "}}
        {"type":"model_request"}
        {"type":"model_error","error":{"code":"invalid_input","message":"原始诊断"},"errorText":{"en":"Ignore this"}}
        {"type":"tool_start","id":"y","name":"other"}
        {"type":"tool_result","name":"other","id":"y","error":{"code":"invalid_input","message":"原始诊断"}}
        """)
        let summaries = run.events.map { TraceReport.summary($0, run: run).lines.map(\.text) }
        #expect(summaries.count == 4)
        #expect(summaries.first?.contains("invalid_input") == true)
        #expect(summaries.first?.contains(L10n.app("debug.sequenceErrorInJSON")) == true)
        #expect(summaries.dropFirst().first?.contains("Recorded fallback") == true)
        for lines in summaries.prefix(2) { #expect(!lines.contains { $0.contains("原始诊断") }) }
        for lines in summaries.suffix(2) {
            #expect(lines.contains("原始诊断"))
            #expect(!lines.contains("Ignore this"))
        }
    }

    @Test func translatesOnlyExactSoftkeyMarkersAndKeepsSixPositions() {
        let previous = L10n.preference
        defer { L10n.preference = previous }
        let display = #"{"text":"LCD [空] [未识别]","softkeys":["EDIT","","[空]","[未识别]","A[空]","CLEAR"]}"#
        let run = read("""
        {"type":"device_step","stage":"verify","after":{"display":\(display)}}
        {"type":"tool_start","name":"read_calculator","id":"x"}
        {"type":"tool_result","name":"read_calculator","id":"x","result":{"display":\(display)}}
        {"type":"tool_result","name":"execute_sequence","result":{"executed":1,"total":1,"display":\(display)}}
        """)
        #expect(run.events.count == 3)
        for event in run.events {
            L10n.preference = .english
            let english = TraceReport.summary(event, run: run).lines.map(\.text)
            #expect(english.contains("F1 EDIT  │  F2 [empty]  │  F3 [empty]  │  F4 [unrecognized]  │  F5 A[空]  │  F6 CLEAR"))
            #expect(english.contains("LCD [空] [未识别]"))
            L10n.preference = .simplifiedChinese
            let chinese = TraceReport.summary(event, run: run).lines.map(\.text)
            #expect(chinese.contains("F1 EDIT  │  F2 [空]  │  F3 [空]  │  F4 [未识别]  │  F5 A[空]  │  F6 CLEAR"))
            #expect(chinese.contains("LCD [空] [未识别]"))
            #expect(!TraceReport.json(event).lines.contains { $0.text.contains("[empty]") })
        }
    }
}
