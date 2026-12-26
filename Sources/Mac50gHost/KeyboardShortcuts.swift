import Foundation

public struct HostKeyModifiers: OptionSet, Codable, Hashable, Sendable {
    public let rawValue: UInt8

    public init(rawValue: UInt8) { self.rawValue = rawValue }

    public static let shift = Self(rawValue: 1)
    public static let control = Self(rawValue: 2)
    public static let option = Self(rawValue: 4)
    public static let command = Self(rawValue: 8)
    public static let supported: Self = [.shift, .control, .option, .command]

    public init(from decoder: Decoder) throws {
        rawValue = try decoder.singleValueContainer().decode(UInt8.self)
        guard rawValue & ~Self.supported.rawValue == 0 else {
            throw KeyboardShortcutError.unsupportedModifiers(rawValue)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

public struct HostKeyStroke: Codable, Hashable, Sendable {
    public var keyCode: UInt16
    public var modifiers: HostKeyModifiers

    public init(keyCode: UInt16, modifiers: HostKeyModifiers = []) {
        self.keyCode = keyCode
        self.modifiers = modifiers
    }

    /// Physical keys, F keys, and ANSI/ISO/JIS positions. Exclude lone modifiers, media keys, and undefined codes.
    public static func isSupportedKeyCode(_ keyCode: UInt16) -> Bool {
        guard keyCode <= 126 else { return false }
        switch keyCode {
        case 52, 54...63, 66, 68, 70, 72...74, 77, 108, 110, 112:
            return false
        default:
            return true
        }
    }
}

public enum KeyboardShortcutMode: String, Codable, CaseIterable, Sendable {
    case followInterface
    case custom
}

public struct ShortcutBinding: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var stroke: HostKeyStroke
    public var target: HP50gKey

    public init(id: String = UUID().uuidString, stroke: HostKeyStroke, target: HP50gKey) {
        self.id = id
        self.stroke = stroke
        self.target = target
    }
}

public struct KeyboardShortcutConfiguration: Codable, Equatable, Sendable {
    public var schemaVersion: Int
    public var modelID: String
    public var mode: KeyboardShortcutMode
    public var defaultRevision: Int
    public var bindings: [ShortcutBinding]

    public init(
        schemaVersion: Int = 1,
        modelID: String = "hp50g",
        mode: KeyboardShortcutMode = .followInterface,
        defaultRevision: Int = 1,
        bindings: [ShortcutBinding] = []
    ) {
        self.schemaVersion = schemaVersion
        self.modelID = modelID
        self.mode = mode
        self.defaultRevision = defaultRevision
        self.bindings = bindings
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        schemaVersion = try values.decode(Int.self, forKey: .schemaVersion)
        modelID = try values.decode(String.self, forKey: .modelID)
        mode = try values.decode(KeyboardShortcutMode.self, forKey: .mode)
        defaultRevision = try values.decode(Int.self, forKey: .defaultRevision)
        bindings = try values.decode([ShortcutBinding].self, forKey: .bindings)
        try ShortcutResolver.validate(self)
    }

    public static func defaults(mode: KeyboardShortcutMode = .followInterface) -> Self {
        let entries: [(HP50gKey, [UInt16])] = [
            (.soft1, [122]), (.soft2, [120]), (.soft3, [99]),
            (.soft4, [118]), (.soft5, [96]), (.soft6, [97]),
            (.zero, [29, 82]), (.one, [18, 83]), (.two, [19, 84]),
            (.three, [20, 85]), (.four, [21, 86]), (.five, [23, 87]),
            (.six, [22, 88]), (.seven, [26, 89]), (.eight, [28, 91]),
            (.nine, [25, 92]), (.decimal, [47, 65]), (.enter, [36, 76]),
            (.add, [24, 69]), (.subtract, [27, 78]), (.multiply, [67]),
            (.divide, [44, 75]), (.next, [48]), (.space, [49]),
            (.backspace, [51]), (.on, [53]), (.left, [123]),
            (.right, [124]), (.down, [125]), (.up, [126])
        ]
        var bindings = entries.flatMap { target, keyCodes in
            keyCodes.map { defaultBinding(keyCode: $0, target: target) }
        }
        bindings.append(defaultBinding(keyCode: 28, modifiers: .shift, target: .multiply))
        bindings.append(defaultBinding(keyCode: 24, modifiers: .shift, target: .add))
        return Self(mode: mode, bindings: bindings)
    }

    /// Reuse the ID for the same target and combination. Replacing another target needs explicit permission.
    public func setting(
        stroke: HostKeyStroke,
        target: HP50gKey,
        replacingConflict: Bool = false
    ) throws -> Self {
        try ShortcutResolver.validate(self)
        var result = self
        if let index = result.bindings.firstIndex(where: { $0.stroke == stroke }) {
            let existing = result.bindings[index]
            guard existing.target != target else { return self }
            guard replacingConflict else {
                throw KeyboardShortcutError.conflict(stroke: stroke, existingTarget: existing.target)
            }
            result.bindings[index].target = target
        } else {
            result.bindings.append(ShortcutBinding(stroke: stroke, target: target))
        }
        try ShortcutResolver.validate(result)
        return result
    }

    public func removing(bindingID: String) -> Self {
        var result = self
        result.bindings.removeAll { $0.id == bindingID }
        return result
    }

    public func restoringDefaults(
        for target: HP50gKey? = nil,
        replacingConflicts: Bool = false
    ) throws -> Self {
        try ShortcutResolver.validate(self)
        guard let target else {
            let defaults = Self.defaults(mode: mode)
            if !replacingConflicts {
                for binding in defaults.bindings {
                    if let existing = bindings.first(where: {
                        $0.stroke == binding.stroke && $0.target != binding.target
                    }) {
                        throw KeyboardShortcutError.conflict(
                            stroke: binding.stroke, existingTarget: existing.target
                        )
                    }
                }
            }
            return defaults
        }
        var result = self
        result.bindings.removeAll { $0.target == target }
        for binding in Self.defaults().bindings where binding.target == target {
            if let index = result.bindings.firstIndex(where: { $0.stroke == binding.stroke }) {
                guard replacingConflicts else {
                    throw KeyboardShortcutError.conflict(
                        stroke: binding.stroke, existingTarget: result.bindings[index].target
                    )
                }
                result.bindings.remove(at: index)
            }
            // A user may have reassigned a default binding. Restore must avoid IDs already held by another record.
            var restored = binding
            if result.bindings.contains(where: { $0.id == restored.id }) {
                restored.id = UUID().uuidString
            }
            result.bindings.append(restored)
        }
        try ShortcutResolver.validate(result)
        return result
    }

    private static func defaultBinding(
        keyCode: UInt16,
        modifiers: HostKeyModifiers = [],
        target: HP50gKey
    ) -> ShortcutBinding {
        ShortcutBinding(
            id: "default-1-\(keyCode)-\(modifiers.rawValue)",
            stroke: HostKeyStroke(keyCode: keyCode, modifiers: modifiers),
            target: target
        )
    }
}

public struct ShortcutResolver: Sendable {
    private let targets: [HostKeyStroke: HP50gKey]

    public init(
        configuration: KeyboardShortcutConfiguration,
        reserved: Set<HostKeyStroke> = []
    ) throws {
        try Self.validate(configuration, reserved: reserved)
        targets = Dictionary(uniqueKeysWithValues: configuration.bindings.map { ($0.stroke, $0.target) })
    }

    public func target(for stroke: HostKeyStroke) -> HP50gKey? { targets[stroke] }

    public static func validate(
        _ configuration: KeyboardShortcutConfiguration,
        reserved: Set<HostKeyStroke> = []
    ) throws {
        guard configuration.schemaVersion == 1 else {
            throw KeyboardShortcutError.unsupportedSchemaVersion(configuration.schemaVersion)
        }
        guard configuration.modelID == "hp50g" else {
            throw KeyboardShortcutError.unsupportedModel(configuration.modelID)
        }
        guard configuration.defaultRevision == 1 else {
            throw KeyboardShortcutError.unsupportedDefaultRevision(configuration.defaultRevision)
        }
        var identifiers: Set<String> = []
        var strokes: Set<HostKeyStroke> = []
        for binding in configuration.bindings {
            guard !binding.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw KeyboardShortcutError.emptyBindingID
            }
            guard identifiers.insert(binding.id).inserted else {
                throw KeyboardShortcutError.duplicateBindingID(binding.id)
            }
            guard HostKeyStroke.isSupportedKeyCode(binding.stroke.keyCode) else {
                throw KeyboardShortcutError.unsupportedKeyCode(binding.stroke.keyCode)
            }
            let modifiers = binding.stroke.modifiers.rawValue
            guard modifiers & ~HostKeyModifiers.supported.rawValue == 0 else {
                throw KeyboardShortcutError.unsupportedModifiers(modifiers)
            }
            guard strokes.insert(binding.stroke).inserted else {
                throw KeyboardShortcutError.duplicateStroke(binding.stroke)
            }
            guard !reserved.contains(binding.stroke) else {
                throw KeyboardShortcutError.reservedStroke(binding.stroke)
            }
        }
    }
}

public enum KeyboardShortcutError: Error, Equatable, LocalizedError, Sendable {
    case unsupportedSchemaVersion(Int)
    case unsupportedDefaultRevision(Int)
    case unsupportedModel(String)
    case unsupportedKeyCode(UInt16)
    case unsupportedModifiers(UInt8)
    case emptyBindingID
    case duplicateBindingID(String)
    case duplicateStroke(HostKeyStroke)
    case reservedStroke(HostKeyStroke)
    case conflict(stroke: HostKeyStroke, existingTarget: HP50gKey)

    public var errorDescription: String? {
        switch self {
        case .unsupportedSchemaVersion(let version): return "Unsupported shortcut schema version: \(version)."
        case .unsupportedDefaultRevision(let version): return "Unsupported default shortcut revision: \(version)."
        case .unsupportedModel(let model): return "Unsupported calculator model: \(model)."
        case .unsupportedKeyCode(let keyCode): return "Unsupported physical key code: \(keyCode)."
        case .unsupportedModifiers(let flags): return "Unsupported modifier bits: \(flags)."
        case .emptyBindingID: return "A shortcut binding has an empty identifier."
        case .duplicateBindingID(let id): return "Duplicate shortcut binding identifier: \(id)."
        case .duplicateStroke: return "More than one binding uses the same shortcut."
        case .reservedStroke: return "This shortcut is reserved by an application command."
        case .conflict(_, let target): return "This shortcut is already assigned to \(target.rawValue)."
        }
    }
}
