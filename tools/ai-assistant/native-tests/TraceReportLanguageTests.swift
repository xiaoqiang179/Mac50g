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

    @Test func interruptedRunShowsTheSelectedReasonOnceAndKeepsTheRecordedAnswer() throws {
        _ = NSApplication.shared
        let previous = L10n.preference
        defer { L10n.preference = previous }
        let en = "The host accepted only part of the key sequence."
        let zh = "宿主只接收了部分按键"
        let pair = #"{"en":"\#(en)","zh-Hans":"\#(zh)"}"#
        let run = read("""
        {"type":"run_start","eventId":1,"executor":"sequence"}
        {"type":"tool_start","eventId":2,"parentId":1,"phase":"agent","iteration":1,"id":"a","name":"execute_sequence","args":{"steps":[{"push":"2"}]}}
        {"type":"device_step","eventId":3,"parentId":2,"phase":"agent","iteration":1,"toolCallId":"a","stage":"receipt","status":"error","step":1,"accepted":["two"],"inputSent":true,"error":{"code":"partial_press","inputSent":true,"message":"\(en)"},"errorText":\(pair)}
        {"type":"device_step","eventId":4,"parentId":2,"phase":"agent","iteration":1,"toolCallId":"a","stage":"verify","status":"interrupted","step":1,"inputSent":true,"error":{"code":"partial_press","step":1,"inputSent":true,"message":"\(en)"},"errorText":\(pair)}
        {"type":"tool_result","eventId":5,"parentId":2,"phase":"agent","iteration":1,"id":"a","name":"execute_sequence","error":"\(zh)","errorText":\(pair),"result":{"status":"interrupted","executed":0,"total":1,"steps":[{"step":1,"op":{"push":"2"},"stack":null}],"stack":null,"display":null,"printer":null,"error":{"code":"partial_press","step":1,"inputSent":true,"message":"\(zh)"}}}
        {"type":"agent_decision","eventId":6,"stage":"finish","status":"partial","reason":"\(zh)","reasonText":\(pair)}
        {"type":"run_end","eventId":7,"status":"ok","route":"sequence","result":{"status":"partial","answer":"\(zh)","keys":["two"]}}
        """)
        let call = try #require(run.events.first { $0.tool })
        let finish = try #require(run.events.first { $0.label == "finish" })
        #expect(call.error["code"].text == "partial_press")
        let controller = AgentDebuggerWindowController(store: TraceStore())
        defer { controller.close() }
        _ = controller.browser.view
        let inspector = controller.browser.inspector
        inspector.show(call, in: run)
        for preference in [LanguagePreference.simplifiedChinese, .english] {
            L10n.preference = preference
            let selected = preference == .english ? en : zh
            let other = preference == .english ? zh : en
            #expect(run.subtitle(finish) == selected)
            #expect(inspector.text.string.contains(selected))
            #expect(!inspector.text.string.contains(other))
            for event in run.events {
                let lines = TraceReport.summary(event, run: run).lines.map(\.text)
                #expect(lines.filter { $0 == selected }.count == 1)
                #expect(!lines.contains { $0.contains("reasonText") || $0.contains("errorText") })
                if event.type == "run_start" || event.type == "run_end" {
                    #expect(lines.contains(zh))
                } else {
                    #expect(!lines.contains { $0.contains(other) })
                }
            }
        }
        #expect(TraceReport.json(finish).lines.contains { $0.text.contains(zh) && $0.text.contains(en) })
        #expect(call.error["message"].text == zh)
    }

    @Test func translatedLocalReasonsLeaveLegacyAndProviderReasonsIntact() {
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .english
        let run = read("""
        {"type":"sequence_stage","stage":"preflight","status":"rejected","confirmedPrefix":0,"inputSent":false,"step":1,"error":{"code":"invalid_input","step":1,"inputSent":false,"message":"检查未通过"},"errorText":{"en":"Preflight failed.","zh-Hans":"检查未通过"}}
        {"type":"agent_decision","stage":"finish_task","reason":"结果不符","reasonText":{"en":"Result mismatch.","zh-Hans":"结果不符"},"claim":{"answer":"原始答复"}}
        {"type":"agent_decision","stage":"finish","reason":"历史原因","reasonText":{"en":" "}}
        {"type":"model_error","reason":"服务端原文","reasonText":{"en":"Ignore this"}}
        """)
        #expect(run.events.map { run.subtitle($0) } == ["invalid_input", "Result mismatch.", "历史原因", "服务端原文"])
        let summaries = run.events.map { TraceReport.summary($0, run: run).lines.map(\.text).joined(separator: "\n") }
        #expect(summaries.contains { $0.contains("Preflight failed.") && !$0.contains("检查未通过") })
        #expect(summaries.contains { $0.contains("Result mismatch.") && $0.contains("原始答复") && !$0.contains("结果不符") })
        #expect(summaries.contains { $0.contains("历史原因") })
        #expect(summaries.contains { $0.contains("服务端原文") && !$0.contains("Ignore this") })
    }

    @Test func wakeReceiptsStaySeparateFromUnsentTaskKeys() throws {
        let previous = L10n.preference
        defer { L10n.preference = previous }
        let stage = read("""
        {"type":"sequence_stage","stage":"wake_send","phase":"agent","status":"error","accepted":null,"inputSent":null,"error":{"code":"invalid_receipt","inputSent":null,"message":"Invalid receipt."},"errorText":{"en":"Invalid receipt.","zh-Hans":"回执无效。"}}
        """)
        let wakeEvent = try #require(stage.events.first)
        L10n.preference = .english
        let wakeLines = TraceReport.summary(wakeEvent, run: stage).lines.map(\.text)
        #expect(wakeLines.contains("ON  ·  Unconfirmed"))
        #expect(!wakeLines.contains { $0.contains("execute_sequence") })
        for (wake, code, state) in [("sent", "wake_mismatch", "yes"), ("unknown", "wake_unknown", "unconfirmed")] {
            let run = read("""
            {"type":"tool_start","id":"a","name":"execute_sequence"}
            {"type":"tool_result","id":"a","name":"execute_sequence","error":"开机核验失败","errorText":{"en":"Wake check failed.","zh-Hans":"开机核验失败"},"result":{"status":"rejected","executed":0,"total":1,"steps":[],"stack":null,"display":null,"printer":null,"error":{"code":"\(code)","step":null,"inputSent":false,"wake":"\(wake)","message":"开机核验失败"}}}
            """)
            let call = try #require(run.events.first)
            for preference in [LanguagePreference.english, .simplifiedChinese] {
                L10n.preference = preference
                let lines = TraceReport.summary(call, run: run).lines.map(\.text)
                #expect(lines.contains("ON  ·  " + L10n.app("debug.\(state)")))
                #expect(lines.contains("execute_sequence  ·  " + L10n.app("debug.no")))
                #expect(!lines.contains(L10n.app("debug.sent") + "   " + L10n.app("debug.no")))
            }
            #expect(call.error["inputSent"].flag == false)
            #expect(call.error["wake"].text == wake)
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
