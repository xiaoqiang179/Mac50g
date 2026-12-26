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

    private let session: EmulatorSession
    private let route: SandboxRoute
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
        session = try EmulatorSession.headless(rom: boot.rom)
        guard let identity = session.copyCalculatorReadback().identity else { throw SandboxError.wrongSession }
        route = SandboxRoute(role: "sandbox", launch: boot.launch, sessionID: identity.id)
        #if DEBUG
        session.setMatrixObserver { [trace] edge in trace.withLock { $0.append(SandboxMatrixEdge(edge)) } }
        #endif
    }

    private func serve(_ channel: SandboxChannel) async throws {
        defer {
            idle?.cancel()
            session.stop()
        }
        resume()
        schedulePause()
        try channel.send(observation())
        while true {
            let request: SandboxRequest
            do {
                request = try await channel.next()
            } catch SandboxError.disconnected {
                return
            }
            try request.validate(for: route)
            if case let .tap(key) = request.action {
                try await tap(key)
            }
            // Passive inspection, including while paused, must not advance calculator time.
            try channel.send(observation())
        }
    }

    private func observation() throws -> SandboxObservation {
        let readback = session.copyCalculatorReadback()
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
