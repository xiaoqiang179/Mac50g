import Foundation
import Mac50gL10n

extension TraceEvent {
    var isSandbox: Bool { type == "sandbox_step" && record["role"].text == "sandbox" }

    var sandboxStage: String? {
        switch record["stage"].text {
        case "start", "observe", "run", "program", "save", "restore", "restart", "manual", "history", "finish":
            return record["stage"].text
        default: return nil
        }
    }

    // History pages report counts only. They never establish a fresh device reading.
    var historyPage: String? {
        let row = isSandbox ? record : result
        guard let from = row["from"].int, let count = row["count"].int, let total = row["total"].int,
              (1...64).contains(from), (0...6).contains(count), (0...64).contains(total),
              count == 0 || from + count - 1 <= total else { return nil }
        return L10n.app("debug.sandbox.historyPage", String(from), String(count), String(total))
    }

    var sandboxOutcome: String? {
        switch record["outcome"].text {
        case "completed": return TraceText.label("completed")
        case "prompt", "screenChanged", "romError", "stopped", "timedOut":
            return L10n.app("debug.sandbox.\(record["outcome"].display)")
        default: return record["outcome"].text
        }
    }

    var sandboxStop: String? {
        switch record["stop"].text {
        case "interrupted": return TraceText.label("interrupted")
        case "input", "instructions", "elapsed", "paper":
            return L10n.app("debug.sandbox.stop.\(record["stop"].display)")
        default: return record["stop"].text
        }
    }

    var sandboxKeys: [String] {
        record["confirmed"].items.compactMap { chord in
            guard !chord.items.isEmpty, chord.items.allSatisfy({ $0.text?.isEmpty == false }) else { return nil }
            return chord.items.compactMap(\.text).joined(separator: "+")
        }
    }
}

// Resolve frames from this run alone. The debugger never asks a device to supply missing evidence.
struct TraceSandbox: Sendable {
    private(set) var attempt: Int?
    private(set) var latest: Int?
    private(set) var presses: Int?

    init(events: [TraceEvent]) {
        for event in events where event.isSandbox {
            if event.label == "history" || event.label == "manual" { continue }
            let row = event.record
            // Usage includes cancelled work. Count physical key-down edges across all attempts instead.
            if case .array(let edges) = row["edges"] {
                presses = (presses ?? 0) + edges.filter { $0["pressed"].flag == true }.count
            }
            guard let number = row["attempt"].int, number > 0 else { continue }
            if let attempt, number != attempt {
                // A failed restore or a late receipt must not replace the last successful branch.
                guard number > attempt, event.status == "ok" || event.status == "verified" else { continue }
                latest = nil
            }
            attempt = number
            // A timed-out step explicitly invalidates readback. Do not suggest that an older image is still current.
            if latest == nil || row["display"].exists || row["image"].exists || row.fields["stack"] != nil ||
                row["outcome"].text == "stopped" || row["outcome"].text == "timedOut" {
                latest = event.id
            }
        }
    }

    func discarded(_ event: TraceEvent) -> Bool {
        guard event.isSandbox, let attempt, let number = event.record["attempt"].int else { return false }
        return number > 0 && number < attempt
    }
}

extension TraceRun {
    func sandboxSubtitle(_ event: TraceEvent) -> String {
        let attempt = event.record["attempt"].int.map { L10n.app("debug.sandbox.attempt", String($0)) }
        let discarded = sandbox.discarded(event) ? L10n.app("debug.sandbox.discarded") : nil
        let reason = event.error["code"].text ?? event.sandboxStop ?? event.sandboxOutcome
        return [discarded, attempt, TraceText.label(event.status), reason]
            .compactMap { $0 }.joined(separator: "  ·  ")
    }
}

extension TraceReport {
    static func sandbox(_ event: TraceEvent, run: TraceRun) -> Self {
        if event.type == "manual_context", let tool = event.parent,
           run.events.contains(where: { $0.isSandbox && $0.label == "manual" && $0.parent == tool }) {
            return .summary(event, run: run)
        }
        var report = Self()
        guard event.isSandbox else {
            report.add(.muted, L10n.app(run.sandbox.latest == nil ? "debug.sandbox.empty" : "debug.sandbox.select"))
            return report
        }
        let row = event.record
        report.add(.title, run.title(event))
        report.add(event.isFailure ? .failure : .muted, run.subtitle(event))
        report.add(.failure, TraceText.translation(row["errorText"]) ?? event.error["message"].text)
        if let reason = TraceText.reason(row), reason != event.error["code"].text { report.add(.body, reason) }
        if let checkpoint = row["checkpoint"].text { report.add(.muted, L10n.app("debug.sandbox.checkpoint", checkpoint)) }
        if event.label == "history" { report.add(.body, event.historyPage) }
        // Do not carry an older LCD, stack or paper receipt forward across unobserved actions.
        let readback = row["display"].exists || row["image"].exists || row.fields["stack"] != nil || row["printer"].exists
        if let image = row["image"]["data"]["$image"].text { report.add(.image, image) }
        else if readback || ["start", "observe", "run", "program", "restore", "restart"].contains(event.label) {
            report.add(.muted, L10n.app("debug.imageMissing"))
        }
        if event.label == "program" || event.label == "run" || !row["confirmed"].items.isEmpty {
            let keys = event.sandboxKeys
            let count = row["confirmed"].exists ? keys.count : nil
            report.add(.heading, L10n.app("debug.sandbox.actions", TraceText.count(row["requested"].int),
                                          TraceText.count(row["submitted"].int), TraceText.count(count)))
            for key in keys { report.add(.keys, key) }
        }
        if row["operation"].exists || row["text"].exists {
            report.add(.heading, ["UserRPL", row["operation"].text].compactMap { $0 }.joined(separator: "  ·  "))
            report.content(row["text"], style: .code)
        }
        // A typed draft and the operand actually observed at EVAL can differ.
        if let depth = row["evaluation"]["depth"].int {
            report.add(.heading, L10n.app("debug.sandbox.evalDepth", TraceText.count(depth)))
            report.add(.code, row["evaluation"]["body"].text)
        }
        report.section("sandbox.algValue", row["algebraicValue"].text, style: .code)
        if readback {
            report.sandboxDisplay(row["display"])
            report.add(.heading, L10n.app("debug.stack"))
            if row["stack"].exists { report.stack(row["stack"]) }
            else { report.add(.muted, L10n.app("debug.missing")) }
            let paper = row["printer"]
            report.add(.heading, L10n.app("debug.sandbox.tape"))
            if let bytes = paper["bytes"].int {
                let added = paper["addedBytes"].int.map { L10n.app("debug.sandbox.added", TraceText.count($0)) }
                report.add(.muted, [L10n.app("debug.bytes", TraceText.count(bytes)), added].compactMap { $0 }.joined(separator: "  ·  "))
                report.content(paper["text"], style: .code)
            } else { report.add(.muted, L10n.app("debug.missing")) }
        }
        report.section("handbookQuery", row["query"].text)
        for ref in row["references"].items { report.sandboxReference(ref) }
        if let usage = row.fields["usage"] {
            report.add(.muted, L10n.app("debug.sandbox.budget", TraceText.count(usage["keys"].int),
                                        TraceText.count(usage["instructions"].int), TraceText.count(usage["paperBytes"].int)))
        }
        if !row["edges"].items.isEmpty {
            let edges = row["edges"].items.map { edge in
                let arrow = edge["pressed"].flag.map { $0 ? "↓" : "↑" } ?? "?"
                return "\(arrow)\(edge["row"].display)/\(edge["mask"].display)"
            }
            report.section("sandbox.edges", edges.joined(separator: "   "), style: .code)
        }
        report.add(.heading, L10n.app("debug.sandbox.source"))
        for key in ["at", "eventId", "toolCallId", "instance", "session", "revision", "deviceSequence", "conversation", "task"] where row[key].exists {
            report.add(.muted, key + "   " + row[key].display)
        }
        return report
    }

    private mutating func sandboxDisplay(_ display: TraceValue) {
        guard display.exists else { return }
        var labels = [L10n.app("debug.lcd")]
        if let kind = display["kind"].text { labels.append(kind) }
        if let bits = display["modifiers"].int {
            for (bit, name) in [(1, "leftShift"), (2, "rightShift"), (4, "alpha")] where bits & bit != 0 {
                labels.append(name)
            }
        }
        add(.heading, labels.joined(separator: "  ·  "))
        content(display["text"], style: .code)
        if let focus = display["focus"]["text"].text { add(.muted, L10n.app("debug.sandbox.focus", focus)) }
        // Resolve by physical slot. An absent or unrecognized legend must never shift its neighbors.
        let keys = (1...6).map { number in
            let slot = display["softKeys"].items.first { $0["key"].text == "soft\(number)" }
            let label = switch slot?["state"].text {
            case "blank": L10n.app("debug.emptySoftkey")
            case "unreadable": L10n.app("debug.unrecognizedSoftkey")
            case "absent": L10n.app("debug.sandbox.absent")
            case "labeled": slot?["label"].text ?? "—"
            default: "—"
            }
            return "F\(number)\u{00a0}\(label)"
        }
        add(.code, keys.joined(separator: "  │  "))
    }

    private mutating func sandboxReference(_ ref: TraceValue) {
        let range = ["startPage", "endPage"].compactMap { ref[$0].int.map(String.init) }.joined(separator: "–")
        let label = [ref["id"].text, ref["pdf"].text, range].compactMap { $0 }.joined(separator: "  ·  ")
        let pages = TraceManualPage.pages(ref)
        // Offer local navigation only when the cited edition matches the bundled book metadata.
        let known = pages.first.map { ref["edition"].text == $0.book.digest &&
            ref["bookId"].text == ($0.book == .guide ? "u" : "a") } ?? false
        lines.append(Line(style: .heading, text: label, pages: known ? pages : []))
        add(.muted, ref["edition"].text)
        let regions = ref["regionPages"].items.compactMap { $0.int.map(String.init) }
        if !regions.isEmpty { add(.muted, L10n.app("debug.sandbox.regions", regions.joined(separator: ", "))) }
    }
}
