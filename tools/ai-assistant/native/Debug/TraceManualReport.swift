import Foundation
import Mac50gL10n

extension TraceReport {
    mutating func manual(_ row: TraceValue, query: String? = nil) {
        section("handbookQuery", row["query"].text ?? query)
        guard row.exists else { add(.muted, L10n.app("debug.missing")); return }
        let mode: String? = switch row["mode"].text {
        case "vector": L10n.app("debug.vectorMode")
        case "text": L10n.app("debug.textMode")
        case "reference": L10n.app("debug.referenceMode")
        case "none": L10n.app("debug.noSearch")
        default: row["mode"].text
        }
        section("handbookMode", [mode, row["model"].text, row["format"].text].compactMap { $0 }.joined(separator: "  ·  "))
        let hits = row["hits"].items
        let blocks = row["blocks"].items
        let figures = row["figures"].items
        // Older runs may omit attachment flags. Counting attachments requires the complete candidate list.
        func attached(_ key: String) -> String {
            let items = row[key].items
            guard row["budget"].exists, case .array = row[key],
                  items.allSatisfy({ $0["attached"].flag != nil }) else { return "—" }
            return TraceText.count(items.filter { $0["attached"].flag == true }.count)
        }
        if case .array = row["hits"] {
            let limit = row["budget"]["figures"].int.map { " / " + TraceText.count($0) } ?? ""
            add(.body, L10n.app("debug.handbookHits", TraceText.count(hits.count), attached("blocks"), attached("figures") + limit))
            let known = Set(blocks.compactMap { $0["id"].text })
            let unknown = hits.compactMap(\.text).filter { !known.contains($0) }
            if !unknown.isEmpty { add(.muted, L10n.app("debug.unlistedHits") + "   " + unknown.joined(separator: "   ")) }
        }
        for (key, title) in [("textBytes", "handbookText"), ("imageBytes", "handbookFigures")] {
            guard let used = row[key].int else { continue }
            let limit = row["budget"][key].int.map { " / " + TraceText.count($0) } ?? ""
            add(.muted, L10n.app("debug.\(title)") + "    " + L10n.app("debug.bytes", TraceText.count(used) + limit))
        }
        var issues = row["issues"].items.compactMap(\.text)
        if let fallback = row["fallback"].text, !issues.contains(fallback) { issues.append(fallback) }
        for issue in issues { handbookIssue(issue) }
        if row.type != "manual_context" {
            add(.muted, L10n.app("debug.legacy"))
            fields(row, excluding: ["query", "mode", "format", "model", "hits", "issues", "blocks", "figures", "textBytes", "imageBytes"])
        }
        else if !blocks.isEmpty { add(.muted, L10n.app("debug.handbookContents")) }
        for block in blocks { manualBlock(block) }
        // Show shared figures once, as in the supplied material, and keep all associated blocks and pages.
        for figure in figures {
            add(.heading, L10n.app("debug.handbookFigure"))
            let pages = figure["pages"].items.isEmpty ? figure["blocks"].items : figure["pages"].items
            add(.muted, pages.compactMap(\.text).joined(separator: "  ·  "))
            attachment(figure)
            if let bytes = figure["bytes"].int { add(.muted, L10n.app("debug.bytes", TraceText.count(bytes))) }
            if figure["attached"].flag == true && !figure["image"].exists { add(.muted, L10n.app("debug.imageMissing")) }
            images(figure)
        }
        for part in row["parts"].items { content(part["text"]); images(part) }
    }

    private mutating func manualBlock(_ block: TraceValue) {
        let rank = block["rank"].int.map { "#\($0)" }
        let name = [rank, block["id"].text, block["titleZh"].text, block["titleEn"].text]
        add(.heading, name.compactMap { $0 }.joined(separator: "  ·  "))
        if let pdf = block["pdf"].text {
            let range = [block["startPage"].int, block["endPage"].int].compactMap { $0.map(String.init) }.joined(separator: "–")
            lines.append(Line(style: .muted, text: pdf + (range.isEmpty ? "" : "  ·  " + range), pages: TraceManualPage.pages(block)))
        }
        attachment(block)
        let scores = ["language", "score", "field", "bm25"].compactMap { key in
            block[key].exists ? key + " " + block[key].display : nil
        }
        add(.muted, scores.joined(separator: "  ·  "))
        // Bilingual indexes serve retrieval only. A hit cannot prove that text or images reached the model.
        if block["bodyZh"].exists || block["bodyEn"].exists {
            add(.heading, L10n.app("debug.handbookIndex"))
            content(block["bodyZh"])
            content(block["bodyEn"])
        }
        if block["original"].exists || block["attached"].flag == true {
            add(.heading, L10n.app("debug.handbookOriginal"))
            if block["original"].exists { content(block["original"], style: .code) }
            else { add(.muted, L10n.app("debug.textMissing")) }
        }
    }

    private mutating func attachment(_ value: TraceValue) {
        if let attached = value["attached"].flag {
            add(attached ? .added : .muted, L10n.app(attached ? "debug.handbookAttached" : "debug.handbookSkipped"))
        }
        if let issue = value["issue"].text { handbookIssue(issue) }
    }

    private mutating func handbookIssue(_ issue: String) {
        switch issue {
        case "image_missing", "image_invalid", "image_budget", "text_budget", "db_missing", "db_incompatible",
             "vector_unavailable", "runtime_unavailable", "no_hits", "cancelled":
            add(.failure, L10n.app("debug.handbook_\(issue)") + "  ·  " + issue)
        default: add(.failure, issue)
        }
    }
}
