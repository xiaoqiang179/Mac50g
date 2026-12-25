import Foundation
import Mac50gL10n

struct TraceSnapshot {
    let label: String
    let source: String
    let fields: TraceValue
}

extension TraceRun {
    func request(near event: TraceEvent) -> TraceEvent? {
        modelCalls.last { $0.id <= event.id } ?? modelCalls.first
    }

    func snapshots(for call: TraceEvent) -> [TraceSnapshot] {
        let setup = events.last { $0.type == "agent_setup" && $0.id < call.id }?.record
        let snapshots = [call] + events.filter {
            $0.parent == call.id && ($0.type == "model_context" || $0.type == "model_outbound")
        }
        let label = [String((start["runId"].text ?? "—").prefix(8)), start["model"].text, title(call)]
            .compactMap { $0 }.joined(separator: "   ")
        return snapshots.compactMap { item in
            let row = item.record
            guard row["messages"].exists else { return nil }
            var fields = row.fields.filter {
                ["messages", "model", "system", "tools", "tool_choice", "thinking", "reasoning_effort",
                 "max_tokens", "max_completion_tokens", "parallel_tool_calls"].contains($0.key)
            }
            if item.modelCall {
                fields["system"] = fields["system"] ?? setup?["system"]
                if call.id == modelCalls.first?.id { fields["tools"] = fields["tools"] ?? setup?["tools"] }
            }
            let source = item.modelCall ? "preAssembly" : item.type
            return TraceSnapshot(label: label, source: source, fields: .object(fields))
        }
    }

    func baseline(near item: TraceEvent) -> TraceSnapshot? {
        guard let call = request(near: item), let context = snapshots(for: call).last else { return nil }
        var fields = context.fields.fields
        // 按同一模型轮次比较提案。无效工具参数也来自模型回复，不能用过滤后的空参数代替。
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
        return TraceSnapshot(label: context.label, source: context.source, fields: .object(fields))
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
            before = local.first
            after = local.first { $0.source == "model_context" }
        case 2:
            before = local.first { $0.source == "model_context" }
            after = local.last { $0.source == "model_outbound" }
        default:
            before = pinned ?? run.modelCalls.last(where: { $0.id < call.id }).flatMap { run.baseline(near: $0) }
            after = run.baseline(near: call)
        }
        guard let before, let after else {
            report.add(.muted, L10n.app("debug.noPair"))
            return report
        }
        report.add(.muted, "−  " + before.label + "   ·   " + L10n.app("debug.\(before.source)"))
        report.add(.muted, "+  " + after.label + "   ·   " + L10n.app("debug.\(after.source)"))
        // 对缺失的快照只展示来源，不把没有记录的工具表当成空工具表。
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
