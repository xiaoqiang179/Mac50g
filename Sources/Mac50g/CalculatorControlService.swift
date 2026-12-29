import Emu48LegacyCore
import Foundation
import Mac50gHost

// Local JSON-RPC 2.0 interface for external clients such as AI/MCP agents. Requests and replies
// use newline-delimited JSON over a Unix domain socket. Expose only approved tools and keep
// memory, files, and core globals private.

enum ControlJSONValue: Codable, Equatable, Sendable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case null
    case array([ControlJSONValue])
    case object([String: ControlJSONValue])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null; return }
        if let value = try? container.decode(Bool.self) { self = .bool(value); return }
        if let value = try? container.decode(Double.self) { self = .number(value); return }
        if let value = try? container.decode(String.self) { self = .string(value); return }
        if let value = try? container.decode([ControlJSONValue].self) { self = .array(value); return }
        if let value = try? container.decode([String: ControlJSONValue].self) { self = .object(value); return }
        throw DecodingError.dataCorruptedError(
            in: container, debugDescription: "unsupported JSON value")
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .null: try container.encodeNil()
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }
}

struct ControlRequest: Decodable, Sendable {
    let jsonrpc: String
    let id: Int?
    let method: String
    let params: [String: ControlJSONValue]?
}

struct ControlErrorObject: Codable, Sendable {
    let code: Int
    let message: String
}

struct ControlResponse: Codable, Sendable {
    let jsonrpc: String
    let id: Int?
    let result: ControlJSONValue?
    let error: ControlErrorObject?
}

struct ControlRequestError: Error {
    let code: Int
    let message: String

    static func invalidParams(_ message: String) -> ControlRequestError {
        ControlRequestError(code: -32602, message: message)
    }

    static func methodNotFound(_ method: String) -> ControlRequestError {
        ControlRequestError(code: -32601, message: "unknown method \(method)")
    }

    static func internalError(_ message: String) -> ControlRequestError {
        ControlRequestError(code: -32603, message: message)
    }
}

/// Thread-safe calculator host implemented directly by EmulatorSession. The control handler
/// can call these methods from any queue.
protocol CalculatorControlHost: AnyObject {
    var controlSpeedMultiplier: Double { get }
    func isROMLoaded() -> Bool
    func copyControlState() -> (state: HPEmu48LegacyProbeState, keyboardPending: Bool)
    func copyLCDPixels() -> [UInt8]?
    func copyCalculatorReadback() -> CalculatorReadback
    func readStackDepth() -> (HPEmu48LegacyStatus, UInt32)
    func readStackLevel(
        _ level: UInt32,
        capacity: Int
    ) -> (HPEmu48LegacyStatus, [UInt8])
    /// Raw protocol bytes for the current HP 82240B roll. Nil means the printer pipeline is unavailable.
    func copyPrinterRawDataForControl() -> Data?
    /// Inject a tap with `holdMilliseconds` measured in calculator milliseconds at any speed.
    /// At 1× this equals wall time. At N× the wall-clock hold is 1/N as long so a short press
    /// cannot trigger excessive repeats in a faster ROM.
    func enqueueControlTap(_ key: HP50gKey, holdMilliseconds: UInt64, sessionID: UUID?) -> Bool
    /// Set a key down (`down=true`) or release it (`down=false`) without automatic release.
    /// Separate sources allow chords such as holding leftShift while pressing F1.
    /// Repeated presses or releases are idempotent and produce no extra edges.
    func holdKey(_ key: HP50gKey, down: Bool)
    func cancelKeyboardInput()
    /// Release only AI/control and tap sources.
    func cancelControlKeyboardInput()
    /// A queue acknowledgement alone cannot establish that all physical keys are up.
    func confirmKeyboardRelease() -> Bool
    /// Release only user keyboard sources.
    func cancelUserKeyboardInput()
}

extension EmulatorSession: CalculatorControlHost {}

/// LCD framebuffer recognizer. Defaults to Vision and accepts a deterministic implementation in tests.
typealias DisplayTextRecognizer = (
    _ pixels: [UInt8],
    _ width: Int,
    _ height: Int
) throws -> LCDTextRecognitionResult

/// Press and release feedback crosses the control queue and main thread, so it must be `@Sendable`.
typealias KeyVisualFeedback = @Sendable (HP50gKey, Bool) -> Void
typealias ClearVisualFeedback = @Sendable () -> Void
typealias VisualReleaseScheduler =
    @Sendable (TimeInterval, @escaping @Sendable () -> Void) -> Void

extension Notification.Name {
    /// Notify the UI when an external AI/MCP client injects a press or release via `press_keys`.
    /// `userInfo` carries `key` (HP50gKey) and `pressed` (Bool).
    static let mac50gControlKeyVisualState = Notification.Name(
        "Mac50g.ControlKeyVisualState"
    )
    /// AI tasks lock or release normal keyboard input. `userInfo["locked"]` is a Bool.
    static let mac50gControlUserInputLock = Notification.Name(
        "Mac50g.ControlUserInputLock"
    )
}

typealias UserInputLockFeedback = @Sendable (Bool) -> Void

enum ForegroundControlPhase: Sendable {
    case idle, operating, releasing
}

/// Translate JSON-RPC requests into host calls and replies in independently testable logic.
// The gate protects mutable session state. The host receives key events through a thread-safe mailbox.
final class CalculatorControlHandler: @unchecked Sendable {
    private static let lcdWidth = HPEmu48LegacyLCDWidth
    private static let lcdHeight = HPEmu48LegacyLCDHeight
    private static let lcdScale = 6
    private static let maximumKeysPerRequest = 256
    private static let maximumIntervalMilliseconds: UInt64 = 5_000
    private static let maximumHoldMilliseconds: UInt64 = 2_000
    private static let defaultLockMilliseconds: UInt64 = 180_000
    private static let maximumLockMilliseconds: UInt64 = 3_600_000
    private static let maximumObjectNibbles = 0x100000

    private let host: CalculatorControlHost
    private let recognizeDisplayText: DisplayTextRecognizer
    private let visualKeyFeedback: KeyVisualFeedback
    private let clearVisualFeedback: ClearVisualFeedback
    private let scheduleVisualRelease: VisualReleaseScheduler
    /// Tests can inject an interval wait. The default condition wait is interruptible by `cancel`.
    private let waitForKeyInterval: (@Sendable (TimeInterval) -> Void)?
    private let keyByName: [String: HP50gKey]
    private let keyNameList: [String]
    /// Serialize key sequences and control state, releasing the gate during waits for `cancel` and screen reads.
    private let gate = NSCondition()
    private var retired = false
    private var documentSwitch: UUID?
    private var pressEpoch = 0
    private var pressActive = false
    // Bind a new batch only to a stable start under this lock. Committed batches allow read-only review after reconnect.
    private var inputBaseline: (session: UUID, input: ControlInputProgress)?
    private var lastWrite: (session: UUID, id: String, start: ControlInputProgress, count: Int)?
    /// Externally held keys used for idempotence, visual feedback, and `heldKeys` reporting.
    private var heldKeys: Set<HP50gKey> = []
    /// The input lock belongs to the acquisition that received its token. Only expiry or the owner’s unlock releases it.
    private var userInputLocked: Bool { lockToken != nil }
    private var lockToken: String?
    private var inputStopped = false
    private var lockExpiresAt: Date?
    private var lockExpiration: DispatchWorkItem?
    // The private channel registers a task before inference. Its identity outlives individual input locks.
    private var controlTaskID: UUID?
    private var registeredTasks: Set<UUID> = []
    private var undo: AgentUndo?
    private var pendingUndo: AgentUndo?
    private var operating = false
    private var measuring = false
    private let previewExecutable: URL?
    private var releasing = false
    private let controlFeedback: @Sendable (ForegroundControlPhase) -> Void
    private let now: @Sendable () -> Date
    private let makeLockToken: @Sendable () -> String
    private let userInputLockFeedback: UserInputLockFeedback

    /// Match the worker’s `KeyboardInputState.minimumHold` for visual feedback
    /// so a tap with `holdMs` set to 0 still produces a visible highlight.
    private static let minimumVisualHold: TimeInterval = 0.05

    init(
        host: CalculatorControlHost,
        previewExecutable: URL? = Bundle.main.executableURL,
        recognizeDisplayText: @escaping DisplayTextRecognizer = {
            pixels, width, height in
            try LCDTextRecognizer.recognize(
                pixels: pixels,
                width: width,
                height: height,
                scale: CalculatorControlHandler.lcdScale
            )
        },
        visualKeyFeedback: @escaping KeyVisualFeedback = { key, pressed in
            DispatchQueue.main.async {
                NotificationCenter.default.post(
                    name: .mac50gControlKeyVisualState,
                    object: nil,
                    userInfo: ["key": key, "pressed": pressed]
                )
            }
        },
        clearVisualFeedback: @escaping ClearVisualFeedback = {
            DispatchQueue.main.async {
                NotificationCenter.default.post(
                    name: .mac50gControlKeyVisualState,
                    object: nil,
                    userInfo: ["clearAll": true]
                )
            }
        },
        scheduleVisualRelease: @escaping VisualReleaseScheduler = { delay, work in
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
        },
        waitForKeyInterval: (@Sendable (TimeInterval) -> Void)? = nil,
        now: @escaping @Sendable () -> Date = Date.init,
        makeLockToken: @escaping @Sendable () -> String = { UUID().uuidString },
        controlFeedback: @escaping @Sendable (ForegroundControlPhase) -> Void = { _ in },
        userInputLockFeedback: @escaping UserInputLockFeedback = { locked in
            DispatchQueue.main.async {
                NotificationCenter.default.post(
                    name: .mac50gControlUserInputLock,
                    object: nil,
                    userInfo: ["locked": locked]
                )
            }
        }
    ) {
        self.host = host
        self.previewExecutable = previewExecutable
        self.recognizeDisplayText = recognizeDisplayText
        self.visualKeyFeedback = visualKeyFeedback
        self.clearVisualFeedback = clearVisualFeedback
        self.scheduleVisualRelease = scheduleVisualRelease
        self.waitForKeyInterval = waitForKeyInterval
        self.now = now
        self.makeLockToken = makeLockToken
        self.userInputLockFeedback = userInputLockFeedback
        self.controlFeedback = controlFeedback
        var mapping: [String: HP50gKey] = [:]
        for key in HP50gKey.allCases {
            mapping[key.rawValue] = key
        }
        keyByName = mapping
        keyNameList = HP50gKey.allCases.map(\.rawValue)
    }

    func handle(_ request: ControlRequest) -> ControlResponse {
        do {
            let result: ControlJSONValue
            switch request.method {
            case "preview_input":
                // Wait only on this RPC connection, outside the gate. Other
                // connections can still cancel and the user can take control.
                result = try previewInput(request.params ?? [:])
            case "press_keys":
                result = try pressKeys(request.params ?? [:])
            default:
                result = try withGate {
                    guard !retired else { throw ControlRequestError.internalError("calculator closed") }
                    return try dispatch(method: request.method, params: request.params ?? [:])
                }
            }
            return ControlResponse(
                jsonrpc: "2.0", id: request.id, result: result, error: nil)
        } catch let error as ControlRequestError {
            return ControlResponse(
                jsonrpc: "2.0", id: request.id, result: nil,
                error: ControlErrorObject(code: error.code, message: error.message))
        } catch {
            return ControlResponse(
                jsonrpc: "2.0", id: request.id, result: nil,
                error: ControlErrorObject(
                    code: -32603, message: error.localizedDescription))
        }
    }

    private func previewInput(_ params: [String: ControlJSONValue]) throws -> ControlJSONValue {
        let request = try InputPreviewRequest(params)
        guard let executable = previewExecutable, !Thread.isMainThread else { throw SandboxError.accessDenied }
        try withGate {
            expireInputLockIfNeeded()
            guard !retired, !measuring, controlTaskID == request.controlTaskID,
                  !userInputLocked, !releasing, !pressActive, heldKeys.isEmpty, documentSwitch == nil else {
                throw SandboxError.busy
            }
            measuring = true
        }
        defer { withGate { measuring = false } }
        return try request.wait { @MainActor [self] in
            guard let session = host as? EmulatorSession else { throw SandboxError.wrongSession }
            return try await ForegroundPreview.measure(
                session: session, handler: self, taskID: request.controlTaskID, sessionID: request.sessionID,
                revision: request.revision, executable: executable, segments: request.segments)
        }
    }

    private func dispatch(
        method: String,
        params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        expireInputLockIfNeeded()
        switch method {
        case "get_capabilities": return getCapabilities()
        case "get_status": return try getStatus()
        case "hold_key": return try holdKey(params)
        case "cancel": return try cancelActiveKeys(params)
        case "read_display": return readDisplay()
        case "read_display_text": return readDisplayText()
        case "read_stack": return try readStack(params)
        case "read_stack_snapshot": return try readStackSnapshot(params)
        case "read_printer": return readPrinter()
        case "lock_input": return try lockInput(params)
        case "unlock_input": return try unlockInput(params)
        default:
            throw ControlRequestError.methodNotFound(method)
        }
    }

    private func getCapabilities() -> ControlJSONValue {
        .object([
            "model": .string("HP50g"),
            "lcdWidth": .number(Double(Self.lcdWidth)),
            "lcdHeight": .number(Double(Self.lcdHeight)),
            "previewContacts": .number(Double(SandboxSegment.maximumContacts)),
            "keys": .array(keyNameList.map { .string($0) }),
            "legends": .array(SandboxKeyLegends.all.map { legend in
                var fields: [String: ControlJSONValue] = [
                    "key": .string(legend.key.rawValue), "normal": .string(legend.normal),
                    "leftShift": .string(legend.leftShift), "rightShift": .string(legend.rightShift),
                    "alpha": .string(legend.alpha)
                ]
                if let slot = legend.liveLCDSlot { fields["liveLCDSlot"] = .number(Double(slot)) }
                return .object(fields)
            }),
            "tools": .array([
                "get_capabilities", "get_status", "press_keys", "hold_key",
                "read_display", "read_display_text", "read_stack", "read_stack_snapshot",
                "read_printer", "cancel",
                "lock_input", "unlock_input"
            ].map { .string($0) })
        ])
    }

    private func getStatus() throws -> ControlJSONValue {
        let (state, keyboardPending) = host.copyControlState()
        let (depthStatus, depth) = host.readStackDepth()
        return .object([
            "romLoaded": .bool(host.isROMLoaded()),
            "shutdown": .bool(state.displayOn == 0),
            "cpuIdle": .bool(state.shutdown != 0),
            "keyboardPending": .bool(keyboardPending),
            "programCounter": .number(Double(state.programCounter)),
            "cycles": .number(Double(state.cycles)),
            "stackDepth": .number(Double(depth)),
            "stackDepthValid": .bool(depthStatus == HPEmu48LegacyStatusOK),
            "heldKeys": .array(heldKeys.map(\.rawValue).sorted().map(ControlJSONValue.string)),
            "inputLocked": .bool(userInputLocked || releasing)
        ])
    }

    private func lockInput(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        guard documentSwitch == nil else { throw ControlRequestError.internalError("document switch in progress") }
        if let id = try optionalString(params["controlTaskID"], name: "controlTaskID") {
            guard let task = UUID(uuidString: id), task == controlTaskID else {
                throw ControlRequestError.invalidParams("The control task is no longer active.")
            }
        } else if controlTaskID != nil {
            throw ControlRequestError.invalidParams("The active control task requires its identity.")
        }
        guard !releasing else { throw ControlRequestError.internalError("Keyboard release is still pending.") }
        if userInputLocked {
            throw ControlRequestError.invalidParams("user input already locked")
        }
        let requested = try uint64(
            params["ttlMs"], name: "ttlMs", maximum: Self.maximumLockMilliseconds)
        let ttlMs = requested == 0 ? Self.defaultLockMilliseconds : requested
        let token = makeLockToken()
        // Keep tokenless holds and pending sequences from before the lock out of the new session.
        revokeControlInput()
        lockToken = token
        lockExpiresAt = now().addingTimeInterval(Double(ttlMs) / 1_000)
        armLockExpiration(after: Double(ttlMs) / 1_000)
        userInputLockFeedback(true)
        host.cancelUserKeyboardInput()
        return .object([
            "ok": .bool(true),
            "locked": .bool(true),
            "token": .string(token),
            "ttlMs": .number(Double(ttlMs)),
        ])
    }

    private func unlockInput(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        if !userInputLocked {
            return .object(["ok": .bool(true), "locked": .bool(false)])
        }
        let token = try optionalString(params["token"], name: "token")
        guard token == lockToken else {
            throw ControlRequestError.invalidParams("unlock token does not match")
        }
        clearInputLock()
        return .object(["ok": .bool(true), "locked": .bool(false)])
    }

    /// Share the enqueue gate with these transitions. Revoke old input before handing control to the user or next session.
    private func expireInputLockIfNeeded() {
        guard userInputLocked, let lockExpiresAt, now() >= lockExpiresAt else { return }
        controlTaskID = nil
        clearInputLock()
    }

    private func clearInputLock(takeover: Bool = false) {
        revokeControlInput()
        inputBaseline = nil
        lockToken = nil
        inputStopped = false
        lockExpiresAt = nil
        lockExpiration?.cancel()
        lockExpiration = nil
        if operating && !retired {
            releasing = true
            operating = false
            controlFeedback(.releasing)
            // A takeover must return to AppKit immediately. Ordinary unlocks can acknowledge
            // a drained worker on this RPC queue before the next batch requests a lock.
            if takeover || !host.confirmKeyboardRelease() {
                awaitRelease()
                return
            }
        }
        finishRelease()
    }

    private func awaitRelease() {
        DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + .milliseconds(10)) { [weak self] in
            guard let self, self.withGate({ self.releasing && !self.retired }) else { return }
            let released = self.host.confirmKeyboardRelease()
            self.withGate {
                guard self.releasing, !self.retired else { return }
                if released { self.finishRelease() }
                else { self.awaitRelease() }
            }
        }
    }

    private func finishRelease() {
        if let pendingUndo {
            self.pendingUndo = nil
            let sample = host.copyCalculatorReadback()
            if sample.identity?.id == pendingUndo.session, let presses = sample.inputProgress?.presses,
               presses > pendingUndo.initialPresses {
                undo = pendingUndo
                undo?.lastPresses = presses
            }
        }
        operating = false
        releasing = false
        userInputLockFeedback(false)
        controlFeedback(.idle)
    }

    /// Only the private assistant connection can create a new lease. The public RPC can only use one.
    func beginControlTask(_ id: UUID) -> Bool {
        withGate {
            expireInputLockIfNeeded()
            guard !retired, !releasing, !pressActive, heldKeys.isEmpty, !userInputLocked,
                  controlTaskID == nil, documentSwitch == nil, registeredTasks.insert(id).inserted else { return false }
            controlTaskID = id
            return true
        }
    }

    /// Invalidate the task before revoking the lock so late replies cannot acquire another one.
    @discardableResult
    func endControlTask(_ id: UUID? = nil) -> Bool {
        withGate {
            guard let current = controlTaskID, id == nil || current == id else { return false }
            controlTaskID = nil
            if userInputLocked { clearInputLock(takeover: true) }
            return true
        }
    }

    var permitsManualInput: Bool {
        withGate { !retired && !releasing && !userInputLocked && documentSwitch == nil }
    }

    var canUndoAgent: Bool {
        withGate { undo != nil && !retired && !releasing && controlTaskID == nil && !userInputLocked }
    }

    func forgetAgentUndo() {
        withGate {
            undo = nil
            pendingUndo = nil
        }
    }

    @MainActor func undoLastAgentOperation(in session: EmulatorSession, restart: () -> Void) throws {
        try withGate {
            guard host === session, !retired, let undo else { throw AgentUndo.Failure.unavailable }
            guard !releasing, controlTaskID == nil, !userInputLocked, !pressActive,
                  heldKeys.isEmpty, documentSwitch == nil else { throw AgentUndo.Failure.busy }
            try session.restoreAgentUndo(undo, restart: restart)
            self.undo = nil
            lastWrite = nil
            inputBaseline = nil
        }
    }

    private func beginOperation(sessionID: UUID? = nil) throws {
        guard let controlTaskID, !operating else { return }
        guard let session = host as? EmulatorSession else {
            throw ControlRequestError.internalError("No foreground session for the task snapshot.")
        }
        do {
            pendingUndo = try session.prepareAgentUndo(task: controlTaskID, sessionID: sessionID, previous: undo)
        } catch AgentUndo.Failure.card {
            throw ControlRequestError.internalError("The task snapshot cannot include a mounted SD card. No input was sent.")
        } catch {
            throw ControlRequestError.internalError("Could not capture a stable task snapshot. No input was sent.")
        }
        operating = true
        controlFeedback(.operating)
    }

    private func armLockExpiration(after seconds: TimeInterval) {
        lockExpiration?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.gate.lock()
            defer { self.gate.unlock() }
            self.expireInputLockIfNeeded()
        }
        lockExpiration = item
        DispatchQueue.global(qos: .utility).asyncAfter(
            deadline: .now() + seconds, execute: item)
    }

    private func optionalString(
        _ value: ControlJSONValue?,
        name: String
    ) throws -> String? {
        switch value {
        case nil:
            return nil
        case .string(let text):
            return text
        default:
            throw ControlRequestError.invalidParams("\(name) must be a string")
        }
    }

    private func pressKeys(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        let names = try stringArray(params["keys"], name: "keys")
        guard names.count <= Self.maximumKeysPerRequest else {
            throw ControlRequestError.invalidParams(
                "keys exceeds \(Self.maximumKeysPerRequest) entries")
        }
        let intervalMs = try uint64(
            params["intervalMs"], name: "intervalMs", maximum: Self.maximumIntervalMilliseconds)
        let holdMs = try uint64(
            params["holdMs"], name: "holdMs", maximum: Self.maximumHoldMilliseconds)

        var resolved: [(name: String, key: HP50gKey)] = []
        var unknown: [String] = []
        for name in names {
            if let key = keyByName[name] {
                resolved.append((name, key))
            } else {
                unknown.append(name)
            }
        }
        if !unknown.isEmpty {
            throw ControlRequestError.invalidParams(
                "unknown keys: \(unknown.joined(separator: ", "))")
        }

        let token = try optionalString(params["token"], name: "token")
        let sessionID: UUID?
        if let text = try optionalString(params["sessionID"], name: "sessionID") {
            guard token != nil, let id = UUID(uuidString: text) else {
                throw ControlRequestError.invalidParams("sessionID requires token and a valid UUID")
            }
            sessionID = id
        } else {
            sessionID = nil
        }
        let writeID = try optionalString(params["writeID"], name: "writeID")
        if let writeID, sessionID == nil || UUID(uuidString: writeID) == nil {
            throw ControlRequestError.invalidParams("writeID requires sessionID and a valid UUID")
        }
        let checkpoints = try params["checkpoints"].map { try stringArray($0, name: "checkpoints") }
        if let checkpoints {
            guard sessionID != nil, writeID != nil, checkpoints.count == names.count - 1,
                  checkpoints.allSatisfy({ $0.count == 64 && $0.allSatisfy(\.isHexDigit) }) else {
                throw ControlRequestError.invalidParams("Expected a verified state between each pair of taps.")
            }
        }
        guard let epoch = try beginPress(token: token) else {
            return pressResult([], cancelled: true)
        }
        defer { endPress() }

        var start: ControlInputProgress?
        var paper: HP82240PaperReadback?
        var accepted: [String] = []
        for (index, item) in resolved.enumerated() {
            if let checkpoints {
                guard let sessionID, let session = host as? EmulatorSession,
                      let sample = awaitBoundary(session: session, id: sessionID, epoch: epoch,
                                                 token: token, count: index, start: start, paper: paper,
                                                 expected: index > 0 ? checkpoints[index - 1] : nil)
                else { return pressResult(accepted, cancelled: true) }
                if index == 0 { paper = sample.paper }
            }
            let sent = try withGate {
                expireInputLockIfNeeded()
                guard epoch == pressEpoch, token == lockToken else { return false }
                try beginOperation(sessionID: sessionID)
                guard enqueueVisualKeyTap(item.key, holdMilliseconds: holdMs, sessionID: sessionID) else { return false }
                if index == 0 {
                    if inputBaseline?.session == sessionID { start = inputBaseline?.input }
                    inputBaseline = nil
                }
                lastWrite = nil
                if index == resolved.count - 1 || checkpoints != nil, let sessionID, let writeID, let start {
                    lastWrite = (sessionID, writeID, start, index + 1)
                }
                return true
            }
            if !sent {
                return pressResult(accepted, cancelled: true)
            }
            accepted.append(item.name)
            if intervalMs != 0 && index < resolved.count - 1 {
                // A reviewed tap is held in calculator time. On a slow ROM, preserve the release
                // gap too, or two identical keys can look like one press to the keyboard scan.
                // Ordinary MCP taps retain their wall-clock interval, even at reduced speed.
                let speed = writeID == nil ? 1 : min(1, max(0.1, host.controlSpeedMultiplier))
                let seconds = Double(intervalMs) / (1_000 * speed)
                if !pauseBetweenKeys(epoch: epoch, seconds: seconds) {
                    return pressResult(accepted, cancelled: true)
                }
            }
        }
        return pressResult(accepted, cancelled: false)
    }

    // Key release, CPU idle and the LCD update can arrive on different
    // worker turns. Wait only for the exact measured effect, never repeat
    // a tap. Sleep outside the gate so takeover revokes the suffix at once.
    private func awaitBoundary(
        session: EmulatorSession, id: UUID, epoch: Int, token: String?, count: Int,
        start: ControlInputProgress?, paper: HP82240PaperReadback?, expected: String?
    ) -> CalculatorReadback? {
        let deadline = ContinuousClock.now + .milliseconds(1100)
        repeat {
            let current = withGate {
                expireInputLockIfNeeded()
                return !retired && epoch == pressEpoch && token == lockToken && !inputStopped
            }
            guard current else { return nil }
            let sample = session.copyCalculatorReadback(includingProtection: true)
            guard sample.identity?.id == id, let status = sample.status, status.displayOn,
                  let progress = sample.inputProgress, case .captured = sample.paper,
                  paper == nil || sample.paper == paper else { return nil }
            if let start, progress.presses > start.presses + UInt64(count) { return nil }
            if status.cpuIdle && !status.keyboardPending {
                guard let expected else { return sample }
                guard let start, progress.confirms(count, since: start) else { return nil }
                if PreviewEvidence.stamp(sample) == expected { return sample }
            }
            guard pauseBetweenKeys(epoch: epoch, seconds: 0.01) else { return nil }
        } while ContinuousClock.now < deadline
        return nil
    }

    private func pressResult(_ accepted: [String], cancelled: Bool) -> ControlJSONValue {
        .object([
            "accepted": .array(accepted.map { .string($0) }),
            "rejected": .array([]),
            "cancelled": .bool(cancelled),
        ])
    }

    private func requireOwner(_ token: String?) throws {
        // An unlocked session accepts only tokenless clients. An expired task cannot fall back to ordinary access.
        guard token == lockToken else {
            throw ControlRequestError.invalidParams("input token does not match")
        }
    }

    private func requireWriteAccess(_ token: String?) throws {
        guard documentSwitch == nil else { throw ControlRequestError.internalError("document switch in progress") }
        guard !releasing, controlTaskID == nil || token != nil else {
            throw ControlRequestError.invalidParams("No active input lease.")
        }
        try requireOwner(token)
        guard !inputStopped else {
            throw ControlRequestError.invalidParams("input stopped for this lock")
        }
    }

    /// Capture the cancellation generation before queueing so a waiting request cannot wake in a different session.
    private func beginPress(token: String?) throws -> Int? {
        gate.lock()
        defer { gate.unlock() }
        guard !retired else { throw ControlRequestError.internalError("calculator closed") }
        expireInputLockIfNeeded()
        try requireWriteAccess(token)
        let epoch = pressEpoch
        while pressActive && epoch == pressEpoch {
            gate.wait()
            expireInputLockIfNeeded()
        }
        guard epoch == pressEpoch else { return nil }
        pressActive = true
        return epoch
    }

    private func endPress() {
        gate.lock()
        pressActive = false
        gate.broadcast()
        gate.unlock()
    }

    /// A false result means `cancel` interrupted the interval and the caller must stop injecting keys.
    private func pauseBetweenKeys(epoch: Int, seconds: TimeInterval) -> Bool {
        if let waitForKeyInterval {
            waitForKeyInterval(seconds)
            return withGate { pressEpoch == epoch }
        }
        gate.lock()
        defer { gate.unlock() }
        let deadline = Date().addingTimeInterval(seconds)
        while pressEpoch == epoch {
            if !gate.wait(until: deadline) {
                return pressEpoch == epoch
            }
        }
        return false
    }

    private func cancelActiveKeys(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        let token = try optionalString(params["token"], name: "token")
        let stop = try params["stopInput"].map { try bool($0, name: "stopInput") } ?? false
        guard !stop || token != nil else {
            throw ControlRequestError.invalidParams("stopInput requires token")
        }
        guard token == lockToken else {
            return .object(["ok": .bool(false), "cancelled": .bool(false)])
        }
        // A cancel may arrive before a key request. Block writes and clear pending input under one gate, allowing reads.
        // An ordinary cancel cannot restore writes. Only unlocking or expiry lifts this restriction.
        if stop { inputStopped = true }
        revokeControlInput()
        if stop { return .object(["ok": .bool(true), "inputStopped": .bool(true)]) }
        return .object(["ok": .bool(true)])
    }

    private func revokeControlInput() {
        pressEpoch &+= 1
        heldKeys.removeAll()
        host.cancelControlKeyboardInput()
        clearVisualFeedback()
        gate.broadcast()
    }

    /// Only local service shutdown or a user emergency stop can bypass the ownership checks required for external requests.
    func stopInput(retiring: Bool = false) {
        withGate {
            if retiring { retired = true }
            controlTaskID = nil
            if userInputLocked { clearInputLock() }
            else { revokeControlInput() }
            if retired && releasing { finishRelease() }
        }
    }

    private func withGate<T>(_ body: () throws -> T) rethrows -> T {
        gate.lock()
        defer { gate.unlock() }
        return try body()
    }

    /// Reserve the old machine through saving and activation without holding the gate across a native panel.
    /// Unlike lock_input, a document switch must never revoke another owner's keys to acquire the reservation.
    func reserveDocumentSwitch() throws -> () -> Void {
        let id = UUID()
        try withGate {
            expireInputLockIfNeeded()
            guard !retired, !releasing, documentSwitch == nil, !userInputLocked, !pressActive, heldKeys.isEmpty,
                  !host.copyControlState().keyboardPending else { throw SandboxError.busy }
            documentSwitch = id
            // A queued request may have been signalled by the last batch but not yet reacquired the gate.
            pressEpoch &+= 1
            gate.broadcast()
        }
        return { [weak self] in
            self?.withGate {
                if self?.documentSwitch == id { self?.documentSwitch = nil }
            }
        }
    }

    /// Block native dispatch and control writes only for one worker query. lock_input would cancel a user's held key.
    @MainActor
    func captureForSandbox(_ foreground: EmulatorSession, sessionID: UUID, taskID: UUID? = nil) throws -> SandboxMachineImage {
        try withGate {
            guard host === foreground, !retired else { throw SandboxError.wrongSession }
            guard controlTaskID == taskID else { throw SandboxError.accessDenied }
            guard !releasing, documentSwitch == nil, !userInputLocked, !pressActive, heldKeys.isEmpty else {
                throw SandboxError.busy
            }
            return try foreground.captureSandboxMachine(sessionID: sessionID)
        }
    }

    func ownsControlTask(_ id: UUID) -> Bool {
        withGate { !retired && controlTaskID == id }
    }

    /// Inject a tap and synchronously publish press and release feedback so it highlights like a mouse click.
    private func enqueueVisualKeyTap(
        _ key: HP50gKey, holdMilliseconds: UInt64, sessionID: UUID?
    ) -> Bool {
        guard host.enqueueControlTap(
            key, holdMilliseconds: holdMilliseconds, sessionID: sessionID
        ) else { return false }
        visualKeyFeedback(key, true)
        let hold = max(Double(holdMilliseconds) / 1_000, Self.minimumVisualHold)
        scheduleVisualRelease(hold) { [visualKeyFeedback] in
            visualKeyFeedback(key, false)
        }
        return true
    }

    /// For chords, `down=true` holds a key until explicit release or `cancel`, and `down=false` releases it.
    /// heldKeys deduplicates repeated presses and releases. Publish visual feedback only when
    /// the key’s state actually changes.
    private func holdKey(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        try requireWriteAccess(optionalString(params["token"], name: "token"))
        let name = try string(params["key"], name: "key")
        guard let key = keyByName[name] else {
            return .object([
                "accepted": .bool(false),
                "key": .string(name),
                "reason": .string("unknown key")
            ])
        }
        let down = try bool(params["down"], name: "down")
        let changed = heldKeys.contains(key) != down
        if down {
            try beginOperation()
            if heldKeys.insert(key).inserted {
                visualKeyFeedback(key, true)
            }
            host.holdKey(key, down: true)
        } else {
            host.holdKey(key, down: false)
            if heldKeys.remove(key) != nil {
                visualKeyFeedback(key, false)
            }
        }
        return .object([
            "accepted": .bool(true),
            "changed": .bool(changed),
            "key": .string(name),
            "down": .bool(down),
            "held": .bool(heldKeys.contains(key)),
            "heldKeys": .array(
                heldKeys.sorted { $0.rawValue < $1.rawValue }
                    .map { .string($0.rawValue) })
        ])
    }

    private func readDisplay() -> ControlJSONValue {
        displayResult(host.copyLCDPixels(), includeBitmap: true)
    }

    private func displayResult(
        _ pixels: [UInt8]?, includeBitmap: Bool, observation: CalculatorReadback? = nil
    ) -> ControlJSONValue {
        guard let pixels else {
            return .object(["available": .bool(false)])
        }
        var result: [String: ControlJSONValue] = [
            "available": .bool(true),
            "width": .number(Double(Self.lcdWidth)),
            "height": .number(Double(Self.lcdHeight)),
            "pixelsBase64": .string(Data(pixels).base64EncodedString())
        ]
        if pixels.count == Self.lcdWidth * Self.lcdHeight {
            let screen = HP50gLCDRecognition.recognize(pixels: pixels)
            result.merge(displayFields(screen)) { _, value in value }
            // Use the same panel and focus geometry on both devices. Reuse the
            // recognition from these pixels, never a later worker observation.
            if let status = observation?.status, let modifiers = observation?.modifiers,
               let visible = try? SandboxDisplay.read(pixels: pixels, displayOn: status.displayOn,
                                                      modifiers: modifiers, recognition: screen) {
                result["kind"] = .string(visible.kind.rawValue)
                result["visibleText"] = .string(visible.text)
                result["softKeyStates"] = .array(visible.softKeys.map { .string($0.state.rawValue) })
                if let focus = visible.focus {
                    result["focus"] = .object([
                        "text": .string(focus.text), "x": .number(Double(focus.x)), "y": .number(Double(focus.y)),
                        "width": .number(Double(focus.width)), "height": .number(Double(focus.height))
                    ])
                }
            }
        }
        if includeBitmap, let bitmap = try? LCDFrameDump.textBitmap(
            pixels: pixels,
            width: Self.lcdWidth,
            height: Self.lcdHeight
        ) {
            result["textBitmap"] = .string(bitmap)
        }
        if let png = try? LCDImageRenderer.pngData(
            pixels: pixels,
            width: Self.lcdWidth,
            height: Self.lcdHeight,
            scale: Self.lcdScale
        ) {
            result["pngBase64"] = .string(png.base64EncodedString())
        }
        return .object(result)
    }

    private func readPrinter() -> ControlJSONValue {
        guard let rawData = host.copyPrinterRawDataForControl() else {
            return .object(["available": .bool(false)])
        }
        return printerResult(rawData)
    }

    private func printerResult(_ rawData: Data, paperID: UUID? = nil) -> ControlJSONValue {
        let lines = HP82240PaperTextDecoder.decode(rawData)
        var result: [String: ControlJSONValue] = [
            "available": .bool(true),
            "bytes": .number(Double(rawData.count)),
            "lineCount": .number(Double(lines.count)),
            "graphicsLineCount": .number(Double(lines.filter(\.containsGraphics).count)),
            "text": .string(lines.map(\.text).joined(separator: "\n")),
        ]
        if let paperID {
            result["paperID"] = .string(paperID.uuidString)
            result["rawBase64"] = .string(rawData.base64EncodedString())
        }
        return .object(result)
    }

    private func readStackSnapshot(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        guard params.keys.allSatisfy({ $0 == "token" }) else {
            throw ControlRequestError.invalidParams("read_stack_snapshot only accepts token")
        }
        let token = try optionalString(params["token"], name: "token")
        if let token { try requireOwner(token) }
        let sample = (host as? EmulatorSession)?.copyCalculatorReadback(includingProtection: token != nil)
            ?? host.copyCalculatorReadback()
        // Collect LCD evidence independently. A legacy stack-text fallback cannot establish what the screen shows.
        let pixels = sample.pixels.flatMap { $0.count == Self.lcdWidth * Self.lcdHeight ? $0 : nil }
        var result = ["display": displayResult(pixels, includeBitmap: false, observation: sample)]
        if token != nil, let stamp = PreviewEvidence.stamp(sample) {
            result["stateStamp"] = .string(stamp)
        }
        result["sessionID"] = sample.identity.map { .string($0.id.uuidString) } ?? .null
        result["model"] = sample.identity?.model.map { .string($0) } ?? .null
        result["rom"] = sample.identity?.rom.map { .string($0) } ?? .null
        result["modifiers"] = sample.modifiers.map { .number(Double($0)) } ?? .null
        if let input = sample.inputProgress { result["inputRevision"] = .number(Double(input.presses)) }
        switch sample.paper {
        case let .captured(id, data):
            result["printer"] = printerResult(data, paperID: id)
        case .oversized:
            result["printer"] = .object(["available": .bool(false), "reason": .string("byte_limit")])
        case .unavailable:
            result["printer"] = .object(["available": .bool(false)])
        }
        // The worker may idle between taps. Wait for the whole sequence to finish before confirming the stack.
        let stack = pressActive || !heldKeys.isEmpty ? .unavailable("busy") : sample.stack
        let complete: Bool
        switch stack {
        case let .captured(levels):
            complete = true
            result["available"] = .bool(true)
            result["depth"] = .number(Double(levels.count))
            result["levels"] = .array(levels.enumerated().map { index, data in
                .object([
                    "level": .number(Double(index + 1)),
                    "nibbleCount": .number(Double(data.count)),
                    "nibblesBase64": .string(data.base64EncodedString())
                ])
            })
        case let .poweredOff(levels):
            complete = true
            result["available"] = .bool(false)
            result["reason"] = .string("shutdown")
            result["depth"] = .null
            result["levels"] = .array([])
            // Only the lock owner can verify pre-wake objects. Match the executor’s digest order and byte encoding.
            if token != nil {
                result["shutdownIdentities"] = .array(levels.map {
                    .string(MachineStateStore.hexDigest(of: $0))
                })
            }
        case let .unavailable(reason, depth):
            complete = false
            result["available"] = .bool(false)
            result["reason"] = .string(reason)
            result["depth"] = depth.map { .number(Double($0)) } ?? .null
            result["levels"] = .array([])
        }
        // The gate delays expiry callbacks during stack reads and OCR. Recheck time on exit and withhold the token.
        if let token {
            expireInputLockIfNeeded()
            try requireOwner(token)
            // Even ON needs a complete snapshot from this session. Enqueueing a key cannot prove its release.
            if complete, let session = sample.identity?.id, let input = sample.inputProgress {
                inputBaseline = (session, input)
                if let lastWrite, lastWrite.session == session, input.confirms(lastWrite.count, since: lastWrite.start) {
                    result["lastWriteID"] = .string(lastWrite.id)
                }
            }
        }
        result["ownerVerified"] = .bool(token != nil)
        return .object(result)
    }

    private func displayFields(_ screen: HP50gLCDRecognitionResult) -> [String: ControlJSONValue] {
        func coordinates(_ box: HP50gLCDBounds) -> [String: ControlJSONValue] {
            ["x": .number(Double(box.x)), "y": .number(Double(box.y)),
             "width": .number(Double(box.width)), "height": .number(Double(box.height))]
        }
        let elements = screen.elements.map { element -> ControlJSONValue in
            var fields = coordinates(element.bounds)
            fields["text"] = .string(element.text)
            fields["inverted"] = .bool(element.inverted)
            fields["selected"] = element.selected.map(ControlJSONValue.bool) ?? .null
            if let key = element.key { fields["key"] = .string(key) }
            if let box = element.selectionBounds {
                fields["selectionBounds"] = .object(coordinates(box))
            }
            return .object(fields)
        }
        return [
            "available": .bool(true),
            "width": .number(Double(screen.width)), "height": .number(Double(screen.height)),
            "text": .string(screen.text), "elements": .array(elements),
            "unrecognizedRegions": .array(screen.unrecognizedRegions.map { .object(coordinates($0)) }),
            "mainRegionUnrecognizedRatio": .number(screen.mainRegionUnrecognizedRatio)
        ]
    }

    private func readDisplayText() -> ControlJSONValue {
        guard let pixels = host.copyLCDPixels(), pixels.count == Self.lcdWidth * Self.lcdHeight else {
            return .object(["available": .bool(false)])
        }
        let screen = HP50gLCDRecognition.recognize(pixels: pixels)
        var result = displayFields(screen)
        // Skip Vision on a blank screen to avoid a blocking cold start while the calculator is off.
        if !pixels.contains(1) {
            result["method"] = .string("blank")
            result["averageConfidence"] = .number(1)
        } else if !screen.text.isEmpty {
            result["method"] = .string("glyph")
            // Keep the legacy field. Glyph matching reports body ink coverage, which cannot measure character accuracy.
            result["averageConfidence"] = .number(1 - screen.mainRegionUnrecognizedRatio)
            if screen.mainRegionUnrecognizedRatio > 0.5,
               !screen.elements.contains(where: { $0.selected == true }),
               let stack = readStackSummary() {
                result["method"] = .string("glyph+stack")
                result["stackSummary"] = .string(stack)
                result["text"] = .string(screen.text + "\n" + stack)
            }
        } else {
            // Vision text and supplemental stack values have no matching glyph cells. Never invent their coordinates.
            do {
                let recognition = try recognizeDisplayText(pixels, Self.lcdWidth, Self.lcdHeight)
                result["text"] = .string(recognition.text)
                result["method"] = .string("vision")
                result["averageConfidence"] = .number(Double(recognition.averageConfidence))
            } catch {
                result["available"] = .bool(false)
                result["error"] = .string(error.localizedDescription)
            }
        }
        return .object(result)
    }

    /// Fall back to deterministic top-to-bottom stack decoding when large rotated text is unreadable.
    /// Read without side effects and stop on a depth failure. Return lines like `1: <value>` or nil when empty.
    private func readStackSummary() -> String? {
        let (depthStatus, depth) = host.readStackDepth()
        guard depthStatus == HPEmu48LegacyStatusOK, depth > 0 else { return nil }
        var lines: [String] = []
        let limit = min(Int(depth), 200)
        for level in 1...limit {
            let (status, nibbles) = host.readStackLevel(
                UInt32(level), capacity: Self.maximumObjectNibbles)
            guard status == HPEmu48LegacyStatusOK else { break }
            let decoded = Self.decodeStackObject(nibbles)
            lines.append("\(level): \(decoded.text ?? "[未解码]")")
        }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }

    private func readStack(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        let level = try uint64(params["level"], name: "level", maximum: 1_000_000)
        let (depthStatus, depth) = host.readStackDepth()
        guard depthStatus == HPEmu48LegacyStatusOK else {
            return .object([
                "available": .bool(false),
                "status": .number(Double(depthStatus.rawValue))
            ])
        }
        let (status, nibbles) = host.readStackLevel(
            UInt32(level), capacity: Self.maximumObjectNibbles)
        guard status == HPEmu48LegacyStatusOK else {
            return .object([
                "available": .bool(false),
                "depth": .number(Double(depth)),
                "status": .number(Double(status.rawValue))
            ])
        }
        var result: [String: ControlJSONValue] = [
            "available": .bool(true),
            "depth": .number(Double(depth)),
            "level": .number(Double(level)),
            "nibbleCount": .number(Double(nibbles.count)),
            "nibblesBase64": .string(Data(nibbles).base64EncodedString())
        ]
        let decoded = Self.decodeStackObject(nibbles)
        if let objectType = decoded.objectType {
            result["objectType"] = .string(objectType)
        }
        if let text = decoded.text {
            result["text"] = .string(text)
        }
        return .object(result)
    }

    /// Decode raw stack object nibbles into readable text without side effects. A failed decode
    /// or unsupported object type returns nil without raising a protocol error.
    private static func decodeStackObject(
        _ nibbles: [UInt8]
    ) -> (objectType: String?, text: String?) {
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        var textBuffer = [CChar](repeating: 0, count: 256)
        let status: HPEmu48LegacyStatus = nibbles.withUnsafeBufferPointer { buffer in
            textBuffer.withUnsafeMutableBufferPointer { text in
                hpemu48_legacy_rpl_decode_object(
                    buffer.baseAddress,
                    buffer.count,
                    text.baseAddress,
                    text.count,
                    &type
                )
            }
        }
        guard status == HPEmu48LegacyStatusOK,
              type != HPEmu48LegacyRPLObjectTypeUnsupported else {
            return (nil, nil)
        }
        let objectType: String
        switch type {
        case HPEmu48LegacyRPLObjectTypeInteger: objectType = "integer"
        case HPEmu48LegacyRPLObjectTypeReal: objectType = "real"
        case HPEmu48LegacyRPLObjectTypeComplex: objectType = "complex"
        case HPEmu48LegacyRPLObjectTypeString: objectType = "string"
        default: objectType = "unknown"
        }
        let text = textBuffer.withUnsafeBufferPointer { buffer in
            String(cString: buffer.baseAddress!)
        }
        return (objectType, text)
    }

    private func stringArray(
        _ value: ControlJSONValue?,
        name: String
    ) throws -> [String] {
        guard case .array(let elements)? = value else {
            throw ControlRequestError.invalidParams("\(name) must be an array")
        }
        return try elements.map { element in
            guard case .string(let text) = element else {
                throw ControlRequestError.invalidParams(
                    "\(name) must contain only strings")
            }
            return text
        }
    }

    private func string(
        _ value: ControlJSONValue?,
        name: String
    ) throws -> String {
        guard case .string(let text)? = value else {
            throw ControlRequestError.invalidParams("\(name) must be a string")
        }
        return text
    }

    private func bool(
        _ value: ControlJSONValue?,
        name: String
    ) throws -> Bool {
        guard case .bool(let flag)? = value else {
            throw ControlRequestError.invalidParams("\(name) must be a boolean")
        }
        return flag
    }

    private func uint64(
        _ value: ControlJSONValue?,
        name: String,
        maximum: UInt64
    ) throws -> UInt64 {
        let number: Double
        switch value {
        case .number(let parsed): number = parsed
        case nil: return 0
        default:
            throw ControlRequestError.invalidParams("\(name) must be a number")
        }
        guard number >= 0, number <= Double(maximum),
              number.rounded() == number else {
            throw ControlRequestError.invalidParams(
                "\(name) must be an integer in 0...\(maximum)")
        }
        return UInt64(number)
    }
}

/// JSON-RPC over a Unix domain socket. The accept loop only takes connections. Each connection
/// reads and replies on its own queue so a `press_keys` wait cannot block a later `cancel` or screen read.
/// Keep socket permissions at 0600.
final class CalculatorControlService {
    private let handler: CalculatorControlHandler
    private let queue = DispatchQueue(label: "Mac50g.ControlService")
    private let connections = DispatchQueue(
        label: "Mac50g.ControlConnection", attributes: .concurrent)
    private var listenSocket: Int32 = -1
    private var acceptNonBlocking = false
    private var source: DispatchSourceRead?

    var socketPath: String?

    init(handler: CalculatorControlHandler) {
        self.handler = handler
    }

    func reserveDocumentSwitch() throws -> () -> Void { try handler.reserveDocumentSwitch() }
    func beginControlTask(_ id: UUID) -> Bool { handler.beginControlTask(id) }
    func ownsControlTask(_ id: UUID) -> Bool { handler.ownsControlTask(id) }

    @MainActor func approveCopy(to sandbox: CalculatorSandbox, owner: SandboxOwner, sessionID: UUID,
                                taskID: UUID) -> SandboxCopyApproval {
        // The same gate validates the live control task again at the worker capture boundary.
        sandbox.approveCopy(for: owner, sessionID: sessionID, through: handler, taskID: taskID)
    }
    @discardableResult
    func endControlTask(_ id: UUID? = nil) -> Bool { handler.endControlTask(id) }
    var permitsManualInput: Bool { handler.permitsManualInput }
    var canUndoAgent: Bool { handler.canUndoAgent }
    func forgetAgentUndo() { handler.forgetAgentUndo() }
    @MainActor func undoLastAgentOperation(in session: EmulatorSession, restart: () -> Void) throws {
        try handler.undoLastAgentOperation(in: session, restart: restart)
    }

    func start(at path: String) throws {
        stop()
        unlink(path)

        let socketFD = socket(AF_UNIX, SOCK_STREAM, 0)
        guard socketFD >= 0 else {
            throw ControlServiceError.posix(errno)
        }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutablePointer(to: &address.sun_path) { pointer in
            path.withCString { source in
                let destination = UnsafeMutableRawPointer(pointer)
                    .assumingMemoryBound(to: CChar.self)
                _ = memcpy(destination, source, strlen(source) + 1)
            }
        }
        let addressLength = socklen_t(MemoryLayout<sockaddr_un>.size)
        let bindResult = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(socketFD, $0, addressLength)
            }
        }
        guard bindResult == 0 else {
            close(socketFD)
            throw ControlServiceError.posix(errno)
        }
        chmod(path, S_IRUSR | S_IWUSR)
        let flags = fcntl(socketFD, F_GETFL)
        acceptNonBlocking = flags >= 0 && fcntl(socketFD, F_SETFL, flags | O_NONBLOCK) == 0
        guard listen(socketFD, 16) == 0 else {
            close(socketFD)
            throw ControlServiceError.posix(errno)
        }

        listenSocket = socketFD
        socketPath = path

        let source = DispatchSource.makeReadSource(
            fileDescriptor: socketFD, queue: queue)
        source.setEventHandler { [weak self] in
            self?.acceptAndServe()
        }
        source.setCancelHandler {
            close(socketFD)
        }
        source.resume()
        self.source = source
    }

    func stop(retiring: Bool = false) {
        // Invalidate accepted connections on core handoff. Requests can outlive the listener.
        if listenSocket >= 0 || retiring { handler.stopInput(retiring: retiring) }
        acceptNonBlocking = false
        source?.cancel()
        source = nil
        // The dispatch source’s cancel handler owns the listening socket close. A second close here could let
        // the asynchronous handler close a descriptor that another connection has already reused.
        listenSocket = -1
        if let socketPath {
            unlink(socketPath)
        }
        socketPath = nil
    }

    private func acceptAndServe() {
        if !acceptNonBlocking {
            let clientFD = accept(listenSocket, nil, nil)
            guard clientFD >= 0 else { return }
            handoff(clientFD)
            return
        }
        while true {
            let clientFD = accept(listenSocket, nil, nil)
            if clientFD < 0 { return }
            handoff(clientFD)
        }
    }

    private func handoff(_ clientFD: Int32) {
        // On macOS, accepted sockets inherit O_NONBLOCK. Restore blocking reads so a client that sends
        // its request slightly later cannot trigger EAGAIN and be mistaken for a disconnected peer.
        let flags = fcntl(clientFD, F_GETFL)
        if flags >= 0 {
            _ = fcntl(clientFD, F_SETFL, flags & ~O_NONBLOCK)
        }
        // A client can disconnect before the reply. Ignore SIGPIPE so send returns EPIPE and the socket closes normally.
        var noSigPipe: Int32 = 1
        _ = setsockopt(
            clientFD, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe,
            socklen_t(MemoryLayout<Int32>.size))
        connections.async { [weak self] in
            guard let self else {
                close(clientFD)
                return
            }
            self.serve(clientFD)
            close(clientFD)
        }
    }

    private func serve(_ clientFD: Int32) {
        var buffer = [UInt8]()
        var readBuffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = readBuffer.withUnsafeMutableBytes {
                read(clientFD, $0.baseAddress, $0.count)
            }
            if count < 0 {
                if errno == EINTR { continue }
                return
            }
            if count == 0 { return }
            buffer.append(contentsOf: readBuffer[..<count])
            while let newline = buffer.firstIndex(of: 0x0A) {
                let line = Array(buffer[..<newline])
                buffer.removeFirst(newline + 1)
                guard !line.isEmpty else { continue }
                guard let responseData = process(line) else { continue }
                write(clientFD, responseData)
            }
            guard buffer.count < (1 << 20) else { return }
        }
    }

    private func process(_ line: [UInt8]) -> Data? {
        guard let request = try? JSONDecoder().decode(
            ControlRequest.self, from: Data(line)) else {
            return encoded(ControlResponse(
                jsonrpc: "2.0", id: nil, result: nil,
                error: ControlErrorObject(
                    code: -32700, message: "parse error")))
        }
        return encoded(handler.handle(request))
    }

    private func encoded(_ response: ControlResponse) -> Data? {
        guard let data = try? JSONEncoder().encode(response) else { return nil }
        return data + [0x0A]
    }

    private func write(_ fileDescriptor: Int32, _ data: Data) {
        data.withUnsafeBytes { raw in
            var written = 0
            let total = raw.count
            while written < total {
                let result = send(
                    fileDescriptor,
                    raw.baseAddress!.advanced(by: written),
                    total - written,
                    0)
                guard result > 0 else { return }
                written += result
            }
        }
    }
}

enum ControlServiceError: LocalizedError {
    case posix(Int32)

    var errorDescription: String? {
        switch self {
        case .posix(let code):
            return "control socket error \(code)"
        }
    }
}
