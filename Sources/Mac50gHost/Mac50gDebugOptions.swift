import Emu48LegacyCore
import Foundation

public struct Mac50gDebugOptions: Equatable, Sendable {
    public static let maximumDelayMilliseconds: UInt64 = 60_000

    public let model: HPEmu48LegacyModel
    let isolatedROMPath: String?
    let postKeyDelayMilliseconds: [Int: UInt64]
    public let keyNames: [String]
    public let hostKeyboardScriptPath: String?
    public let dumpPaths: [String]
    public let sandboxDumpPaths: [String]
    public let copyToSandbox: Bool
    public let sandboxCheckpointKey: HP50gKey?
    public let printerDumpPaths: [String]
    public let startupDelayMilliseconds: UInt64
    public let settleDelayMilliseconds: UInt64
    public let timeoutMilliseconds: UInt64
    public let resetMemory: Bool
    public let usePersistedState: Bool
    public let clearPrinter: Bool
    public let exitAfterCommands: Bool

    public var isEnabled: Bool {
        isolatedROMPath != nil ||
            !keyNames.isEmpty ||
            hostKeyboardScriptPath != nil ||
            !dumpPaths.isEmpty ||
            !sandboxDumpPaths.isEmpty ||
            !printerDumpPaths.isEmpty ||
            resetMemory ||
            usePersistedState ||
            clearPrinter ||
            exitAfterCommands
    }

    public static func parse(arguments: [String]) throws -> Self {
        // Only standalone debugging takes over the command. AppDelegate handles --rom and other normal launch options.
        let isolated = arguments.contains("--debug-model")
        var model = HPEmu48LegacyModel50g
        var isolatedROMPath: String?
        var postKeyDelayMilliseconds = [Int: UInt64]()
        var seen = Set<String>()
        var keyNames: [String] = []
        var hostKeyboardScriptPath: String?
        var dumpPaths: [String] = []
        var sandboxDumpPaths: [String] = []
        var copyToSandbox = false
        var sandboxCheckpointKey: HP50gKey?
        var printerDumpPaths: [String] = []
        var startupDelayMilliseconds: UInt64 = 1_000
        var settleDelayMilliseconds: UInt64 = isolated ? 500 : 250
        var timeoutMilliseconds: UInt64 = 15_000
        var resetMemory = false
        var usePersistedState = false
        var clearPrinter = false
        var exitAfterCommands = false
        var index = 0

        while index < arguments.count {
            let option = arguments[index]
            if isolated, option != "--debug-key", option != "--debug-dump-lcd",
               option != "--debug-wait-ms" || keyNames.isEmpty,
               !seen.insert(option).inserted {
                throw Mac50gDebugOptionsError.duplicateOption(option)
            }
            switch option {
            case "--model" where !isolated:
                guard seen.insert(option).inserted else {
                    throw Mac50gDebugOptionsError.duplicateOption(option)
                }
                let name = try value(after: index, in: arguments)
                switch name.lowercased() {
                case "48gx": model = HPEmu48LegacyModel48GX
                case "50g": model = HPEmu48LegacyModel50g
                default: throw Mac50gDebugOptionsError.unsupportedModel(name)
                }
                index += 2
            case "--debug-model":
                let name = try value(after: index, in: arguments)
                guard name.lowercased() == "48gx" else {
                    throw Mac50gDebugOptionsError.unsupportedModel(name)
                }
                model = HPEmu48LegacyModel48GX
                index += 2
            case "--rom" where isolated:
                isolatedROMPath = try value(after: index, in: arguments)
                index += 2
            case "--debug-host-keyboard" where !isolated:
                hostKeyboardScriptPath = try value(after: index, in: arguments)
                index += 2
            case "--debug-key":
                let value = try value(after: index, in: arguments)
                keyNames.append(value)
                index += 2
            case "--debug-dump-lcd":
                dumpPaths.append(try value(after: index, in: arguments))
                index += 2
            case "--debug-dump-sandbox-lcd" where !isolated:
                sandboxDumpPaths.append(try value(after: index, in: arguments))
                index += 2
            case "--debug-copy-to-sandbox" where !isolated:
                guard !copyToSandbox else { throw Mac50gDebugOptionsError.duplicateOption(option) }
                copyToSandbox = true
                index += 1
            case "--debug-sandbox-checkpoint-key" where !isolated:
                guard sandboxCheckpointKey == nil else { throw Mac50gDebugOptionsError.duplicateOption(option) }
                let name = try value(after: index, in: arguments)
                guard let key = HP50gKey.debugKey(named: name) else {
                    throw Mac50gDebugOptionsError.invalidSandboxKey(name)
                }
                sandboxCheckpointKey = key
                index += 2
            case "--debug-dump-printer" where !isolated:
                printerDumpPaths.append(try value(after: index, in: arguments))
                index += 2
            case "--debug-wait-ms":
                let value = try value(after: index, in: arguments)
                let milliseconds = try delay(value, option: option)
                if isolated, let key = keyNames.indices.last {
                    // Allow one standalone delay after each key release, such as confirmation of the cold-boot prompt.
                    guard postKeyDelayMilliseconds[key] == nil else {
                        throw Mac50gDebugOptionsError.duplicateOption(option)
                    }
                    postKeyDelayMilliseconds[key] = milliseconds
                } else {
                    startupDelayMilliseconds = milliseconds
                }
                index += 2
            case "--debug-settle-ms":
                let value = try value(after: index, in: arguments)
                settleDelayMilliseconds = try delay(value, option: arguments[index])
                index += 2
            case "--debug-timeout-ms":
                let value = try value(after: index, in: arguments)
                timeoutMilliseconds = try delay(value, option: arguments[index])
                index += 2
            case "--debug-reset-memory" where !isolated:
                resetMemory = true
                index += 1
            case "--debug-use-state" where !isolated:
                usePersistedState = true
                index += 1
            case "--debug-clear-printer" where !isolated:
                clearPrinter = true
                index += 1
            case "--debug-exit":
                exitAfterCommands = true
                index += 1
            case let option where isolated || option.hasPrefix("--debug-"):
                throw Mac50gDebugOptionsError.unknownOption(option)
            default:
                index += 1
            }
        }

        if isolated && (isolatedROMPath ?? "").isEmpty {
            throw Mac50gDebugOptionsError.missingValue("--rom")
        }
        if !isolated && model == HPEmu48LegacyModel48GX {
            if let flag = arguments.first(where: { $0.hasPrefix("--debug-") }) {
                throw Mac50gDebugOptionsError.incompatibleGXOption(flag)
            }
            for flag in ["--rom", "--kml"] {
                let matches = arguments.indices.filter { arguments[$0] == flag }
                if matches.count > 1 { throw Mac50gDebugOptionsError.duplicateOption(flag) }
                if let index = matches.first { _ = try value(after: index, in: arguments) }
            }
        }
        // Reject unsafe combinations before AppKit can load a saved machine or send foreground input.
        if copyToSandbox {
            guard !sandboxDumpPaths.isEmpty else {
                throw Mac50gDebugOptionsError.requiresOption("--debug-copy-to-sandbox", "--debug-dump-sandbox-lcd")
            }
            guard !resetMemory, !usePersistedState else {
                throw Mac50gDebugOptionsError.persistedSandboxCopy
            }
        } else if sandboxCheckpointKey != nil {
            throw Mac50gDebugOptionsError.requiresOption("--debug-sandbox-checkpoint-key", "--debug-copy-to-sandbox")
        }
        return Self(
            model: model,
            isolatedROMPath: isolatedROMPath,
            postKeyDelayMilliseconds: postKeyDelayMilliseconds,
            keyNames: keyNames,
            hostKeyboardScriptPath: hostKeyboardScriptPath,
            dumpPaths: dumpPaths,
            sandboxDumpPaths: sandboxDumpPaths,
            copyToSandbox: copyToSandbox,
            sandboxCheckpointKey: sandboxCheckpointKey,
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
    case duplicateOption(String)
    case unsupportedModel(String)
    case incompatibleGXOption(String)
    case invalidKey(String)
    case requiresOption(String, String)
    case persistedSandboxCopy
    case invalidSandboxKey(String)

    public var errorDescription: String? {
        switch self {
        case .missingValue(let option):
            return "Missing value for \(option)."
        case .invalidDelay(let option, let value):
            return "Invalid delay for \(option): \(value); expected 0...\(Mac50gDebugOptions.maximumDelayMilliseconds)."
        case .unknownOption(let option):
            return "Unknown Mac50g debug option: \(option)."
        case .duplicateOption(let option):
            return "Duplicate option \(option)."
        case .unsupportedModel(let model):
            return "Unsupported model '\(model)'. Use --model 50g, --model 48gx or --debug-model 48gx."
        case .incompatibleGXOption(let flag):
            return "\(flag) cannot be used with --model 48gx. Use --rom for the window or --debug-model 48gx for LCD dumps."
        case .invalidKey(let key):
            return "Invalid 48GX key '\(key)'. Use a key name or an output row and input mask such as 2:0x04."
        case .requiresOption(let option, let required):
            return "\(option) requires \(required)."
        case .persistedSandboxCopy:
            return "--debug-copy-to-sandbox cannot be used with --debug-use-state or --debug-reset-memory."
        case .invalidSandboxKey(let key):
            return "Invalid HP 50g key '\(key)' for --debug-sandbox-checkpoint-key."
        }
    }
}
