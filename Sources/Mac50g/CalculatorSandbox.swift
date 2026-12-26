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
}

struct SandboxBoot: Codable, Sendable {
    let launch: SandboxLaunch
    let rom: Data
}

enum SandboxAction: Codable, Sendable {
    case observe
    case tap(HP50gKey)
}

struct SandboxRequest: Codable, Sendable {
    let route: SandboxRoute
    let action: SandboxAction

    func validate(for expected: SandboxRoute) throws {
        guard route == expected, route.role == "sandbox" else { throw SandboxError.wrongSession }
        guard route.launch.access != .disabled else { throw SandboxError.accessDenied }
        if case .tap = action, route.launch.access != .readWrite { throw SandboxError.accessDenied }
    }
}

struct SandboxMatrixEdge: Codable, Equatable, Sendable {
    let row: UInt8
    let mask: UInt16
    let pressed: Bool

    init(_ change: KeyboardMatrixChange) {
        row = change.key.row
        mask = change.key.mask
        pressed = change.pressed
    }
}

struct SandboxObservation: Codable, Sendable {
    let route: SandboxRoute
    let sequence: UInt64
    let readback: CalculatorReadback
    let paused: Bool
    let edges: [SandboxMatrixEdge]

    var cpuIdle: Bool { readback.status?.cpuIdle == true }
    var keyboardPending: Bool { readback.status?.keyboardPending != false }
    var displayOn: Bool { readback.status?.displayOn == true }
    var cycles: UInt64 { readback.status?.cycles ?? 0 }

    func validate(for launch: SandboxLaunch) throws {
        guard route.role == "sandbox", route.launch == launch, let identity = readback.identity,
              identity.model == "HP50g", identity.rom == "2.15", identity.id == route.sessionID,
              readback.status != nil else { throw SandboxError.wrongSession }
    }
}

enum SandboxError: LocalizedError {
    case accessDenied, unsupportedROM, wrongSession, invalidFrame, disconnected, inputFailed, busy

    var errorDescription: String? {
        switch self {
        case .accessDenied: "Device access does not allow this sandbox operation."
        case .unsupportedROM: "The sandbox requires the unmodified HP 50g ROM 2.15."
        case .wrongSession: "The sandbox instance or ROM session has changed."
        case .invalidFrame: "Invalid sandbox message length."
        case .disconnected: "The sandbox connection is unavailable."
        case .inputFailed: "The sandbox could not confirm key release."
        case .busy: "Wait for the previous sandbox operation to finish."
        }
    }
}

/// The application owns the only endpoint. Keep it out of the foreground control service and the web client.
@MainActor
final class CalculatorSandbox {
    private let executableURL: URL?
    private var child: Child?
    private var route: SandboxRoute?
    private var inFlight: Child?
    var processIdentifier: Int32? { child?.process.processIdentifier }

    init(executableURL: URL? = Bundle.main.executableURL) {
        self.executableURL = executableURL
    }

    func start(for owner: SandboxOwner, from foreground: EmulatorSession, access: SandboxAccess) async throws -> SandboxRoute {
        guard access != .disabled else {
            stop()
            throw SandboxError.accessDenied
        }
        try Task.checkCancellation()
        guard inFlight == nil else { throw SandboxError.busy }
        if let route, route.launch.owner == owner, route.launch.access == access {
            _ = try await perform(.observe, on: route)
            return route
        }
        stop()
        guard let rom = foreground.sandboxROM else { throw SandboxError.unsupportedROM }
        guard let executableURL else { throw SandboxError.disconnected }
        let launch = SandboxLaunch(owner: owner, access: access, instanceID: UUID())
        let next = try Child(executableURL: executableURL) { [weak self] process in
            // A late exit notification must not invalidate the next owner.
            if self?.child?.process === process { self?.stop() }
        }
        child = next
        let ready = try await exchange(SandboxBoot(launch: launch, rom: rom), with: next, launch: launch)
        route = ready.route
        return ready.route
    }

    func perform(_ action: SandboxAction, on requested: SandboxRoute) async throws -> SandboxObservation {
        guard let route, let child else { throw SandboxError.disconnected }
        let request = SandboxRequest(route: requested, action: action)
        try request.validate(for: route)
        return try await exchange(request, with: child, launch: route.launch)
    }

    private func exchange<T: Encodable & Sendable>(
        _ message: T, with current: Child, launch: SandboxLaunch
    ) async throws -> SandboxObservation {
        // Serial socket I/O alone would allow another write before this reply's identity has been checked.
        guard inFlight == nil else { throw SandboxError.busy }
        inFlight = current
        defer { if inFlight === current { inFlight = nil } }
        do {
            try Task.checkCancellation()
            let reply: SandboxObservation = try await withTaskCancellationHandler {
                try await current.channel.exchange(message)
            } onCancel: {
                current.channel.disconnect()
            }
            try Task.checkCancellation()
            // A stop, replacement or conversation switch can happen while the socket is blocked.
            guard child === current, route == nil || route == reply.route else { throw SandboxError.wrongSession }
            try reply.validate(for: launch)
            return reply
        } catch {
            if child === current { stop() }
            throw error
        }
    }

    func stop() {
        inFlight = nil
        route = nil
        let previous = child
        child = nil
        previous?.stop()
    }

    private final class Child: Sendable {
        let process = Process()
        let channel: SandboxChannel
        private let exited = DispatchSemaphore(value: 0)

        init(executableURL: URL, onExit: @escaping @MainActor @Sendable (Process) -> Void) throws {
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
