import Darwin
import Emu48LegacyCore
import Foundation
import Mac50gHost
import os

/// Run in a fresh process. The legacy CPU, ports, flash and printer transport are process globals.
@MainActor
final class SandboxHelper {
    nonisolated static let argument = "--calculator-sandbox-helper"

    static func run() -> Never {
        let parentID = getppid()
        guard CommandLine.arguments.count == 2, parentID > 1 else { exit(EX_USAGE) }
        let parent = DispatchSource.makeProcessSource(identifier: parentID, eventMask: .exit, queue: .global())
        parent.setEventHandler { _exit(EXIT_SUCCESS) }
        parent.resume()
        Task {
            do {
                let channel = try SandboxChannel(FileHandle(fileDescriptor: STDIN_FILENO, closeOnDealloc: false))
                let boot: SandboxBoot = try await channel.next()
                let helper = try SandboxHelper(boot)
                try await helper.serve(channel)
                parent.cancel()
                exit(EXIT_SUCCESS)
            } catch {
                exit(EXIT_FAILURE)
            }
        }
        dispatchMain()
    }

    private var session: EmulatorSession
    private let copied: Bool
    private var route: SandboxRoute
    private var checkpoints: [(handle: SandboxCheckpoint, state: SandboxSavedState)] = []
    private static let maximumCheckpoints = 8
    private var idle: Task<Void, Never>?
    private var paused = true
    private var sequence: UInt64 = 0
    #if DEBUG
    private let trace = OSAllocatedUnfairLock(initialState: [SandboxMatrixEdge]())
    #endif

    private init(_ boot: SandboxBoot) throws {
        guard boot.launch.access != .disabled else { throw SandboxError.accessDenied }
        guard CalculatorSessionIdentity.isHP50g215(model: HPEmu48LegacyModel50g, packedROM: boot.rom) else {
            throw SandboxError.unsupportedROM
        }
        let bytes = try boot.machine.map { try MachineStateStore.decodeEnvelope($0, expectedROM: boot.rom) }
        copied = bytes != nil
        session = try EmulatorSession.headless(rom: boot.rom, snapshot: bytes)
        let initial = session.copyCalculatorReadback()
        if let bytes {
            guard initial.status?.cpuIdle == true, initial.status?.keyboardPending == false,
                  try session.captureDocumentSnapshot() == bytes else { throw SandboxError.invalidSnapshot }
        }
        guard let identity = initial.identity else { throw SandboxError.wrongSession }
        route = SandboxRoute(role: "sandbox", launch: boot.launch, sessionID: identity.id)
        observeMatrix()
    }

    private func observeMatrix() {
        #if DEBUG
        session.setMatrixObserver { [trace] edge in trace.withLock { $0.append(SandboxMatrixEdge(edge)) } }
        #endif
    }

    private func serve(_ channel: SandboxChannel) async throws {
        defer {
            idle?.cancel()
            session.stop()
        }
        // A copy stays frozen until the host has verified the source frame and the first input arrives.
        if !copied {
            resume()
            schedulePause()
        }
        try channel.send(observation())
        while true {
            let request: SandboxRequest
            do {
                request = try await channel.next()
            } catch SandboxError.disconnected {
                return
            }
            try request.validate(for: route)
            try channel.send(await execute(request.action))
        }
    }

    private func execute(_ action: SandboxAction) async throws -> SandboxObservation {
        switch action {
        case .observe: break
        case let .tap(key):
            try await tap(key)
        case .saveCheckpoint:
            let state: SandboxSavedState
            do {
                state = try session.saveSandboxState(sessionID: route.sessionID)
            } catch SandboxError.busy {
                return try rejection(.busy)
            }
            let handle = SandboxCheckpoint(id: UUID(), instanceID: route.launch.instanceID,
                                           conversationID: route.launch.owner.conversationID)
            if checkpoints.count == Self.maximumCheckpoints { checkpoints.removeFirst() }
            checkpoints.append((handle, state))
            // The ROM may already be running again. A save receipt must describe the exact checkpoint.
            var reply = try observation(at: state.readback)
            reply.checkpoint = handle
            return reply
        case let .restore(handle):
            guard let index = checkpoints.firstIndex(where: { $0.handle == handle }) else {
                return try rejection(.staleCheckpoint)
            }
            // A failed replacement ends this helper. Never continue on an unverified mix of machine and printer.
            idle?.cancel()
            session = try session.restoringSandboxState(checkpoints[index].state)
            paused = true
            observeMatrix()
            guard let identity = session.copyCalculatorReadback().identity else { throw SandboxError.invalidSnapshot }
            route = SandboxRoute(role: route.role, launch: route.launch, sessionID: identity.id,
                                 stateRevision: route.stateRevision + 1)
            checkpoints.removeSubrange((index + 1)...)
        case let .continueTask(owner, access, checkpoint):
            if let checkpoint, !checkpoints.contains(where: { $0.handle == checkpoint }) {
                return try rejection(.staleCheckpoint)
            }
            let launch = SandboxLaunch(owner: owner, access: access, instanceID: route.launch.instanceID)
            route = SandboxRoute(role: route.role, launch: launch, sessionID: route.sessionID,
                                 stateRevision: route.stateRevision)
        }
        return try observation()
    }

    private func rejection(_ error: SandboxError) throws -> SandboxObservation {
        var reply = try observation()
        reply.failure = error
        return reply
    }

    private func observation(at sample: CalculatorReadback? = nil) throws -> SandboxObservation {
        let readback = sample ?? session.copyCalculatorReadback()
        guard readback.identity?.id == route.sessionID else { throw SandboxError.wrongSession }
        #if DEBUG
        let edges = trace.withLock { events in
            defer { events.removeAll() }
            return events
        }
        #else
        let edges: [SandboxMatrixEdge] = []
        #endif
        sequence += 1
        return SandboxObservation(route: route, sequence: sequence, readback: readback, paused: paused, edges: edges)
    }

    private func resume() {
        guard paused else { return }
        session.start { _ in }
        paused = false
    }

    private func tap(_ key: HP50gKey) async throws {
        idle?.cancel()
        resume()
        let sample = session.copyCalculatorReadback()
        guard sample.identity?.id == route.sessionID, let before = sample.inputProgress,
              session.enqueueControlTap(key, holdMilliseconds: 60, sessionID: route.sessionID) else {
            throw SandboxError.inputFailed
        }
        let deadline = ContinuousClock.now + .seconds(2)
        // Enqueueing cannot confirm an actual down/up pair. Never park the worker with a key in flight.
        repeat {
            try await Task.sleep(for: .milliseconds(10))
            if !session.copyControlState().keyboardPending,
               session.copyCalculatorReadback().inputProgress?.confirms(1, since: before) == true {
                schedulePause()
                return
            }
        } while ContinuousClock.now < deadline
        throw SandboxError.inputFailed
    }

    private func schedulePause() {
        idle = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(2))
                while let self {
                    let status = session.copyControlState()
                    if !status.keyboardPending, status.state.shutdown != 0 {
                        session.stop()
                        paused = true
                        return
                    }
                    try await Task.sleep(for: .milliseconds(100))
                }
            } catch { return }
        }
    }
}
