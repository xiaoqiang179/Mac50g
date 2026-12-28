import Foundation
import Mac50gHost

/// The trusted transport adds the owner. No remote field can select a device or provide a machine image.
struct SandboxAgentRequest: Decodable {
    enum Action {
        case start(copyTask: UUID?), observe, save, restore(String), restart, close
        case run([SandboxSegment])
        case handoff(Source, openDocument: Bool)
    }

    struct Source {
        let instance, session: UUID
        let revision, sequence: UInt64
    }

    let owner: SandboxOwner
    let action: Action

    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: Field.self)
        let conversation = try fields.decode(UUID.self, forKey: "conversation")
        let task = try fields.decode(UInt64.self, forKey: "task")
        // Task revisions make a round trip through JavaScript.
        guard (1...9_007_199_254_740_991).contains(task) else { throw SandboxError.invalidFrame }
        owner = SandboxOwner(conversationID: conversation, taskRevision: task)
        let common = ["conversation", "task", "action"]
        let name = try fields.decode(String.self, forKey: "action")
        switch name {
        case "start":
            if fields.contains("copy") {
                try fields.only(common + ["copy", "controlTaskID"])
                guard try fields.decode(Bool.self, forKey: "copy") else { throw SandboxError.invalidFrame }
                action = .start(copyTask: try fields.decode(UUID.self, forKey: "controlTaskID"))
            } else {
                try fields.only(common)
                action = .start(copyTask: nil)
            }
        case "observe": try fields.only(common); action = .observe
        case "save": try fields.only(common); action = .save
        case "restart": try fields.only(common); action = .restart
        case "close": try fields.only(common); action = .close
        case "verify", "document":
            // These fields can only narrow the active route. Paths and snapshots are native-only.
            try fields.only(common + ["instance", "session", "revision", "sequence"])
            let source = try Source(instance: fields.decode(UUID.self, forKey: "instance"),
                                    session: fields.decode(UUID.self, forKey: "session"),
                                    revision: fields.decode(UInt64.self, forKey: "revision"),
                                    sequence: fields.decode(UInt64.self, forKey: "sequence"))
            guard source.sequence > 0 else { throw SandboxError.invalidFrame }
            action = .handoff(source, openDocument: name == "document")
        case "restore":
            try fields.only(common + ["checkpoint"])
            action = .restore(try fields.decode(String.self, forKey: "checkpoint"))
        case "run":
            try fields.only(common + ["segments"])
            let segments = try fields.decode([Segment].self, forKey: "segments").map(\.value)
            try SandboxSegment.validate(segments)
            action = .run(segments)
        case "program":
            let operation = try fields.decode(String.self, forKey: "operation")
            try fields.only(common + ["operation"] + (["enter", "insert"].contains(operation) ? ["text"] : []))
            switch operation {
            case "enter": action = .run(try SandboxUserRPL.enter(fields.decode(String.self, forKey: "text")))
            case "insert": action = .run([try SandboxUserRPL.insert(fields.decode(String.self, forKey: "text"))])
            case "edit": action = .run([SandboxUserRPL.edit])
            case "finish": action = .run([SandboxUserRPL.finish])
            case "evaluate": action = .run([SandboxUserRPL.evaluate])
            default: throw SandboxError.invalidBatch
            }
        default: throw SandboxError.invalidFrame
        }
    }

    private struct Segment: Decodable {
        let value: SandboxSegment

        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: Field.self)
            try fields.only(["gestures", "expecting"])
            let gestures = try fields.decode([Gesture].self, forKey: "gestures").map(\.value)
            if fields.contains("expecting") {
                let expected = try fields.nestedContainer(keyedBy: Field.self, forKey: "expecting")
                try expected.only(["kind", "modifiers", "label", "focus"])
                if expected.contains("focus") {
                    let focus = try expected.nestedContainer(keyedBy: Field.self, forKey: "focus")
                    try focus.only(["text", "x", "y", "width", "height"])
                }
            }
            value = SandboxSegment(gestures: gestures,
                                   expecting: try fields.decodeIfPresent(SandboxExpectation.self, forKey: "expecting"))
        }
    }

    private struct Gesture: Decodable {
        let value: SandboxGesture

        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: Field.self)
            try fields.only(["key", "chord", "ms"])
            let duration = try fields.decodeIfPresent(Int.self, forKey: "ms")
            guard fields.contains("key") != fields.contains("chord") else { throw SandboxError.invalidGesture }
            if fields.contains("key") {
                let key = try fields.decode(HP50gKey.self, forKey: "key")
                value = duration.map { .hold(key, milliseconds: $0) } ?? .tap(key)
            } else {
                value = .chord(try fields.decode([HP50gKey].self, forKey: "chord"), milliseconds: duration ?? 60)
            }
        }
    }
}

// A fixed CodingKeys enum would silently discard unknown fields before the boundary could reject them.
private struct Field: CodingKey, ExpressibleByStringLiteral {
    let stringValue: String
    var intValue: Int? { nil }
    init(stringValue: String) { self.stringValue = stringValue }
    init(stringLiteral value: String) { stringValue = value }
    init?(intValue: Int) { return nil }
}

private extension KeyedDecodingContainer where Key == Field {
    func only(_ names: [String]) throws {
        for field in allKeys {
            guard names.contains(field.stringValue), try !decodeNil(forKey: field) else {
                throw SandboxError.invalidFrame
            }
        }
    }
}
