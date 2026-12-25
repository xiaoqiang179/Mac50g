import Foundation

// 调试器只接收不可变、可跨线程的日志投影。旧版日志中可能保留了供应商签名或回放字段。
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

    private var json: Any {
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

// 一个文件内的长文本与图片按内容编号引用。绝不把日志中的任何值当成路径或网络 URL 打开。
struct TraceDecoder {
    private var texts: [String: String] = [:]
    private(set) var images: [String: Data] = [:]
    private var imageBytes = 0
    private static let privateFields: Set<String> = [
        "apikey", "accesskey", "authorization", "headers", "cookie", "setcookie", "signature", "replay",
        "reasoning", "reasoningcontent", "reasoningtext", "thoughtsignature", "thinkingcontent", "token",
        "locktoken", "inputlocktoken", "controlsocket", "socketpath", "accesstoken", "refreshtoken", "secret",
        "credential", "credentials", "password", "permit", "authority", "approvaltoken", "baseurl", "nibblesbase64"
    ]

    static func clean(_ value: String) -> String {
        var result = value
        // 老日志也可能把 JSON、HTTP 错误或请求地址嵌入普通字符串。
        for pattern in [
            #"(?i)\b(?:bearer\s+|sk-)[a-zA-Z0-9._~+/=-]+"#,
            #"(?i)(?:api[_-]?key|password|(?:lock|access|approval)?[_-]?token|authorization|signature|secret)[\\"]*\s*[:=]\s*[\\"]*[^\\",\s&}]+"#,
            #"(?i)https?://[^\s/]+@[^\s]+"#
        ] {
            result = result.replacingOccurrences(of: pattern, with: "[…]", options: .regularExpression)
        }
        return result
    }

    mutating func decode(_ line: Data) -> TraceValue? {
        guard var row = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
              let type = row["type"] as? String, !type.isEmpty else { return nil }
        if let values = row.removeValue(forKey: "traceTexts") as? [String: String] {
            for (id, text) in values where texts[id] == nil { texts[id] = Self.clean(text) }
        }
        if let values = row.removeValue(forKey: "traceImages") as? [String: String] {
            for (id, encoded) in values where images[id] == nil { saveImage(id, encoded) }
        }
        return project(row, depth: 0)
    }

    private mutating func saveImage(_ id: String, _ encoded: String) {
        guard encoded.utf8.count < 4_000_000, imageBytes < 24_000_000,
              let bytes = Data(base64Encoded: encoded), bytes.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) else { return }
        images[id] = bytes
        imageBytes += bytes.count
    }

    private mutating func project(_ raw: Any, depth: Int) -> TraceValue {
        guard depth < 64 else { return .string("[…]") }
        switch raw {
        case let object as [String: Any]:
            if let ref = object["$text"] as? String, let value = texts[ref] { return .string(value) }
            if let type = object["type"] as? String, ["reasoning", "thinking", "redacted_thinking"].contains(type) {
                return .object(["type": .string(type)])
            }
            var fields: [String: TraceValue] = [:]
            for (key, item) in object {
                let name = key.lowercased().filter(\.isLetter)
                if Self.privateFields.contains(name) || (name == "thinking" && item is String) { continue }
                if let string = item as? String,
                   (key == "data" && object["type"] as? String == "image") || string.hasPrefix("data:image/png;base64,") {
                    let id = "inline-\(images.count)"
                    saveImage(id, String(string.dropFirst(string.hasPrefix("data:") ? 22 : 0)))
                    fields[key] = .object(["$image": .string(id)])
                } else {
                    fields[key] = project(item, depth: depth + 1)
                }
            }
            return .object(fields)
        case let array as [Any]:
            return .array(array.map { project($0, depth: depth + 1) })
        case let string as String: return .string(Self.clean(string))
        case let number as NSNumber:
            if CFGetTypeID(number) == CFBooleanGetTypeID() { return .bool(number.boolValue) }
            return .number(number.doubleValue)
        default: return .null
        }
    }
}
