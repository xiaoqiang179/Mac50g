import Foundation

// Structured assessments exist only in older traces. A delivered answer does not certify task coverage.
enum TraceCompletion: String, Sendable {
    case complete, partial, uncertain

    init?(end: TraceValue) {
        guard end["result"]["answerDelivered"].flag == nil,
              let value = end["result"]["completion"].text else { return nil }
        self.init(rawValue: value)
    }
}

enum TraceConfirmationSource: String, Sendable {
    case automatic, user
}

struct TraceEvent: Sendable {
    let id: Int
    let record: TraceValue
    var reply: TraceValue = .null
    var proposal: TraceValue = .null
    var parent: Int?
    var result: TraceValue { reply.exists ? reply["result"] : record["result"] }
    var error: TraceValue {
        if result["error"].exists { return result["error"] }
        return reply["error"].exists ? reply["error"] : record["error"]
    }
    var type: String { record.type }
    var duration: Int? { reply["durationMs"].int ?? record["durationMs"].int }
    var modelCall: Bool { type == "model_request" }
    var budgetBlocked: Bool { modelCall && reply["blocked"].text == "budget" }
    var tool: Bool { type == "tool_start" }
    var manualLookup: Bool { tool && (label == "search_manual" || label == "search_hp50g_manual") }
    var arguments: TraceValue { proposal.exists ? proposal : record["args"] }
    var isFailure: Bool {
        error.exists || TraceRun.failed(status) ||
            (isSandbox && ["romError", "timedOut", "stopped"].contains(record["outcome"].text ?? ""))
    }
    // Accept only host-recorded approval combinations. A missing source gives no evidence of a user click.
    var confirmationSource: TraceConfirmationSource? {
        guard type == "confirmation_result" else { return nil }
        switch (status, record["reason"].text) {
        case ("approved", "automatic"): return .automatic
        case ("approved", "user"), ("declined", "user"): return .user
        default: return nil
        }
    }
    var status: String {
        if type == "run_end" { return TraceRun.status(record) }
        if budgetBlocked { return "blocked" }
        if type == "model_error" || reply.type == "model_error" || type == "log_serialize_error" { return "error" }
        if let state = result["status"].text ?? reply["status"].text ?? record["status"].text { return state }
        if error.exists { return "error" }
        if reply.exists { return "ok" }
        return modelCall || tool ? "pending" : ""
    }
    var label: String { record["stage"].text ?? record["name"].text ?? type }
    var searchText: String {
        if isSandbox {
            let terms = ["stage", "status", "operation", "receipt", "outcome", "text", "query", "checkpoint", "instance"]
            let keys = record["confirmed"].items.flatMap { $0.items.compactMap(\.text) }
            let refs = record["references"].items.compactMap { $0["id"].text }
            return (terms.compactMap { record[$0].text } + keys + refs + [error["code"].text ?? ""]).joined(separator: " ")
        }
        let commands = arguments["steps"].items.map { $0.display }.joined(separator: " ")
        return [label, status, record["phase"].text, record["reason"].text, error["code"].text, error["message"].text, commands]
            .compactMap { $0 }.joined(separator: " ")
    }
}

struct TraceRun: Sendable {
    let events: [TraceEvent]
    let start: TraceValue
    let end: TraceValue
    let images: [String: Data]
    let damaged: Int
    let partial: Bool
    let firstFailure: Int?
    let sandbox: TraceSandbox
    var modelCalls: [TraceEvent] { events.filter(\.modelCall) }
    // Keep budget blocks on the timeline. They sent no model request, so preserve the call count and known usage.
    var countedCalls: [TraceEvent] { modelCalls.filter { !$0.budgetBlocked } }
    var status: String { Self.status(end) }
    var answerDelivered: Bool? { end["result"]["answerDelivered"].flag }
    var completion: TraceCompletion? { TraceCompletion(end: end) }
    var keyCount: Int? { if case .array(let keys) = end["result"]["keys"] { return keys.count }; return nil }

    // A normal return only means the host received a reply. Show model refusals and unknown side effects separately.
    static func status(_ end: TraceValue) -> String {
        if let state = end["result"]["status"].text { return state }
        if end["result"]["mismatch"].flag == true { return "mismatch" }
        if end["result"]["verified"].flag == true { return "verified" }
        return end["status"].text ?? "incomplete"
    }

    static func failed(_ state: String) -> Bool {
        ["rejected", "interrupted", "unknown", "error", "partial", "failed", "mismatch", "cancelled", "timeout",
         "declined", "blocked", "unverified", "aborted", "insufficient"].contains(state)
    }

    func usage(_ key: String) -> Int? {
        let calls = countedCalls
        let counts = calls.compactMap { $0.reply["modelMetrics"]["usage"][key].int ?? $0.reply["response"]["usage"][key].int }
        guard !counts.isEmpty, counts.count == calls.count else { return nil }
        var total = 0
        for value in counts {
            guard value >= 0, value <= Int.max - total else { return nil }
            total += value
        }
        return total
    }

    init(rows: [TraceValue], images: [String: Data] = [:], damaged: Int = 0, partial: Bool = false) {
        self.images = images
        self.damaged = damaged
        self.partial = partial
        start = rows.first { $0.type == "run_start" } ?? .null
        end = rows.last { $0.type == "run_end" } ?? .null
        var items: [TraceEvent] = []
        var byID: [Int: Int] = [:]
        var tools: [String: [Int]] = [:]
        var proposals: [String: TraceValue] = [:]
        var model: Int?
        var failure: Int?
        // Use the exception’s arrival time so a later merged receipt cannot precede the first failed substep.
        func noteFailure(_ index: Int) {
            let event = items[index]
            guard event.isFailure else { return }
            if let old = failure {
                guard items[old].parent == index, items[old].type == "sequence_stage",
                      !items[old].error.exists, event.error.exists else { return }
            }
            failure = index
        }
        func compatible(_ a: TraceValue, _ b: TraceValue) -> Bool {
            ["phase", "iteration"].allSatisfy { !a[$0].exists || !b[$0].exists || a[$0] == b[$0] }
        }
        for row in rows {
            let id = items.count
            let callID = row["toolCallId"].text ?? row["id"].text
            var item = TraceEvent(id: id, record: row)
            if let parent = row["parentId"].int, let index = byID[parent], items[index].type != "run_start" {
                item.parent = index
            }
            // v1 lacks parent IDs. Scope proposals to a request/response pair to isolate reused toolCallId values.
            switch row.type {
            case "model_request":
                model = id
                proposals.removeAll()
            case "model_response", "model_error":
                if let index = item.parent ?? model, items[index].modelCall, !items[index].reply.exists,
                   row["iteration"] == items[index].record["iteration"], row["phase"] == items[index].record["phase"] {
                    items[index].reply = row
                    noteFailure(index)
                    if model == index {
                        for call in row["response"]["calls"].items {
                            if let key = call["id"].text { proposals[key] = call }
                        }
                    }
                    continue
                }
            case "model_context", "model_outbound":
                item.parent = item.parent ?? model
            case "tool_start":
                if let callID {
                    tools[callID, default: []].append(id)
                    if let model, compatible(items[model].record, row),
                       let call = proposals[callID], call["name"] == row["name"] {
                        item.proposal = call["arguments"]
                        proposals[callID] = nil
                    }
                }
            case "tool_result":
                // Check turn and name on reused legacy IDs. Late receipts must never displace the current proposal.
                if let callID, let candidates = tools[callID] {
                    let matching = candidates.filter {
                        let start = items[$0].record
                        return start["name"] == row["name"] && compatible(start, row)
                    }
                    let parent = item.parent.flatMap { matching.contains($0) ? $0 : nil }
                    guard let index = parent ?? (matching.count == 1 ? matching.first : nil) else {
                        item.parent = nil
                        break
                    }
                    tools[callID]?.removeAll { $0 == index }
                    items[index].reply = row
                    noteFailure(index)
                    continue
                }
            case "manual_context", "sequence_stage", "device_step", "mcp_call", "sandbox_step":
                if let callID, let candidates = tools[callID] {
                    let matching = candidates.filter { compatible(items[$0].record, row) }
                    if !matching.contains(item.parent ?? -1) {
                        item.parent = matching.count == 1 ? matching.first : nil
                    }
                }
            default: break
            }
            if let eventID = row["eventId"].int { byID[eventID] = id }
            items.append(item)
            noteFailure(id)
        }
        events = items
        sandbox = TraceSandbox(events: items)
        firstFailure = failure
    }
}
