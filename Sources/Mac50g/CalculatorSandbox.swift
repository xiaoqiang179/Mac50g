import Darwin
import Foundation
import Mac50gHost

struct SandboxOwner: Codable, Equatable, Sendable {
    let conversationID: UUID
    let taskRevision: UInt64
}

enum SandboxAccess: String, Codable, Sendable {
    case disabled, readOnly, readWrite
}

struct SandboxLaunch: Codable, Equatable, Sendable {
    let owner: SandboxOwner
    let access: SandboxAccess
    let instanceID: UUID
}

struct SandboxRoute: Codable, Equatable, Sendable {
    let role: String
    let launch: SandboxLaunch
    let sessionID: UUID
    var stateRevision: UInt64 = 0
}

struct SandboxBoot: Codable, Sendable {
    let launch: SandboxLaunch
    let rom: Data
    var machine: Data?
    var limits: SandboxLimits?
    var usage: SandboxUsage?
}

enum SandboxAction: Codable, Sendable {
    case observe
    case tap(HP50gKey)
    case gesture(SandboxGesture, expecting: SandboxExpectation? = nil)
    case interruptExecution
    // A one-way cancellation belongs to a single outstanding gesture, never to the next key.
    case interruptGesture(sequence: UInt64)
    case saveCheckpoint
    case restore(SandboxCheckpoint)
    case continueTask(SandboxOwner, SandboxAccess, requiring: SandboxCheckpoint?)
    case handoff(SandboxHandoff, expectedSequence: UInt64)
}

struct SandboxRequest: Codable, Sendable {
    let route: SandboxRoute
    let action: SandboxAction

    func validate(for expected: SandboxRoute) throws {
        guard route == expected, route.role == "sandbox" else { throw SandboxError.wrongSession }
        guard route.launch.access != .disabled else { throw SandboxError.accessDenied }
        switch action {
        case .observe: break
        case .tap, .gesture, .interruptGesture, .interruptExecution, .saveCheckpoint, .restore, .handoff:
            guard route.launch.access == .readWrite else { throw SandboxError.accessDenied }
            if case let .restore(handle) = action { try handle.validate(for: route.launch) }
            if case let .gesture(gesture, expectation) = action {
                try gesture.validate()
                try expectation?.validate(for: gesture)
            }
        case let .continueTask(owner, access, checkpoint):
            guard owner.conversationID == route.launch.owner.conversationID,
                  owner.taskRevision > route.launch.owner.taskRevision else { throw SandboxError.wrongSession }
            guard access == .readOnly || access == route.launch.access else { throw SandboxError.accessDenied }
            try checkpoint?.validate(for: route.launch)
        }
    }

    // A successful restore is the only operation that changes the machine identity in a live process.
    func expectedRoute(for reply: SandboxObservation) throws -> SandboxRoute {
        if reply.failure == .screenChanged {
            guard case .gesture(_, .some) = action, reply.edges.isEmpty, !reply.keyboardPending else {
                throw SandboxError.invalidFrame
            }
            return route
        }
        if reply.failure == .requiresRestore {
            guard reply.paused, reply.stop != nil, reply.edges.isEmpty, !reply.keyboardPending else {
                throw SandboxError.invalidFrame
            }
            switch action {
            case .tap, .gesture, .saveCheckpoint: return route
            default: throw SandboxError.invalidFrame
            }
        }
        if case let .gesture(gesture, _) = action {
            guard !reply.keyboardPending, gesture.accepts(reply.edges, interrupted: reply.stop != nil) else {
                throw SandboxError.inputFailed
            }
        }
        if let failure = reply.failure {
            switch (action, failure) {
            case (.saveCheckpoint, .busy), (.restore, .staleCheckpoint), (.continueTask, .staleCheckpoint):
                return route
            default: throw SandboxError.invalidFrame
            }
        }
        switch action {
        case .saveCheckpoint:
            guard let checkpoint = reply.checkpoint else { throw SandboxError.invalidSnapshot }
            try checkpoint.validate(for: route.launch)
            return route
        case .restore:
            guard reply.paused, reply.cpuIdle, !reply.keyboardPending, reply.route.sessionID != route.sessionID else {
                throw SandboxError.invalidSnapshot
            }
            return SandboxRoute(role: route.role, launch: route.launch, sessionID: reply.route.sessionID,
                                stateRevision: route.stateRevision + 1)
        case let .continueTask(owner, access, _):
            let launch = SandboxLaunch(owner: owner, access: access, instanceID: route.launch.instanceID)
            return SandboxRoute(role: route.role, launch: launch, sessionID: route.sessionID,
                                stateRevision: route.stateRevision)
        default: return route
        }
    }
}

struct SandboxMatrixEdge: Codable, Equatable, Sendable {
    let row: UInt8
    let mask: UInt16
    let pressed: Bool

    init(_ change: KeyboardMatrixChange) {
        self.init(change.key, pressed: change.pressed)
    }

    init(_ key: KeyboardMatrixKey, pressed: Bool) {
        row = key.row
        mask = key.mask
        self.pressed = pressed
    }
}

struct SandboxObservation: Codable, Sendable {
    let route: SandboxRoute
    let sequence: UInt64
    let readback: CalculatorReadback
    let paused: Bool
    let edges: [SandboxMatrixEdge]
    var checkpoint: SandboxCheckpoint?
    var failure: SandboxError?
    var stop: SandboxStop?
    var usage = SandboxUsage()

    var interrupted: Bool { stop == .interrupted }

    var cpuIdle: Bool { readback.status?.cpuIdle == true }
    var keyboardPending: Bool { readback.status?.keyboardPending != false }
    var displayOn: Bool { readback.status?.displayOn == true }
    var cycles: UInt64 { readback.status?.cycles ?? 0 }

    func validate(for launch: SandboxLaunch) throws {
        try usage.validate()
        if stop != nil, !paused || keyboardPending { throw SandboxError.inputFailed }
        guard route.role == "sandbox", route.launch == launch, let identity = readback.identity,
              identity.model == "HP50g", identity.rom == "2.15", identity.id == route.sessionID,
              readback.status != nil else { throw SandboxError.wrongSession }
    }
}

enum SandboxError: String, Codable, LocalizedError {
    case accessDenied, unsupportedROM, wrongSession, invalidFrame, disconnected, inputFailed, busy
    case externalCard, invalidSnapshot, staleCheckpoint, invalidGesture, requiresRestore
    case invalidBatch, screenChanged, unsupportedCharacter

    var errorDescription: String? {
        switch self {
        case .accessDenied: "Device access does not allow this sandbox operation."
        case .unsupportedROM: "The sandbox requires the unmodified HP 50g ROM 2.15."
        case .wrongSession: "The sandbox instance or ROM session has changed."
        case .invalidFrame: "Invalid sandbox message length."
        case .disconnected: "The sandbox connection is unavailable."
        case .inputFailed: "The sandbox could not confirm key release."
        case .busy: "Wait for the calculator and its input queue to become idle."
        case .externalCard: "A mounted storage card cannot be copied to a private calculator."
        case .invalidSnapshot: "The calculator snapshot failed validation."
        case .staleCheckpoint: "The checkpoint does not belong to the active sandbox history."
        case .invalidGesture: "Invalid sandbox keys or hold duration."
        case .requiresRestore: "The sandbox stopped. Restore a checkpoint or restart before sending input."
        case .invalidBatch: "Invalid or excessive sandbox input sequence."
        case .screenChanged: "The sandbox screen no longer matches the requested input."
        case .unsupportedCharacter: "Use physical keys to enter this character in the sandbox program editor."
        }
    }
}

/// The application owns the only endpoint. Keep it out of the foreground control service and the web client.
@MainActor
final class CalculatorSandbox {
    private let executableURL: URL?
    private let limits: SandboxLimits
    private var lastUsage: (owner: SandboxOwner, cost: SandboxUsage)?
    private var child: Child?
    private var route: SandboxRoute?
    private var inFlight: Child?
    private var activeBatch: UUID?
    private var lastSequence: UInt64 = 0
    private weak var pendingCopy: SandboxCopyApproval?
    private(set) var restorations: [SandboxRestoration] = []
    var processIdentifier: Int32? { child?.process.processIdentifier }

    init(executableURL: URL? = Bundle.main.executableURL, limits: SandboxLimits = .init()) {
        self.executableURL = executableURL
        self.limits = limits
    }

    /// Call only for an explicit local copy request. An earlier approval cannot follow a change of owner.
    func approveCopy(
        for owner: SandboxOwner, sessionID: UUID, through control: CalculatorControlHandler, taskID: UUID? = nil
    ) -> SandboxCopyApproval {
        let approval = SandboxCopyApproval(owner: owner, sessionID: sessionID, through: control, taskID: taskID)
        pendingCopy = approval
        return approval
    }

    func start(
        for owner: SandboxOwner, from foreground: EmulatorSession, access: SandboxAccess,
        copy: SandboxCopyApproval? = nil
    ) async throws -> SandboxRoute {
        try Task.checkCancellation()
        if let copy, copy !== pendingCopy || copy.owner != owner { throw SandboxError.accessDenied }
        let previous = route?.launch ?? child?.launch
        if let previous, previous.owner.conversationID == owner.conversationID,
           previous.owner.taskRevision > owner.taskRevision { throw SandboxError.wrongSession }
        guard access != .disabled else {
            stop()
            throw SandboxError.accessDenied
        }
        // Revoke the previous owner's endpoint even if its boot or last response is still pending.
        if let previous, previous.owner != owner || previous.access != access { stop() }
        guard inFlight == nil, activeBatch == nil else { throw SandboxError.busy }
        if copy == nil, child?.copied == false, let route {
            _ = try await perform(.observe, on: route)
            return route
        }
        try limits.validate()
        guard let rom = foreground.sandboxROM else { throw SandboxError.unsupportedROM }
        guard let executableURL else { throw SandboxError.disconnected }
        pendingCopy = nil
        let image = try copy.map {
            try $0.control.captureForSandbox(foreground, sessionID: $0.sessionID, taskID: $0.taskID)
        }
        try Task.checkCancellation()
        stop()
        let launch = SandboxLaunch(owner: owner, access: access, instanceID: UUID())
        let next = try Child(executableURL: executableURL, launch: launch, copied: image != nil) { [weak self] process in
            // A late exit notification must not invalidate the next owner.
            if self?.child?.process === process { self?.stop() }
        }
        child = next
        let usage = lastUsage?.owner == owner ? lastUsage?.cost : nil
        let boot = SandboxBoot(launch: launch, rom: rom, machine: image?.envelope, limits: limits, usage: usage)
        let ready = try await exchange(boot, with: next) { ready in
            guard ready.route.stateRevision == 0, ready.failure == nil else { throw SandboxError.wrongSession }
            try ready.validate(for: launch)
            if let image {
                guard ready.paused, image.matches(ready.readback),
                      case let .captured(_, bytes) = ready.readback.paper, bytes.isEmpty else {
                    throw SandboxError.invalidSnapshot
                }
            }
        }
        return ready.route
    }

    // A second caller must not slip a key or restore between a screen check and its dependent gesture.
    func beginBatch(on requested: SandboxRoute) throws -> UUID {
        guard route == requested else { throw SandboxError.wrongSession }
        guard requested.launch.access == .readWrite else { throw SandboxError.accessDenied }
        guard inFlight == nil, activeBatch == nil else { throw SandboxError.busy }
        let id = UUID()
        activeBatch = id
        return id
    }

    func endBatch(_ id: UUID) {
        if activeBatch == id { activeBatch = nil }
    }

    func perform(
        _ action: SandboxAction, on requested: SandboxRoute, batch: UUID? = nil
    ) async throws -> SandboxObservation {
        guard let route, let child else { throw SandboxError.disconnected }
        guard activeBatch == batch else { throw SandboxError.busy }
        let request = SandboxRequest(route: requested, action: action)
        try request.validate(for: route)
        if case .interruptGesture = action { throw SandboxError.invalidGesture }
        if case .handoff = action { throw SandboxError.accessDenied }
        var interrupt: SandboxRequest?
        if case .gesture = action {
            interrupt = .init(route: requested, action: .interruptGesture(sequence: lastSequence + 1))
        }
        let reply = try await exchange(request, with: child, interrupt: interrupt, batch: batch) { reply in
            let expected = try request.expectedRoute(for: reply)
            guard expected == reply.route else { throw SandboxError.wrongSession }
            try reply.validate(for: expected.launch)
            if reply.failure == nil, case let .restore(checkpoint) = action {
                restorations.append(.init(previous: requested, checkpoint: checkpoint, current: reply.route))
            }
            if reply.route != requested { pendingCopy = nil }
        }
        if let failure = reply.failure { throw failure }
        return reply
    }

    // Recognition runs off the main actor. A key, restore or task switch can overtake it.
    func requireCurrent(_ screen: SandboxScreen) throws {
        guard route == screen.route else { throw SandboxError.wrongSession }
        guard inFlight == nil, lastSequence == screen.sequence else { throw SandboxError.busy }
    }

    func saveCheckpoint(on route: SandboxRoute) async throws -> SandboxCheckpoint {
        let reply = try await perform(.saveCheckpoint, on: route)
        guard let checkpoint = reply.checkpoint else { throw SandboxError.invalidSnapshot }
        return checkpoint
    }

    func restore(_ checkpoint: SandboxCheckpoint, on route: SandboxRoute) async throws -> SandboxObservation {
        try await perform(.restore(checkpoint), on: route)
    }

    func continueSession(
        on route: SandboxRoute, for owner: SandboxOwner, access: SandboxAccess,
        requiring checkpoint: SandboxCheckpoint? = nil
    ) async throws -> SandboxObservation {
        guard route == self.route, owner.conversationID == route.launch.owner.conversationID,
              owner.taskRevision > route.launch.owner.taskRevision else { throw SandboxError.wrongSession }
        guard access != .disabled else {
            stop()
            throw SandboxError.accessDenied
        }
        return try await perform(.continueTask(owner, access, requiring: checkpoint), on: route)
    }

    func restart(on current: SandboxRoute, from foreground: EmulatorSession) async throws -> SandboxRoute {
        guard current == route else { throw SandboxError.wrongSession }
        guard current.launch.access == .readWrite else { throw SandboxError.accessDenied }
        try Task.checkCancellation()
        guard inFlight == nil else { throw SandboxError.busy }
        // Charge autonomous CPU work and tape since key-up before discarding the previous instance.
        _ = try await perform(.observe, on: current)
        stop()
        return try await start(for: current.launch.owner, from: foreground, access: current.launch.access)
    }

    /// A local user action may recheck the source without consuming the model's last receipt.
    func verifySource(on route: SandboxRoute, expectedSequence: UInt64) async throws {
        _ = try await handoff(.verifySource, on: route, expectedSequence: expectedSequence)
    }

    func takeDocument(on route: SandboxRoute, expectedSequence: UInt64) async throws -> CalculatorDocument {
        guard let document = try await handoff(.takeDocument, on: route, expectedSequence: expectedSequence) else {
            throw SandboxError.invalidSnapshot
        }
        try Task.checkCancellation()
        return document
    }

    private func handoff(_ operation: SandboxHandoff, on requested: SandboxRoute,
                         expectedSequence: UInt64) async throws -> CalculatorDocument? {
        try Task.checkCancellation()
        guard let route, let child else { throw SandboxError.disconnected }
        guard activeBatch == nil else { throw SandboxError.busy }
        let request = SandboxRequest(route: requested, action: .handoff(operation, expectedSequence: expectedSequence))
        try request.validate(for: route)
        guard expectedSequence == lastSequence else { throw SandboxError.wrongSession }
        var document: CalculatorDocument?
        let reply: SandboxHandoffReply = try await contact(request, with: child) { response in
            guard response.route == route, response.sequence == expectedSequence, response.operation == operation else {
                throw SandboxError.wrongSession
            }
            guard operation == .takeDocument && response.failure == nil else {
                guard response.document == nil else { throw SandboxError.invalidFrame }
                return
            }
            guard let bytes = response.document, let file = try? CalculatorDocument.decode(bytes),
                  CalculatorSessionIdentity.isHP50g215(model: file.model, packedROM: file.rom) else {
                throw SandboxError.invalidSnapshot
            }
            // Retire the endpoint under the same reservation that validated the handoff.
            stop()
            document = file
        }
        if let failure = reply.failure { throw failure }
        return document
    }

    private func exchange<T: Encodable & Sendable>(
        _ message: T, with current: Child, interrupt: SandboxRequest? = nil, batch: UUID? = nil,
        validate: (SandboxObservation) throws -> Void
    ) async throws -> SandboxObservation {
        try await contact(message, with: current, interrupt: interrupt, batch: batch) { reply in
            guard reply.sequence == lastSequence + 1 else { throw SandboxError.wrongSession }
            try validate(reply)
            lastUsage = (reply.route.launch.owner, reply.usage)
            route = reply.route
            lastSequence = reply.sequence
        }
    }

    private func contact<T: Encodable & Sendable, Reply: Decodable & Sendable>(
        _ message: T, with current: Child, interrupt: SandboxRequest? = nil, batch: UUID? = nil,
        validate: (Reply) throws -> Void
    ) async throws -> Reply {
        // Serial socket I/O alone would allow another write before this reply's identity has been checked.
        guard child === current else { throw SandboxError.wrongSession }
        guard inFlight == nil else { throw SandboxError.busy }
        inFlight = current
        defer { if inFlight === current { inFlight = nil } }
        do {
            try Task.checkCancellation()
            let reply: Reply
            if interrupt != nil || batch != nil {
                // Wait for proof of release even if cancelled. A lost receipt still retires the connection.
                reply = try await current.channel.exchange(message, interrupt: interrupt)
            } else {
                reply = try await withTaskCancellationHandler {
                    try await current.channel.exchange(message)
                } onCancel: {
                    current.channel.disconnect()
                }
                try Task.checkCancellation()
            }
            // A stop, replacement or conversation switch can happen while the socket is blocked.
            guard child === current else { throw SandboxError.wrongSession }
            try validate(reply)
            return reply
        } catch {
            if child === current { stop() }
            try Task.checkCancellation()
            throw error
        }
    }

    func stop() {
        pendingCopy = nil
        restorations.removeAll()
        inFlight = nil
        activeBatch = nil
        lastSequence = 0
        route = nil
        let previous = child
        child = nil
        previous?.stop()
    }

    private final class Child: Sendable {
        let process = Process()
        let channel: SandboxChannel
        let launch: SandboxLaunch
        let copied: Bool
        private let exited = DispatchSemaphore(value: 0)

        init(executableURL: URL, launch: SandboxLaunch, copied: Bool,
             onExit: @escaping @MainActor @Sendable (Process) -> Void) throws {
            self.launch = launch
            self.copied = copied
            let pair = try SandboxChannel.pair()
            defer { try? pair.child.close() }
            channel = pair.parent
            process.executableURL = executableURL
            process.arguments = [SandboxHelper.argument]
            // Do not pass provider credentials, control socket overrides or the user's working directory.
            process.environment = [:]
            process.currentDirectoryURL = URL(fileURLWithPath: "/")
            process.standardInput = pair.child
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            process.terminationHandler = { [exited] task in
                exited.signal()
                Task { @MainActor in onExit(task) }
            }
            try process.run()
        }

        func stop() {
            channel.disconnect()
            guard process.isRunning, exited.wait(timeout: .now() + .milliseconds(250)) == .timedOut,
                  process.isRunning else { return }
            // Even a stuck emulator cannot veto document replacement or leave a child behind on quit.
            kill(process.processIdentifier, SIGKILL)
            _ = exited.wait(timeout: .now() + .seconds(1))
        }
    }
}
