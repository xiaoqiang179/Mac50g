import Foundation
import Mac50gL10n

extension TraceCompletion {
    var label: String { L10n.app("debug.completion_\(rawValue)") }
}

enum TraceText {
    // An absent delivery flag on an older trace carries no information about how the run ended.
    static func delivery(_ delivered: Bool?) -> String? {
        delivered.map { L10n.app($0 ? "debug.answerDelivered" : "debug.noFinalAnswer") }
    }

    static func label(_ value: String) -> String {
        switch value {
        case "search_manual": return L10n.app("debug.search_hp50g_manual")
        case "read_history": return L10n.app("debug.sandbox.history")
        case "run_start", "run_end", "session_context", "agent_setup", "agent_decision", "model_request",
             "model_outbound", "model_context", "manual_context", "search_hp50g_manual", "confirmation_result",
             "evidence", "task_context", "sequence_rejected", "finish", "approval", "schema", "compile", "draft",
             "baseline_read", "read_calculator", "ok", "answered", "verified", "completed", "rejected", "error", "unknown",
             "pending", "started", "cancelled", "interrupted", "awaiting_confirmation", "mismatch", "retry",
             "readback", "approved", "declined", "blocked", "timeout", "paused", "incomplete", "failed", "insufficient",
             "baseline_lock", "baseline_unlock", "baseline", "passive_read", "permissions", "preflight", "review",
             "wake_lock", "wake_recheck", "wake_send", "wake_read", "wake_unlock",
             "connect", "list_tools", "recheck", "recheck_read", "write_lock", "write_unlock", "send", "receipt",
             "verify", "finish_task", "supplement", "context_compression", "ask_user", "reference_check", "evidence_budget":
            return L10n.app("debug.\(value)")
        case "partial": return L10n.app("debug.partialResult")
        default: return value
        }
    }

    static func translation(_ pair: TraceValue) -> String? {
        guard let text = pair[L10n.language].text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return text
    }

    static func localizedReason(_ event: TraceValue) -> String? {
        // Only the host can supply translated reasons. Preserve provider and user content as recorded.
        switch event.type {
        case "sequence_stage", "device_step", "sandbox_step", "agent_decision", "run_end": break
        case "tool_result" where event["name"].text == "execute_sequence": break
        default: return nil
        }
        return translation(event["reasonText"])
    }

    static func reason(_ event: TraceValue, brief: Bool = false) -> String? {
        if let text = localizedReason(event) { return text }
        guard let code = event["reason"].text else { return nil }
        switch code {
        case "stalled", "retry_before_input", "budget", "blocked", "repeated_scene", "unverified_claim", "missing_finish_task",
             "cancelled", "task_changed", "no_pending_task", "verified_stack_reference":
            var reason = L10n.app("debug.reason_\(code)")
            if brief { return reason }
            if let count = event["stalled"].int, let limit = event["limit"].int { reason += "  \(count)/\(limit)" }
            return reason + "  ·  " + code
        default: return code
        }
    }

    static func duration(_ ms: Int?) -> String {
        guard let ms else { return "—" }
        return ms < 1000 ? "\(ms) ms" : String(format: "%.2f s", Double(ms) / 1000)
    }

    static func count(_ n: Int?) -> String { n?.formatted() ?? "—" }

    static func modelCall(_ ordinal: Int) -> String {
        label("model_request") + "  #\(ordinal)"
    }

    static func op(_ value: TraceValue) -> String {
        if let literal = value["push"].text { return "PUSH   " + literal }
        if let cmd = value["cmd"].text { return "CMD    " + cmd }
        if case .array(let keys) = value["keys"] { return "KEYS   " + keys.map(\.display).joined(separator: " ") }
        return value.display
    }
}

extension TraceRun {
    func callNumber(_ event: TraceEvent) -> Int {
        (modelCalls.firstIndex { $0.id == event.id } ?? 0) + 1
    }

    var stats: String {
        let mixed = sandbox.attempt != nil
        return [TraceText.label(status), TraceText.delivery(answerDelivered) ?? completion?.label, TraceText.duration(end["durationMs"].int),
                L10n.app("debug.calls", String(countedCalls.count)),
                "↑ " + TraceText.count(usage("inputTokens")) + "  ↓ " + TraceText.count(usage("outputTokens")) + " tokens",
                L10n.app(mixed ? "debug.foregroundKeys" : "debug.keys", TraceText.count(keyCount)),
                mixed ? L10n.app("debug.sandbox.presses", TraceText.count(sandbox.presses)) : nil]
            .compactMap { $0 }.joined(separator: "     ·     ")
    }

    func title(_ event: TraceEvent) -> String {
        if event.isSandbox {
            let stage = event.sandboxStage.map { L10n.app("debug.sandbox.\($0)") } ?? event.label
            return [L10n.app("debug.sandbox"), stage, event.record["receipt"].text]
                .compactMap { $0 }.joined(separator: "  ·  ")
        }
        if event.type == "model_outbound", let attempt = event.record["attempt"].int {
            return TraceText.label(event.type) + "  #\(attempt)"
        }
        if event.modelCall { return TraceText.modelCall(callNumber(event)) }
        let step = event.record["step"].int.map { L10n.app("debug.step", String($0)) + "  " } ?? ""
        let device = event.type == "device_step" || event.type == "mcp_call" ? L10n.app("debug.foreground") + "  ·  " : ""
        return device + step + TraceText.label(event.label)
    }

    func subtitle(_ event: TraceEvent) -> String {
        if event.isSandbox { return sandboxSubtitle(event) }
        let elapsed = event.duration.map { TraceText.duration($0) }
        let status = TraceText.label(event.status)
        let short = event.error["code"].text ?? TraceText.localizedReason(event.reply)
            ?? TraceText.reason(event.record, brief: true)
        let suffix: String?
        switch event.type {
        case "run_start": suffix = [start["model"].text, start["executor"].text].compactMap { $0 }.joined(separator: "  ·  ")
        case "run_end" where answerDelivered != nil || completion != nil:
            suffix = [status, TraceText.delivery(answerDelivered) ?? completion?.label].compactMap { $0 }.joined(separator: "  ·  ")
        case "confirmation_result" where event.status == "approved" || event.status == "declined":
            switch event.confirmationSource {
            case .automatic: suffix = L10n.app("debug.approvedAutomatically")
            case .user: suffix = event.status == "approved" ? L10n.app("debug.approvedManually") : status
            case nil: suffix = status
            }
        case "agent_decision" where event.label == "sequence_rejected": suffix = TraceText.reason(event.record, brief: true)
        case "model_request" where event.budgetBlocked: suffix = L10n.app("debug.reason_budget")
        case "model_request":
            let usage = event.reply["modelMetrics"]["usage"]
            suffix = usage.exists ? "↑ \(TraceText.count(usage["inputTokens"].int))   ↓ \(TraceText.count(usage["outputTokens"].int))" : status
        case "tool_start" where event.manualLookup:
            suffix = event.result["mode"].text ?? short ?? status
        case "tool_start" where event.label == "read_history":
            suffix = event.historyPage ?? short ?? status
        case "tool_start" where event.result["total"].exists:
            suffix = "\(event.result["executed"].display)/\(event.result["total"].display)  \(short ?? status)"
        case "mcp_call": suffix = "MCP  " + status
        default: suffix = short ?? (status.isEmpty ? event.record["phase"].text : status)
        }
        return [suffix, elapsed].compactMap { $0 }.joined(separator: "  ·  ")
    }
}

// Organize the display hierarchy without changing event order or filling in missing replies.
final class TraceBranch: NSObject {
    let event: TraceEvent
    var children: [TraceBranch] = []
    weak var parent: TraceBranch?

    init(_ event: TraceEvent) { self.event = event }

    static func build(_ run: TraceRun, filter: String = "") -> [TraceBranch] {
        var nodes: [Int: TraceBranch] = [:]
        var top: [TraceBranch] = []
        var scopes: [Int: TraceBranch] = [:]
        for event in run.events {
            let node = TraceBranch(event)
            nodes[event.id] = node
            var parent = event.parent.flatMap { nodes[$0] }
            // Collapse device samples under their start event so repeated MCP reads stay off the main timeline by default.
            if let index = event.parent {
                if event.type == "mcp_call" { parent = scopes[index] ?? parent }
                if event.type == "sequence_stage" || event.type == "device_step" {
                    if event.status == "started" { scopes[index] = node }
                    else if event.type == "sequence_stage" || event.label == "verify" { scopes[index] = nil }
                }
            }
            if let parent, parent !== node {
                node.parent = parent
                parent.children.append(node)
            } else { top.append(node) }
        }
        guard !filter.isEmpty else { return top }
        func matched(_ node: TraceBranch) -> Bool {
            node.children = node.children.filter(matched)
            return !node.children.isEmpty ||
                (node.event.searchText + " " + run.title(node.event)).localizedCaseInsensitiveContains(filter) ||
                (node.event.isSandbox && run.subtitle(node.event).localizedCaseInsensitiveContains(filter))
        }
        return top.filter(matched)
    }
}
