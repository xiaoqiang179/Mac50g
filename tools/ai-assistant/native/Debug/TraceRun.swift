import Foundation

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
    var tool: Bool { type == "tool_start" }
    var arguments: TraceValue { proposal.exists ? proposal : record["args"] }
    var isFailure: Bool { error.exists || TraceRun.failed(status) }
    var status: String {
        if type == "run_end" { return TraceRun.status(record) }
        if type == "model_error" || reply.type == "model_error" || type == "log_serialize_error" { return "error" }
        if let state = result["status"].text ?? reply["status"].text ?? record["status"].text { return state }
        if error.exists { return "error" }
        if reply.exists { return "ok" }
        return modelCall || tool ? "pending" : ""
    }
    var label: String { record["stage"].text ?? record["name"].text ?? type }
    var searchText: String {
        let commands = arguments["steps"].items.map { $0.display }.joined(separator: " ")
        return [label, status, record["phase"].text, error["code"].text, error["message"].text, commands]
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
    var firstFailure: Int? { events.firstIndex(where: \.isFailure) }
    var modelCalls: [TraceEvent] { events.filter(\.modelCall) }
    var status: String { Self.status(end) }
    var keyCount: Int? { if case .array(let keys) = end["result"]["keys"] { return keys.count }; return nil }

    // 运行正常返回只说明宿主收到了答复。模型拒绝和未知副作用必须独立显示。
    static func status(_ end: TraceValue) -> String {
        if let state = end["result"]["status"].text { return state }
        if end["result"]["verified"].flag == true { return "verified" }
        return end["status"].text ?? "incomplete"
    }

    static func failed(_ state: String) -> Bool {
        ["rejected", "interrupted", "unknown", "error", "partial", "failed", "mismatch", "cancelled", "timeout",
         "declined", "blocked", "unverified", "aborted"].contains(state)
    }

    func usage(_ key: String) -> Int? {
        let calls = modelCalls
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
        var tools: [String: Int] = [:]
        var proposals: [String: TraceValue] = [:]
        var model: Int?
        for row in rows {
            let id = items.count
            let callID = row["toolCallId"].text ?? row["id"].text
            var item = TraceEvent(id: id, record: row)
            if let parent = row["parentId"].int, let index = byID[parent], items[index].type != "run_start" {
                item.parent = index
            }
            // v1 没有父事件标识。只在同一个请求/响应区间内关联提案，避免重用 toolCallId 串轮。
            switch row.type {
            case "model_request":
                model = id
                proposals.removeAll()
            case "model_response", "model_error":
                if let index = model, !items[index].reply.exists,
                   row["iteration"] == items[index].record["iteration"], row["phase"] == items[index].record["phase"] {
                    items[index].reply = row
                    for call in row["response"]["calls"].items {
                        if let key = call["id"].text { proposals[key] = call }
                    }
                    continue
                }
            case "model_context", "model_outbound":
                item.parent = item.parent ?? model
            case "tool_start":
                if let callID {
                    tools[callID] = id
                    if let call = proposals.removeValue(forKey: callID), call["name"] == row["name"] {
                        item.proposal = call["arguments"]
                    }
                }
            case "tool_result":
                if let callID, let index = tools.removeValue(forKey: callID),
                   items[index].record["name"] == row["name"], items[index].record["iteration"] == row["iteration"] {
                    items[index].reply = row
                    continue
                }
            case "manual_context", "sequence_stage", "device_step", "mcp_call":
                if let callID { item.parent = item.parent ?? tools[callID] }
            default: break
            }
            if let eventID = row["eventId"].int { byID[eventID] = id }
            items.append(item)
        }
        events = items
    }
}
