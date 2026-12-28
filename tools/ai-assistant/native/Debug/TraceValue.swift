import Foundation

// Expose only immutable, thread-safe log views. Older records can contain provider signatures or replay fields.
enum TraceValue: Sendable, Equatable {
    case object([String: TraceValue]), array([TraceValue]), string(String), number(Double), bool(Bool), null

    subscript(_ key: String) -> TraceValue { fields[key] ?? .null }
    var fields: [String: TraceValue] { if case .object(let value) = self { return value }; return [:] }
    var items: [TraceValue] { if case .array(let value) = self { return value }; return [] }
    var text: String? { if case .string(let value) = self { return value }; return nil }
    var int: Int? { if case .number(let value) = self { return Int(exactly: value) }; return nil }
    var flag: Bool? { if case .bool(let value) = self { return value }; return nil }
    var exists: Bool { self != .null }
    var type: String { self["type"].text ?? "" }
    var requestInput: TraceValue { type == "model_outbound" && self["input"].exists ? self["input"] : self["messages"] }

    fileprivate var json: Any {
        switch self {
        case .object(let fields): fields.mapValues(\.json)
        case .array(let items): items.map(\.json)
        case .string(let value): value
        case .bool(let value): value
        case .number(let value): value
        case .null: NSNull()
        }
    }

    func formatted(pretty: Bool = true) -> String {
        if case .object(let fields) = self, fields.isEmpty { return "{}" }
        if case .array(let values) = self, values.isEmpty { return "[]" }
        let options: JSONSerialization.WritingOptions = [.sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes]
        guard let data = try? JSONSerialization.data(withJSONObject: json, options: pretty ? options.union(.prettyPrinted) : options)
        else { return "—" }
        return String(decoding: data, as: UTF8.self)
    }

    var display: String { text ?? formatted(pretty: false) }
}

// Reference long text and images by content ID within the file. Never open a log value as a path or network URL.
struct TraceDecoder {
    private var texts: [String: String] = [:]
    private(set) var images: [String: Data] = [:]
    private var inlineIndex = 0
    private var imageBytes = 0
    private let imageLimit: Int

    init(imageLimit: Int = 24_000_000) { self.imageLimit = imageLimit }
    private static let privateFields: Set<String> = [
        "apikey", "accesskey", "authorization", "proxyauthorization", "headers", "cookie", "setcookie", "signature", "replay",
        "reasoning", "reasoningcontent", "reasoningtext", "thoughtsignature", "thinkingcontent", "token",
        "encryptedcontent", "reasoningencryptedcontent", "itemid", "previousresponseid",
        "locktoken", "inputlocktoken", "controlsocket", "socketpath", "accesstoken", "refreshtoken", "secret",
        "credential", "credentials", "password", "permit", "authority", "approvaltoken", "baseurl", "nibblesbase64"
    ]

    private static let standalone = try! NSRegularExpression(
        pattern: #"\b(?:bearer\s+|sk-)[a-zA-Z0-9._~+/=-]+"#, options: .caseInsensitive)
    private static let assignments = [
        #"(?<![a-z0-9])(?:(?:proxy[ _-]?)?authorization|(?:set[ _-]?)?cookie|reasoning[ _-]?(?:content|text)|(?:reasoning[ _-]?)?encrypted[ _-]?content|thinking[ _-]?content)[\\"']*[ \t]*[:=][^\r\n]+"#,
        #"(?<![a-z0-9])(?:api[ _-]?key|access[ _-]?key|password|(?:(?:(?:input[ _-]?)?lock|access|approval|refresh)[ _-]?)?token|signature|secret|credentials?)[\\"']*[ \t]*[:=][ \t]*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&}\]]+)"#,
        #"https?://[^\s/]+@[^\s]+"#
    ].map { try! NSRegularExpression(pattern: $0, options: .caseInsensitive) }

    static func clean(_ value: String) -> String {
        guard value.utf8.count > 3 else { return value }
        func redact(_ text: String, _ pattern: NSRegularExpression) -> String {
            let range = NSRange(text.startIndex..., in: text)
            guard pattern.firstMatch(in: text, range: range) != nil else { return text }
            return pattern.stringByReplacingMatches(in: text, range: range, withTemplate: "[…]")
        }
        // Scan long stacks and passages once for standalone credentials. Remaining rules require a colon or equals sign.
        let cleaned = redact(value, standalone)
        guard cleaned.utf8.contains(0x3A) || cleaned.utf8.contains(0x3D) else { return cleaned }
        return assignments.reduce(cleaned, redact)
    }

    private mutating func filteredText(_ value: String, depth: Int) -> String {
        // Legacy messages and receipts embed JSON. Rewrite only sensitive strings to preserve matrix and number formatting.
        guard let first = value.first(where: { !$0.isWhitespace }), first == "{" || first == "[",
              value.contains("\""), let parsed = try? JSONSerialization.jsonObject(with: Data(value.utf8)) as? NSObject
        else { return Self.clean(value) }
        let safe = project(parsed, depth: depth + 1, attachments: false)
        return parsed.isEqual(safe.json) ? value : safe.formatted(pretty: false)
    }

    mutating func decode(_ line: Data) -> TraceValue? {
        guard var row = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
              let type = row["type"] as? String, !type.isEmpty else { return nil }
        if let values = row.removeValue(forKey: "traceTexts") as? [String: String] {
            for (id, text) in values where texts[id] == nil { texts[id] = filteredText(text, depth: 0) }
        }
        if let values = row.removeValue(forKey: "traceImages") as? [String: String] {
            for (id, encoded) in values where !id.hasPrefix("inline-") && images[id] == nil { saveImage(id, encoded) }
        }
        return project(row, depth: 0)
    }

    private mutating func saveImage(_ id: String, _ encoded: String) {
        guard encoded.utf8.count < 4_000_000, imageBytes < imageLimit,
              let bytes = Data(base64Encoded: encoded), bytes.count <= imageLimit - imageBytes,
              bytes.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) else { return }
        images[id] = bytes
        imageBytes += bytes.count
    }

    private mutating func project(_ raw: Any, depth: Int, attachments: Bool = true) -> TraceValue {
        guard depth < 64 else { return .string("[…]") }
        switch raw {
        case let object as [String: Any]:
            if attachments, object.count == 1, let ref = object["$text"] as? String, let value = texts[ref] { return .string(value) }
            if let type = object["type"] as? String, ["reasoning", "thinking", "redacted_thinking", "reasoning_text",
                                                       "summary_text", "item_reference", "compaction"].contains(type) {
                return .object(["type": .string(type)])
            }
            var fields: [String: TraceValue] = [:]
            // Only restore the public request setting. Never expand a reasoning replay block from a log.
            if depth == 0, object["type"] as? String == "model_outbound", object["input"] != nil,
               let settings = object["reasoning"] as? [String: Any], let effort = settings["effort"] as? String,
               ["none", "minimal", "low", "medium", "high", "xhigh", "max"].contains(effort) {
                fields["reasoning"] = .object(["effort": .string(effort)])
            }
            for (key, item) in object {
                let name = key.lowercased().filter(\.isLetter)
                if Self.privateFields.contains(name) || (name == "thinking" && item is String) { continue }
                let isPNG = object["type"] as? String == "base64" && object["media_type"] as? String == "image/png"
                if attachments, let string = item as? String,
                   (key == "data" && (object["type"] as? String == "image" || isPNG)) || string.hasPrefix("data:image/png;base64,") {
                    // Reserve an ID for corrupt or oversized images so later images cannot take their place.
                    let id = "inline-\(inlineIndex)"
                    inlineIndex += 1
                    saveImage(id, String(string.dropFirst(string.hasPrefix("data:") ? 22 : 0)))
                    fields[key] = .object(["$image": .string(id)])
                } else {
                    fields[key] = project(item, depth: depth + 1, attachments: attachments)
                }
            }
            return .object(fields)
        case let array as [Any]:
            return .array(array.map { project($0, depth: depth + 1, attachments: attachments) })
        case let string as String: return .string(filteredText(string, depth: depth))
        case let number as NSNumber:
            if CFGetTypeID(number) == CFBooleanGetTypeID() { return .bool(number.boolValue) }
            return .number(number.doubleValue)
        default: return .null
        }
    }
}
