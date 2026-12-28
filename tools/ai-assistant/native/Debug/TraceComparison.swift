import Foundation
import Mac50gL10n

struct TraceSnapshot {
    let eventID: Int
    let runLabel: String
    let callNumber: Int
    let attempt: Int?
    let source: String
    var fields: TraceValue

    // A pin can outlive its run and the selected language. Keep only the facts needed to redraw its title.
    var label: String {
        let suffix = attempt.map { "   ·   " + L10n.app("debug.attempt", String($0)) } ?? ""
        return runLabel + "   " + TraceText.modelCall(callNumber) + suffix
    }
}

extension TraceRun {
    func request(near event: TraceEvent) -> TraceEvent? {
        if event.modelCall { return event }
        if let parent = event.parent, events.indices.contains(parent), events[parent].modelCall { return events[parent] }
        return modelCalls.last { $0.id <= event.id } ?? modelCalls.first
    }

    func transport(for call: TraceEvent, selection: TraceEvent) -> TraceEvent? {
        if selection.type == "model_outbound" { return selection }
        return events.last { $0.parent == call.id && $0.type == "model_outbound" }
    }

    func snapshots(for call: TraceEvent) -> [TraceSnapshot] {
        let setup = events.last { $0.type == "agent_setup" && $0.id < call.id }?.record
        let snapshots = [call] + events.filter {
            $0.parent == call.id && ($0.type == "model_context" || $0.type == "model_outbound")
        }
        let runLabel = [String((start["runId"].text ?? "—").prefix(8)), start["model"].text]
            .compactMap { $0 }.joined(separator: "   ")
        let number = callNumber(call)
        return snapshots.compactMap { item in
            let row = item.record
            guard row.requestInput.exists else { return nil }
            var fields = row.fields.filter {
                ["messages", "model", "system", "tools", "tool_choice", "thinking", "reasoning_effort",
                 "input", "instructions", "reasoning", "max_output_tokens", "store",
                 "max_tokens", "max_completion_tokens", "parallel_tool_calls"].contains($0.key)
            }
            if item.modelCall {
                fields["system"] = fields["system"] ?? setup?["system"]
                if call.id == modelCalls.first?.id { fields["tools"] = fields["tools"] ?? setup?["tools"] }
            }
            let source = item.modelCall ? "preAssembly" : item.type
            return TraceSnapshot(eventID: item.id, runLabel: runLabel, callNumber: number,
                                 attempt: row["attempt"].int, source: source, fields: .object(fields))
        }
    }

    func baseline(near item: TraceEvent) -> TraceSnapshot? {
        guard let call = request(near: item) else { return nil }
        let options = snapshots(for: call)
        // Compare only the selected retry. A neighboring attempt cannot supply a missing request body.
        let selected = item.type == "model_context" ? item : transport(for: call, selection: item)
        guard var context = options.last(where: { selected == nil || selected?.id == $0.eventID }) else { return nil }
        var fields = context.fields.fields
        // Compare proposals from the same model turn. Preserve invalid model arguments even if filtering would leave none.
        fields["calls"] = .array(call.reply["response"]["calls"].items.map {
            .object(["name": $0["name"], "arguments": $0["arguments"]])
        })
        fields["response"] = call.reply["response"]["text"]
        fields["usage"] = call.reply["modelMetrics"]["usage"]
        fields["agentBuild"] = start["agentBuild"]
        fields["provider"] = start["provider"]
        fields["model"] = fields["model"] ?? start["model"]
        fields["route"] = end["route"]
        fields["status"] = .string(status)
        fields["durationMs"] = call.reply["durationMs"]
        context.fields = .object(fields)
        return context
    }
}

extension TraceReport {
    static func comparison(_ event: TraceEvent, run: TraceRun, pinned: TraceSnapshot?, mode: Int) -> Self {
        var report = Self()
        guard let call = run.request(near: event) else { report.add(.muted, L10n.app("debug.noPair")); return report }
        let local = run.snapshots(for: call)
        let before: TraceSnapshot?, after: TraceSnapshot?
        switch mode {
        case 1:
            before = local.first { $0.source == "preAssembly" }
            after = local.first { $0.source == "model_context" }
        case 2:
            before = local.first { $0.source == "model_context" }
            let attempt = run.transport(for: call, selection: event)
            after = local.first { $0.eventID == attempt?.id }
        default:
            before = pinned ?? run.modelCalls.last(where: { $0.id < call.id }).flatMap { run.baseline(near: $0) }
            after = run.baseline(near: event)
        }
        guard let before, let after else {
            report.add(.muted, L10n.app("debug.noPair"))
            return report
        }
        report.add(.muted, "−  " + before.label + "   ·   " + L10n.app("debug.\(before.source)"))
        report.add(.muted, "+  " + after.label + "   ·   " + L10n.app("debug.\(after.source)"))
        // Show only the source for a missing snapshot. An unrecorded tool list cannot establish that the list was empty.
        var lhs = before.fields.fields, rhs = after.fields.fields
        if lhs["tools"] == nil || rhs["tools"] == nil {
            lhs.removeValue(forKey: "tools")
            rhs.removeValue(forKey: "tools")
            report.add(.muted, L10n.app("debug.toolsMissing"))
        }
        var count = 0
        func difference(_ path: String, _ old: TraceValue?, _ new: TraceValue?) {
            guard old != new, count <= 200 else { return }
            switch (old, new) {
            case let (.object(a), .object(b)):
                for key in Set(a.keys).union(b.keys).sorted() {
                    difference(path.isEmpty ? key : path + "." + key, a[key], b[key])
                }
            case let (.array(a), .array(b)):
                for index in 0..<max(a.count, b.count) {
                    difference("\(path)[\(index + 1)]", a.indices.contains(index) ? a[index] : nil,
                               b.indices.contains(index) ? b[index] : nil)
                }
            default:
                count += 1
                if count > 200 { report.add(.muted, L10n.app("debug.limited")); return }
                report.add(.heading, path)
                for (value, sign) in [(old, "−"), (new, "+")] {
                    guard let value else { continue }
                    let text = value.text ?? value.formatted()
                    report.add(sign == "−" ? .failure : .added, sign + " " + text.prefix(4000))
                    if text.utf8.count > 4000 && text.count > 4000 { report.add(.muted, L10n.app("debug.shortened")) }
                }
            }
        }
        difference("", .object(lhs), .object(rhs))
        if count == 0 { report.add(.body, L10n.app("debug.noDiff")) }
        return report
    }
}
