import Foundation
import Mac50gL10n

private extension TraceEvent {
    var isSequenceTool: Bool { label == "execute_sequence" || label == "read_calculator" }

    var sequenceProblem: String? {
        switch type {
        case "sequence_stage", "device_step": break
        case "tool_start", "tool_result": guard isSequenceTool else { return nil }
        case "agent_decision":
            guard label == "sequence_rejected" || label == "supplement" || record["errorText"].exists else { return nil }
        default: return nil
        }
        // Paired tools keep the receipt on the reply. Never translate model or provider text by matching its wording.
        if let text = TraceText.translation(reply["errorText"]) ?? TraceText.translation(record["errorText"]) { return text }
        guard error["code"].text != nil else { return nil }
        return L10n.app(error["message"].text == nil ? "debug.sequenceError" : "debug.sequenceErrorInJSON")
    }
}

// Copying, tests, and the window share one presentation independent of controls. Never query the live calculator for gaps.
struct TraceReport {
    enum Style { case title, heading, body, code, muted, failure, added, image, keys }
    struct Line: Equatable {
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
                                 "durationMs", "traceTexts", "traceImages", "errorText"]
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
        if event.type == "sandbox_step" { return .sandbox(event, run: run) }
        var report = Self()
        let row = event.record
        report.add(.title, run.title(event))
        let time = row["at"].text?.split(separator: "T").last.map(String.init)
        report.add(.muted, [time, event.duration.map { TraceText.duration($0) }, TraceText.label(event.status)]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "   ·   "))
        let explanation = event.error.exists ? event.sequenceProblem : nil
        if event.error.exists { report.problem(event, explanation: explanation) }
        let reason = TraceText.localizedReason(event.reply) ?? TraceText.localizedReason(row)
        let answer = event.type == "run_start" || event.type == "run_end" ? run.end["result"]["answer"].text : nil
        var summarized: Set<String> = ["error", "reasonText"]
        if let reason {
            summarized.insert("reason")
            if reason != explanation && reason != answer { report.add(.body, reason) }
        }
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
                report.section("retry", TraceText.reason(retry.record))
            }
            let stop = decisions.last { $0.status != "retry" }.flatMap { TraceText.reason($0.record) }
                ?? TraceText.reason(run.end)
                ?? (TraceRun.failed(run.status) ? run.events.last { $0.label == "finish" }.flatMap { TraceText.reason($0.record) } : nil)
            // An interrupted step can itself be the reason the run stopped. Show that explanation once.
            if stop != explanation && stop != reason && stop != answer {
                report.section("stop", stop, style: TraceRun.failed(run.status) ? .failure : .body)
            }
        }
        switch event.type {
        case "run_start", "run_end":
            report.section("question", run.start["intent"].text)
            let heading = run.answerDelivered.map { $0 ? "modelAnswer" : "runMessage" } ?? "answer"
            report.section(heading, answer)
            report.section("run", run.stats, style: .code)
            if run.completion != nil { report.checks(run.end["result"]["checks"].items) }
            report.section("route", [run.start["executor"].text, run.end["route"].text].compactMap { $0 }.joined(separator: "   →   "))
            report.section("agentBuild", run.start["agentBuild"].text, style: .code)
            report.statistics(run)
            report.fields(run.start, excluding: ["intent", "executor", "agentBuild"])
            report.add(.muted, run.start["runId"].text)
            if event.type == "run_end" {
                report.fields(run.end["result"], excluding: ["answer", "answerDelivered", "completion", "checks"])
            }
        case "session_context":
            report.history(row)
        case "model_request":
            let response = event.reply["response"]
            report.section("model", run.start["model"].text)
            let outbound = run.events.filter { $0.parent == event.id && $0.type == "model_outbound" }
            report.section("requestStage", event.budgetBlocked ? L10n.app("debug.reason_budget") :
                outbound.isEmpty ? L10n.app("debug.outboundMissing") : L10n.app("debug.requestCount", String(outbound.count)))
            report.metrics(event)
            report.section("response", response["text"].text)
            for call in response["calls"].items {
                report.add(.heading, call["name"].text)
                report.proposal(call["arguments"])
            }
            if response.exists && response["calls"].items.isEmpty && !response["text"].exists { report.fields(response) }
            if !event.reply.exists { report.add(.muted, L10n.app("debug.pending")) }
        case "tool_start" where event.manualLookup:
            let context = run.events.first { $0.parent == event.id && $0.type == "manual_context" }
            report.manual(context?.record ?? event.result, query: event.arguments["query"].text)
        case "tool_start" where event.label == "read_history":
            report.add(.body, event.historyPage)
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
            report.toolResult(event)
        case "tool_result" where event.isSequenceTool:
            // An incomplete log may lack the matching tool start. Use the same summary for its surviving receipt.
            report.fields(row, excluding: summarized.union(["result"]))
            report.toolResult(event)
        case "device_step" where event.label == "verify":
            report.add(.code, TraceText.op(row["op"]))
            report.fields(row, excluding: summarized.union(["op", "before", "after", "printer", "toolCallId"]))
            for key in ["before", "after"] {
                report.add(.heading, L10n.app("debug.\(key)"))
                report.scene(row[key])
            }
            report.printer(row["printer"])
        case "model_context", "model_outbound", "agent_setup":
            report.request(row)
        default:
            if row["scene"].exists { report.scene(row["scene"]) }
            report.fields(row, excluding: summarized.union(["scene"]))
        }
        return report
    }

    private mutating func checks(_ rows: [TraceValue]) {
        guard !rows.isEmpty else { return }
        add(.heading, L10n.app("debug.requirementChecks"))
        for row in rows {
            guard let status = row["status"].text, ["met", "missing", "uncertain"].contains(status),
                  let requirement = row["requirement"].text, let finding = row["finding"].text else { continue }
            // Treat model citation IDs as text only. Avoid device access and external resources.
            add(.body, L10n.app("debug.check_\(status)") + "  ·  " + requirement)
            add(.body, finding)
            let refs = row["evidence"].items.compactMap(\.text)
            if !refs.isEmpty { add(.muted, L10n.app("debug.evidenceRefs", refs.joined(separator: "  ·  "))) }
        }
    }

    private mutating func statistics(_ run: TraceRun) {
        let tools = run.events.filter(\.tool)
        let errors = run.events.filter { ($0.tool || $0.modelCall || $0.isSandbox) && $0.isFailure }
        if !errors.isEmpty {
            add(.heading, L10n.app("debug.failureList"))
            for event in errors {
                if event.isSandbox {
                    add(.failure, run.title(event) + "   ·   " + run.subtitle(event))
                    continue
                }
                let index = event.record["iteration"].int.map { "#\($0)" }
                let step = event.error["step"].int.map { L10n.app("debug.step", String($0)) }
                add(.failure, [index, run.title(event), step, event.error["code"].text ?? TraceText.label(event.status)]
                    .compactMap { $0 }.joined(separator: "   ·   "))
            }
        }
        let calls = run.modelCalls
        if !calls.isEmpty {
            add(.heading, L10n.app("debug.usageBreakdown"))
            for event in calls { add(.code, run.title(event) + "    " + run.subtitle(event)) }
            if calls.contains(where: \.budgetBlocked) { add(.muted, L10n.app("debug.onlyAttempts")) }
            let totals = [("cached", "cachedInputTokens"), ("reasoning", "reasoningTokens")].map {
                L10n.app("debug.\($0.0)") + "   " + TraceText.count(run.usage($0.1))
            }
            // Usage receipts lack billing details. Never infer cost from cache hits without rates and an itemized bill.
            add(.muted, (totals + [L10n.app("debug.billed") + "   " + L10n.app("debug.missing")]).joined(separator: "    ·    "))
        }
        let mcp = run.events.filter { $0.type == "mcp_call" }
        let sent = run.events.filter { $0.type == "device_step" && $0.label == "send" }
        var lines = [L10n.app("debug.toolCount", String(tools.count))]
        if !mcp.isEmpty { lines.append(L10n.app("debug.mcpCount", String(mcp.count))) }
        if !sent.isEmpty { lines.append(L10n.app("debug.deviceCount", String(sent.count))) }
        section("toolTotals", lines.joined(separator: "    ·    "))
        if case .array(let keys) = run.end["result"]["keys"], !keys.isEmpty {
            section(run.sandbox.attempt == nil ? "tracedKeys" : "foreground", keys.map(\.display).joined(separator: "  "), style: .code)
        }
    }

    private mutating func metrics(_ event: TraceEvent) {
        let metrics = event.reply["modelMetrics"]
        let usage = metrics["usage"].exists ? metrics["usage"] : event.reply["response"]["usage"]
        if usage.exists {
            add(.heading, L10n.app("debug.usage"))
            let names = [("input", "inputTokens"), ("output", "outputTokens"), ("cached", "cachedInputTokens"),
                         ("reasoning", "reasoningTokens")]
            for (label, key) in names {
                add(.code, L10n.app("debug.\(label)") + "    " + TraceText.count(usage[key].int))
            }
        }
        if let count = metrics["transportRetries"].int { add(.muted, L10n.app("debug.transportRetries") + "   \(count)") }
        if metrics["recovery"].flag == true { add(.muted, L10n.app("debug.corrected")) }
        if metrics["truncated"].flag == true { add(.failure, L10n.app("debug.truncated")) }
    }

    private mutating func problem(_ event: TraceEvent, explanation: String?) {
        let error = event.error
        let step = error["step"].int.map { L10n.app("debug.step", String($0)) }
        add(.failure, [error["code"].text, step].compactMap { $0 }.joined(separator: "  ·  "))
        add(.body, explanation ?? error["message"].text ?? error.text)
        // ON is authorized before the task. A rejected sequence can still have a sent or unconfirmed wake tap.
        let wake = error["wake"].text
        let hasWake = wake == "sent" || wake == "unknown"
        if hasWake {
            add(.muted, "ON  ·  " + L10n.app(wake == "sent" ? "debug.yes" : "debug.unconfirmed"))
        }
        if error.fields["inputSent"] != nil {
            let state = error["inputSent"].flag.map { $0 ? "yes" : "no" } ?? "unconfirmed"
            let prefix: String
            if hasWake { prefix = "execute_sequence  ·  " }
            else if event.label == "wake_send" { prefix = "ON  ·  " }
            else { prefix = L10n.app("debug.sent") + "   " }
            add(.muted, prefix + L10n.app("debug.\(state)"))
        }
    }

    private mutating func toolResult(_ event: TraceEvent) {
        let result = event.result
        guard result.exists else { return }
        add(.heading, L10n.app("debug.result"))
        if result["executed"].exists {
            add(.body, L10n.app("debug.steps") + "   \(result["executed"].display) / \(result["total"].display)")
            for step in result["steps"].items {
                add(.heading, L10n.app("debug.step", step["step"].display) + "    " + TraceText.op(step["op"]))
                stack(step["stack"])
            }
            scene(result)
            printer(result["printer"])
        } else if event.isSequenceTool, result["display"].exists {
            scene(result)
            fields(result, excluding: ["error", "device", "stack", "display", "lcd"])
        } else if event.isSequenceTool, result["error"].exists {
            fields(result, excluding: ["error"])
        } else { add(.code, result.formatted()) }
    }

    private mutating func proposal(_ value: TraceValue, failure: Int? = nil) {
        let steps = value["steps"].items
        guard !steps.isEmpty else { add(.code, value.formatted()); return }
        for (index, op) in steps.enumerated() {
            let number = index + 1
            add(number == failure ? .failure : .code, String(format: "%02d   ", number) + TraceText.op(op))
        }
    }

    mutating func stack(_ value: TraceValue) {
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
        // These exact markers describe soft-key slots only. Preserve LCD text, real labels and all six positions.
        if !slots.isEmpty {
            let keys = slots.enumerated().map { index, slot in
                let label = switch slot.text {
                case "", "[空]": L10n.app("debug.emptySoftkey")
                case "[未识别]": L10n.app("debug.unrecognizedSoftkey")
                default: slot.text ?? "—"
                }
                return "F\(index + 1) \(label)"
            }
            add(.code, keys.joined(separator: "  │  "))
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

    mutating func content(_ value: TraceValue, style: Style = .body) {
        if let ref = value["$text"].text {
            // Even the first snapshot may contain a corrupt row. Keep its JSON reference and omit the empty body.
            add(.failure, L10n.app("debug.textMissing") + "  ·  " + ref)
        } else if let text = value.text { add(style, text) }
        else if value.exists { add(.code, value.formatted()); images(value) }
    }

    private mutating func history(_ row: TraceValue) {
        add(.muted, L10n.app("debug.historyHint"))
        for key in ["client", "decisions", "kept"] where row[key].exists {
            add(.heading, L10n.app("debug.\(key)"))
            if row[key].items.isEmpty { add(.muted, "—") }
            for item in row[key].items {
                let role = item["role"].text ?? "—"
                if item["content"].exists {
                    add(.muted, role)
                    content(item["content"])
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
        for key in ["system", "instructions"] where row[key].exists {
            add(.heading, L10n.app("debug.system"))
            content(row[key])
        }
        if row.requestInput.text != nil { content(row.requestInput) }
        for (index, message) in row.requestInput.items.enumerated() {
            let label = message["role"].text ?? message["type"].text ?? "—"
            add(.heading, "\(index + 1)   " + label.uppercased())
            // Responses associates each tool's text and images with the same call_id in its output item.
            let key = message.type == "function_call_output" ? "output" : "content"
            if case .array(let parts) = message[key] {
                for part in parts {
                    if part["text"].exists { content(part["text"]) }
                    else if ["image", "image_url", "input_image"].contains(part.type) { images(part) }
                    else { content(part, style: .code) }
                }
            } else { content(message[key]) }
            fields(message, excluding: ["role", key])
        }
        if row["tools"].exists { section("tools", row["tools"].formatted(), style: .code) }
        fields(row, excluding: ["system", "messages", "tools", "input", "instructions"])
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
            let direct = event.type == "model_context" || event.type == "model_outbound"
            let outbound = run.transport(for: model, selection: event)
            if outbound?.record.requestInput.exists != true {
                report.add(.muted, L10n.app("debug.outboundMissing"))
            }
            let assembled = calls.last { $0.type == "model_context" }
            if let snapshot = direct ? event : (outbound ?? assembled) {
                report.add(.heading, run.title(snapshot))
                report.request(snapshot.record)
            } else {
                // v1 records the tool list only on the first turn. It provides no evidence of tools visible in later turns.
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
