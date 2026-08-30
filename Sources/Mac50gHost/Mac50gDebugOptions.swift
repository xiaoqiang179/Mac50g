import Foundation

public struct Mac50gDebugOptions: Equatable, Sendable {
    public static let maximumDelayMilliseconds: UInt64 = 60_000

    public let keyNames: [String]
    public let hostKeyboardScriptPath: String?
    public let dumpPaths: [String]
    public let printerDumpPaths: [String]
    public let startupDelayMilliseconds: UInt64
    public let settleDelayMilliseconds: UInt64
    public let timeoutMilliseconds: UInt64
    public let resetMemory: Bool
    public let usePersistedState: Bool
    public let clearPrinter: Bool
    public let exitAfterCommands: Bool

    public var isEnabled: Bool {
        !keyNames.isEmpty ||
            hostKeyboardScriptPath != nil ||
            !dumpPaths.isEmpty ||
            !printerDumpPaths.isEmpty ||
            resetMemory ||
            usePersistedState ||
            clearPrinter ||
            exitAfterCommands
    }

    public static func parse(arguments: [String]) throws -> Self {
        var keyNames: [String] = []
        var hostKeyboardScriptPath: String?
        var dumpPaths: [String] = []
        var printerDumpPaths: [String] = []
        var startupDelayMilliseconds: UInt64 = 1_000
        var settleDelayMilliseconds: UInt64 = 250
        var timeoutMilliseconds: UInt64 = 15_000
        var resetMemory = false
        var usePersistedState = false
        var clearPrinter = false
        var exitAfterCommands = false
        var index = 0

        while index < arguments.count {
            switch arguments[index] {
            case "--debug-host-keyboard":
                hostKeyboardScriptPath = try value(after: index, in: arguments)
                index += 2
            case "--debug-key":
                let value = try value(after: index, in: arguments)
                keyNames.append(value)
                index += 2
            case "--debug-dump-lcd":
                dumpPaths.append(try value(after: index, in: arguments))
                index += 2
            case "--debug-dump-printer":
                printerDumpPaths.append(try value(after: index, in: arguments))
                index += 2
            case "--debug-wait-ms":
                let value = try value(after: index, in: arguments)
                startupDelayMilliseconds = try delay(value, option: arguments[index])
                index += 2
            case "--debug-settle-ms":
                let value = try value(after: index, in: arguments)
                settleDelayMilliseconds = try delay(value, option: arguments[index])
                index += 2
            case "--debug-timeout-ms":
                let value = try value(after: index, in: arguments)
                timeoutMilliseconds = try delay(value, option: arguments[index])
                index += 2
            case "--debug-reset-memory":
                resetMemory = true
                index += 1
            case "--debug-use-state":
                usePersistedState = true
                index += 1
            case "--debug-clear-printer":
                clearPrinter = true
                index += 1
            case "--debug-exit":
                exitAfterCommands = true
                index += 1
            case let option where option.hasPrefix("--debug-"):
                throw Mac50gDebugOptionsError.unknownOption(option)
            default:
                index += 1
            }
        }

        return Self(
            keyNames: keyNames,
            hostKeyboardScriptPath: hostKeyboardScriptPath,
            dumpPaths: dumpPaths,
            printerDumpPaths: printerDumpPaths,
            startupDelayMilliseconds: startupDelayMilliseconds,
            settleDelayMilliseconds: settleDelayMilliseconds,
            timeoutMilliseconds: timeoutMilliseconds,
            resetMemory: resetMemory,
            usePersistedState: usePersistedState,
            clearPrinter: clearPrinter,
            exitAfterCommands: exitAfterCommands
        )
    }

    private static func value(
        after index: Int,
        in arguments: [String]
    ) throws -> String {
        let valueIndex = index + 1
        guard arguments.indices.contains(valueIndex),
              !arguments[valueIndex].hasPrefix("--") else {
            throw Mac50gDebugOptionsError.missingValue(arguments[index])
        }
        return arguments[valueIndex]
    }

    private static func delay(_ value: String, option: String) throws -> UInt64 {
        guard let milliseconds = UInt64(value),
              milliseconds <= maximumDelayMilliseconds else {
            throw Mac50gDebugOptionsError.invalidDelay(option, value)
        }
        return milliseconds
    }
}

public enum Mac50gDebugOptionsError: LocalizedError, Equatable {
    case missingValue(String)
    case invalidDelay(String, String)
    case unknownOption(String)

    public var errorDescription: String? {
        switch self {
        case .missingValue(let option):
            return "Missing value for \(option)."
        case .invalidDelay(let option, let value):
            return "Invalid delay for \(option): \(value); expected 0...\(Mac50gDebugOptions.maximumDelayMilliseconds)."
        case .unknownOption(let option):
            return "Unknown Mac50g debug option: \(option)."
        }
    }
}
