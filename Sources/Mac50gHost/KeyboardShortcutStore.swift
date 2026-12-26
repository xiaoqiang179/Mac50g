import Foundation

public struct KeyboardShortcutLoadResult: Equatable, Sendable {
    public let configuration: KeyboardShortcutConfiguration
    public let warning: String?
}

/// Store shortcuts separately from ROMs, skins, and snapshots. Preserve the original preferences on read failure.
public final class KeyboardShortcutStore {
    public static let maximumDataSize = 1_048_576
    public static let maximumBindingCount = 1_024

    private let defaults: UserDefaults
    private let key: String

    public init(defaults: UserDefaults = .standard, key: String = "KeyboardShortcuts") {
        self.defaults = defaults
        self.key = key
    }

    public func load() -> KeyboardShortcutLoadResult {
        guard let storedValue = defaults.object(forKey: key) else {
            return KeyboardShortcutLoadResult(configuration: .defaults(), warning: nil)
        }
        do {
            guard let data = storedValue as? Data else {
                throw StoreError.invalidStoredValue
            }
            try Self.validateSize(data)
            let configuration = try JSONDecoder().decode(KeyboardShortcutConfiguration.self, from: data)
            try Self.validate(configuration)
            return KeyboardShortcutLoadResult(configuration: configuration, warning: nil)
        } catch {
            let detail = String(error.localizedDescription.prefix(256))
            return KeyboardShortcutLoadResult(
                configuration: .defaults(mode: .followInterface),
                warning: "Saved keyboard shortcuts could not be loaded. Following the current interface. "
                    + "The saved configuration has not been changed. \(detail)"
            )
        }
    }

    public func save(_ configuration: KeyboardShortcutConfiguration) throws {
        try Self.validate(configuration)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(configuration)
        try Self.validateSize(data)
        // Publish one Data value after validation and encoding so an error leaves the old configuration intact.
        defaults.set(data, forKey: key)
    }

    private static func validate(_ configuration: KeyboardShortcutConfiguration) throws {
        guard configuration.bindings.count <= maximumBindingCount else {
            throw StoreError.tooManyBindings(configuration.bindings.count)
        }
        try ShortcutResolver.validate(configuration)
    }

    private static func validateSize(_ data: Data) throws {
        guard data.count <= maximumDataSize else {
            throw StoreError.dataTooLarge(data.count)
        }
    }

    public enum StoreError: Error, Equatable, LocalizedError {
        case invalidStoredValue
        case dataTooLarge(Int)
        case tooManyBindings(Int)

        public var errorDescription: String? {
            switch self {
            case .invalidStoredValue:
                return "The saved keyboard preference is not JSON data."
            case .dataTooLarge:
                return "Keyboard shortcut data exceeds the 1 MB limit."
            case .tooManyBindings:
                return "Keyboard shortcuts exceed the 1,024 binding limit."
            }
        }
    }
}
