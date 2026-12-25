import Foundation
import Mac50gL10n

// 展示内容与控件分离，复制、测试和窗口读取同一投影。缺失的现场不会回查当前计算器。
struct TraceReport {
    enum Style { case title, heading, body, code, muted, failure, added, image }
    struct Line {
        let style: Style
        let text: String
        var pages: [TraceManualPage] = []
    }
    var lines: [Line] = []

    mutating func add(_ style: Style, _ text: String?) {
        guard let text, !text.isEmpty else { return }
        lines.append(Line(style: style, text: text))
    }

    mutating func section(_ key: String, _ text: String?, style: Style = .body) {
        guard let text, !text.isEmpty else { return }
        add(.heading, L10n.app("debug.\(key)"))
        add(style, text)
    }

    mutating func fields(_ value: TraceValue, excluding: Set<String> = []) {
        let skip: Set<String> = ["at", "type", "runId", "sequence", "eventId", "parentId", "elapsedMs",
                                 "durationMs", "traceTexts", "traceImages"]
        let visible = value.fields.filter { !skip.contains($0.key) && !excluding.contains($0.key) }
        if !visible.isEmpty { add(.code, TraceValue.object(visible).formatted()) }
    }

    static func json(_ event: TraceEvent) -> Self {
        var report = Self()
        for value in [event.record, event.reply] where value.exists {
            report.add(.heading, value.type)
            report.add(.code, value.formatted())
        }
        return report
    }

    static func summary(_ event: TraceEvent, run: TraceRun) -> Self {
        var report = Self()
        let row = event.record
        report.add(.title, run.title(event))
        let time = row["at"].text?.split(separator: "T").last.map(String.init)
        report.add(.muted, [time, event.duration.map { TraceText.duration($0) }, TraceText.label(event.status)]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "   ·   "))
        if event.error.exists { report.problem(event.error) }
        if event.isFailure, let index = event.parent, run.events.indices.contains(index) {
            let tool = run.events[index]
            if tool.tool && tool.arguments.exists {
                report.add(.heading, L10n.app(tool.proposal.exists ? "debug.proposal" : "debug.args") + "   ·   " + tool.label)
                report.proposal(tool.arguments, failure: event.error["step"].int ?? row["step"].int)
                if tool.proposal.exists && tool.record["args"].fields.isEmpty && tool.proposal != tool.record["args"] {
                    report.add(.muted, L10n.app("debug.sanitized"))
                }
            }
        }
        if event.isFailure || event.type == "run_start" || event.type == "run_end" {
            let decisions = run.events.filter { $0.label == "sequence_rejected" }
            if let retry = decisions.first(where: { $0.id > event.id }), retry.status == "retry", event.isFailure {
                report.section("retry", retry.record["reason"].text)
            }
            let stop = decisions.last { $0.status != "retry" }?.record["reason"].text ?? run.end["reason"].text
            report.section("stop", stop, style: TraceRun.failed(run.status) ? .failure : .body)
        }
        switch event.type {
        case "run_start", "run_end":
            report.section("question", run.start["intent"].text)
            report.section("answer", run.end["result"]["answer"].text)
            report.section("run", run.stats, style: .code)
            report.fields(run.start, excluding: ["intent"])
            report.add(.muted, run.start["runId"].text)
            if event.type == "run_end" { report.fields(run.end["result"], excluding: ["answer"]) }
        case "session_context":
            report.history(row)
        case "model_request":
            let response = event.reply["response"]
            report.section("model", run.start["model"].text)
            let metrics = event.reply["modelMetrics"]
            if metrics.exists {
                report.add(.heading, L10n.app("debug.usage"))
                report.fields(metrics)
            }
            report.section("response", response["text"].text)
            for call in response["calls"].items {
                report.add(.heading, call["name"].text)
                report.proposal(call["arguments"])
            }
            if response.exists && response["calls"].items.isEmpty && !response["text"].exists { report.fields(response) }
            if !event.reply.exists { report.add(.muted, L10n.app("debug.pending")) }
        case "tool_start" where event.label == "search_hp50g_manual":
            report.section("question", event.arguments["query"].text)
            let context = run.events.first { $0.parent == event.id && $0.type == "manual_context" }
            report.manual(context?.record ?? event.result)
        case "manual_context":
            report.manual(row)
        case "tool_start":
            if event.arguments.exists {
                report.add(.heading, L10n.app(event.proposal.exists ? "debug.proposal" : "debug.args"))
                report.proposal(event.arguments, failure: event.error["step"].int)
            }
            if event.proposal.exists && event.proposal != row["args"] {
                if row["args"].fields.isEmpty { report.add(.muted, L10n.app("debug.sanitized")) }
                report.section("args", row["args"].formatted(), style: .code)
            }
            if event.result.exists {
                report.add(.heading, L10n.app("debug.result"))
                if event.result["executed"].exists {
                    report.add(.body, L10n.app("debug.steps") + "   \(event.result["executed"].display) / \(event.result["total"].display)")
                    for step in event.result["steps"].items {
                        report.add(.heading, L10n.app("debug.step", step["step"].display) + "    " + TraceText.op(step["op"]))
                        report.stack(step["stack"])
                    }
                    report.scene(event.result)
                    report.printer(event.result["printer"])
                } else { report.add(.code, event.result.formatted()) }
            }
        case "device_step" where event.label == "verify":
            report.add(.code, TraceText.op(row["op"]))
            report.fields(row, excluding: ["op", "before", "after", "printer", "error", "toolCallId"])
            for key in ["before", "after"] {
                report.add(.heading, L10n.app("debug.\(key)"))
                report.scene(row[key])
            }
            report.printer(row["printer"])
        case "model_context", "model_outbound", "agent_setup":
            report.request(row)
        default:
            if row["scene"].exists { report.scene(row["scene"]) }
            report.fields(row, excluding: ["scene", "error"])
        }
        return report
    }

    private mutating func problem(_ error: TraceValue) {
        let step = error["step"].int.map { L10n.app("debug.step", String($0)) }
        add(.failure, [error["code"].text, step].compactMap { $0 }.joined(separator: "  ·  "))
        add(.body, error["message"].text ?? error.text)
        if error.fields["inputSent"] != nil {
            let state = error["inputSent"].flag.map { $0 ? "yes" : "no" } ?? "unconfirmed"
            add(.muted, L10n.app("debug.sent") + "   " + L10n.app("debug.\(state)"))
        }
    }

    private mutating func proposal(_ value: TraceValue, failure: Int? = nil) {
        let steps = value["steps"].items
        guard !steps.isEmpty else { add(.code, value.formatted()); return }
        for (index, op) in steps.enumerated() {
            let number = index + 1
            add(number == failure ? .failure : .code, String(format: "%02d   ", number) + TraceText.op(op))
        }
    }

    private mutating func stack(_ value: TraceValue) {
        guard value.exists else { add(.muted, L10n.app("debug.stack") + "  ·  " + L10n.app("debug.missing")); return }
        if value["depth"].int == 0 { add(.code, L10n.app("debug.emptyStack")) }
        for level in value["levels"].items.reversed() {
            add(.code, "\(level["level"].display)   \(level["type"].display)   \(level["value"].text ?? "—")")
        }
    }

    private mutating func scene(_ value: TraceValue) {
        guard value.exists else { add(.muted, L10n.app("debug.missing")); return }
        if value["device"].exists { add(.muted, value["device"].display) }
        if value.fields["stack"] != nil { stack(value["stack"]) }
        if value["lcd"].exists { images(value["lcd"]) }
        section("lcd", value["display"]["text"].text, style: .code)
        let slots = value["display"]["softkeys"].items
        // 六个软键按槽位标出，空字符串也不能导致后面的 F 键错位。
        if !slots.isEmpty {
            add(.code, slots.enumerated().map { "F\($0 + 1) \($1.text ?? "—")" }.joined(separator: "  │  "))
        }
    }

    private mutating func printer(_ paper: TraceValue) {
        guard paper.exists else { return }
        add(.heading, L10n.app("debug.paper"))
        guard paper["available"].flag == true else { add(.muted, L10n.app("debug.unconfirmed")); return }
        add(.muted, L10n.app("debug.bytes", paper["bytes"].display))
        add(.code, paper["text"].text)
    }

    mutating func images(_ value: TraceValue) {
        if let ref = value["$image"].text { add(.image, ref); return }
        for child in value.items { images(child) }
        for key in value.fields.keys.sorted() { images(value[key]) }
    }

    private mutating func manual(_ value: TraceValue) {
        guard value.exists else { add(.muted, L10n.app("debug.missing")); return }
        fields(value, excluding: ["blocks", "figures", "parts", "query"])
        if value.type != "manual_context" { add(.muted, L10n.app("debug.legacy")) }
        for block in value["blocks"].items {
            let id = block["id"].text ?? ""
            let name = [id, block["titleZh"].text, block["titleEn"].text].compactMap { $0 }.joined(separator: "  ·  ")
            add(.heading, name)
            let source = "\(block["pdf"].display)  ·  \(block["startPage"].display)–\(block["endPage"].display)"
            lines.append(Line(style: .muted, text: source, pages: TraceManualPage.pages(block)))
            fields(block, excluding: ["id", "titleZh", "titleEn", "bodyZh", "bodyEn", "pdf", "startPage", "endPage", "original"])
            add(.body, block["bodyZh"].text)
            add(.body, block["bodyEn"].text)
            add(.code, block["original"].text)
            for figure in value["figures"].items where figure["blocks"].items.contains(.string(id)) {
                add(.muted, figure["pages"].items.compactMap(\.text).joined(separator: " · "))
                add(.failure, figure["issue"].text)
                images(figure)
            }
        }
        for part in value["parts"].items { add(.body, part["text"].text); images(part) }
    }

    private mutating func history(_ row: TraceValue) {
        add(.muted, L10n.app("debug.historyHint"))
        for key in ["client", "decisions", "kept"] where row[key].exists {
            add(.heading, L10n.app("debug.\(key)"))
            if row[key].items.isEmpty { add(.muted, "—") }
            for item in row[key].items {
                let role = item["role"].text ?? "—"
                if let text = item["content"].text {
                    add(.muted, role)
                    add(.body, text)
                    continue
                }
                let state = item["status"].text ?? item["reason"].text ?? "missing"
                let reason = switch state {
                case "kept": L10n.app("debug.keptMessage")
                case "empty": L10n.app("debug.emptyMessage")
                case "error", "stopped", "turn_limit", "message_limit", "total_limit", "leading_assistant":
                    L10n.app("debug.\(state)")
                default: state
                }
                let change = item["keptChars"].int.map { " → \($0)" } ?? ""
                let value = "#\(item["index"].display)   \(role)   \(item["chars"].display)\(change)   \(reason)"
                add(state == "kept" ? .code : .failure, value)
            }
        }
    }

    mutating func request(_ row: TraceValue) {
        if row["system"].exists { section("system", row["system"].text ?? row["system"].formatted()) }
        for (index, message) in row["messages"].items.enumerated() {
            add(.heading, "\(index + 1)   " + (message["role"].text ?? "—").uppercased())
            let content = message["content"]
            add(.body, content.text)
            for part in content.items {
                if let text = part["text"].text { add(.body, text) }
                else if ["image", "image_url"].contains(part.type) { images(part) }
                else { add(.code, part.formatted()); images(part) }
            }
            fields(message, excluding: ["role", "content"])
        }
        if row["tools"].exists { section("tools", row["tools"].formatted(), style: .code) }
        fields(row, excluding: ["system", "messages", "tools"])
    }

    static func context(_ event: TraceEvent, run: TraceRun) -> Self {
        var report = Self()
        let model = run.request(near: event)
        let calls = model.map { id in run.events.filter { $0.parent == id.id } } ?? []
        for item in run.events where item.type == "session_context" || item.label == "task_context" ||
            (item.label == "context_compression" && item.record["iteration"] == model?.record["iteration"]) {
            report.add(.heading, run.title(item))
            if item.type == "session_context" { report.history(item.record) } else { report.fields(item.record) }
        }
        if let model {
            report.add(.title, run.title(model))
            let outbound = calls.last { $0.type == "model_outbound" && $0.record["messages"].exists }
            if outbound == nil { report.add(.muted, L10n.app("debug.outboundMissing")) }
            let assembled = calls.last { $0.type == "model_context" }
            if let snapshot = outbound ?? assembled {
                report.add(.heading, run.title(snapshot))
                report.request(snapshot.record)
            } else {
                // v1 只在首轮保留工具表，不把首轮工具冒充为后续轮次可见的工具。
                if let setup = run.events.last(where: { $0.type == "agent_setup" && $0.id < model.id }) {
                    report.section("system", setup.record["system"].text)
                    if run.modelCalls.first?.id == model.id { report.section("tools", setup.record["tools"].formatted(), style: .code) }
                }
                report.add(.heading, L10n.app("debug.preAssembly"))
                report.request(model.record)
            }
        }
        if report.lines.isEmpty { report.add(.muted, L10n.app("debug.missing")) }
        return report
    }
}
