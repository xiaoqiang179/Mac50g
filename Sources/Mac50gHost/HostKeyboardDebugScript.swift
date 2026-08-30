import Foundation

/// Deterministic host-input fixture. It never writes user preferences or machine snapshots.
public struct HostKeyboardDebugScript: Codable, Sendable {
    public struct Event: Codable, Sendable {
        public enum Kind: String, Codable, Sendable { case down, up, modifiers, wait, cancel }
        public let kind: Kind
        public let keyCode: UInt16?
        public let modifiers: HostKeyModifiers?
        public let milliseconds: UInt64?
    }
    public let configuration: KeyboardShortcutConfiguration?
    public let events: [Event]

    public static func decode(_ data: Data) throws -> Self {
        guard data.count <= 1_048_576 else { throw ValidationError.invalidScript }
        let script = try JSONDecoder().decode(Self.self, from: data)
        guard script.events.count <= 1_000 else { throw ValidationError.invalidScript }
        if let configuration = script.configuration {
            try ShortcutResolver.validate(configuration)
            guard configuration.mode == .custom else { throw ValidationError.customModeRequired }
        }
        var duration: UInt64 = 0
        for event in script.events {
            switch event.kind {
            case .down, .up:
                guard let code = event.keyCode, HostKeyStroke.isSupportedKeyCode(code),
                      event.milliseconds == nil else { throw ValidationError.invalidScript }
            case .modifiers:
                guard event.modifiers != nil, event.keyCode == nil, event.milliseconds == nil else {
                    throw ValidationError.invalidScript
                }
            case .wait:
                guard let milliseconds = event.milliseconds, milliseconds <= 60_000,
                      event.keyCode == nil, event.modifiers == nil else { throw ValidationError.invalidScript }
                duration += milliseconds
                guard duration <= 60_000 else { throw ValidationError.invalidScript }
            case .cancel:
                guard event.keyCode == nil, event.modifiers == nil, event.milliseconds == nil else {
                    throw ValidationError.invalidScript
                }
            }
        }
        return script
    }

    public enum ValidationError: Error, LocalizedError {
        case invalidScript, customModeRequired
        public var errorDescription: String? {
            switch self {
            case .invalidScript: "Invalid host keyboard script; limit 1 MB, 1,000 events and 60 seconds of waits."
            case .customModeRequired: "Host keyboard scripts require Custom keyboard mode."
            }
        }
    }
}
