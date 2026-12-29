import Darwin
import Emu48LegacyCore
import Foundation
import Mac50gHost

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
    private let limits: SandboxLimits
    private var interrupted = false
    private let copied: Bool
    private var route: SandboxRoute
    private var checkpoints: [(handle: SandboxCheckpoint, state: SandboxSavedState)] = []
    private static let maximumCheckpoints = 8
    private var idle: Task<Void, Never>?
    private var paused = true
    private var sequence: UInt64 = 0
    private let keyboard = SandboxKeyboard()
    private var source: CalculatorReadback?
    private var sourceIsStable = false

    private init(_ boot: SandboxBoot) throws {
        guard boot.launch.access != .disabled else { throw SandboxError.accessDenied }
        guard CalculatorSessionIdentity.isHP50g215(model: HPEmu48LegacyModel50g, packedROM: boot.rom) else {
            throw SandboxError.unsupportedROM
        }
        let bytes = try boot.machine.map { try MachineStateStore.decodeEnvelope($0, expectedROM: boot.rom) }
        copied = bytes != nil
        session = try EmulatorSession.headless(rom: boot.rom, snapshot: bytes)
        limits = boot.limits ?? .init()
        try session.installSandboxBudget(SandboxBudget(limits: limits, usage: boot.usage ?? .init()))
        let initial = session.copyCalculatorReadback()
        if let bytes {
            guard initial.status?.cpuIdle == true, initial.status?.keyboardPending == false,
                  try session.captureDocumentSnapshot() == bytes else { throw SandboxError.invalidSnapshot }
        }
        guard let identity = initial.identity else { throw SandboxError.wrongSession }
        route = SandboxRoute(role: "sandbox", launch: boot.launch, sessionID: identity.id)
        keyboard.attach(to: session)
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
        var handedOff = false
        while true {
            let request: SandboxRequest
            do {
                request = try await channel.next()
            } catch SandboxError.disconnected {
                return
            }
            // After sending a document, wait only for the host to acknowledge it by closing the socket.
            guard !handedOff else { throw SandboxError.accessDenied }
            try request.validate(for: route)
            if case let .interruptGesture(target) = request.action {
                // A cancellation may cross the completed reply. It can never cancel a later request.
                guard target == sequence else { throw SandboxError.invalidFrame }
                continue
            }
            if case let .handoff(operation, expected) = request.action {
                let reply = try handoff(operation, expectedSequence: expected)
                handedOff = reply.document != nil
                try channel.send(reply)
                continue
            }
            let reply = try await execute(request.action, channel: channel)
            switch request.action {
            case .observe, .saveCheckpoint:
                let sample = reply.stop == nil && reply.failure == nil ? reply.readback : nil
                sourceIsStable = source.map { sample?.matchesSandboxSource($0) == true } ?? false
                source = sample
            default:
                source = nil
                sourceIsStable = false
            }
            try channel.send(reply)
        }
    }

    private func handoff(_ operation: SandboxHandoff, expectedSequence: UInt64) throws -> SandboxHandoffReply {
        var reply = SandboxHandoffReply(route: route, sequence: sequence, operation: operation)
        let saved: SandboxSavedState
        let wasPaused = paused
        do {
            guard expectedSequence == sequence else { throw SandboxError.wrongSession }
            if try stopped() { throw SandboxError.requiresRestore }
            guard sourceIsStable, let source else { throw SandboxError.busy }
            let current = session.copyCalculatorReadback()
            // Emu48 IO.H: LA5 is busy and LA6 is transmitting. SHUTDN alone can mean a program is waiting.
            guard let status = current.status, status.cpuIdle, status.annunciators & 0x30 == 0,
                  session.sandboxKeyboardReleased else { throw SandboxError.busy }
            guard current.matchesSandboxSource(source) else { throw SandboxError.screenChanged }
            if operation == .verifySource { return reply }

            // Capture the machine and settle the printer transport in one worker query. Only the
            // machine leaves this process. A clock wake or key between the checks invalidates the save.
            idle?.cancel()
            session.stop()
            paused = true
            if try stopped() { throw SandboxError.requiresRestore }
            saved = try session.saveSandboxState(sessionID: route.sessionID)
            guard saved.readback.matchesSandboxSource(source) else { throw SandboxError.screenChanged }
        } catch let error as SandboxError {
            // A rejected freeze must not strand a previously running worker between instructions.
            if !wasPaused, paused, try !stopped() {
                resume()
                schedulePause()
            }
            reply.failure = error
            return reply
        }

        // Reopen on this disposable core, never on the user's calculator. Any failure after replacement
        // retires this helper without returning a document or accepting another key.
        guard let rom = session.sandboxROM else { throw SandboxError.unsupportedROM }
        let bytes = try MachineStateStore.decodeEnvelope(saved.machine.envelope, expectedROM: rom)
        let file = CalculatorDocument(id: UUID(), model: HPEmu48LegacyModel50g, rom: rom, snapshot: bytes)
        let encoded = try file.encode()
        let checked = try CalculatorDocument.decode(encoded)
        guard checked.rom == rom, checked.snapshot == bytes else { throw SandboxError.invalidSnapshot }
        session = try session.replacingDocument(checked.rom, model: checked.model, snapshot: checked.snapshot).session
        let reopened = session.copyCalculatorReadback()
        guard try session.captureDocumentSnapshot() == bytes, session.sandboxKeyboardReleased,
              saved.machine.matches(reopened), case let .captured(_, tape) = reopened.paper, tape.isEmpty else {
            throw SandboxError.invalidSnapshot
        }
        reply.document = encoded
        return reply
    }

    private func execute(_ action: SandboxAction, channel: SandboxChannel) async throws -> SandboxObservation {
        switch action {
        case .observe:
            if !paused { _ = try session.sandboxBudget(observing: true) }
        case let .tap(key): return try await play(.tap(key), channel: channel)
        case let .gesture(gesture, expectation):
            // The display can change autonomously after recognition in the parent. Recheck before key-down.
            if let expectation {
                guard let sample = try await idleDisplay(),
                      expectation.matches(sample.display, top: sample.top, for: gesture) else {
                    return try rejection(.screenChanged)
                }
            }
            return try await play(gesture, channel: channel)
        case .interruptExecution:
            idle?.cancel()
            if try !stopped() { interrupted = true }
            session.stop()
            paused = true
            guard session.sandboxKeyboardReleased else { throw SandboxError.inputFailed }
        case .interruptGesture, .handoff: throw SandboxError.invalidFrame
        case .saveCheckpoint:
            if try stopped() { return try rejection(.requiresRestore) }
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
            session.stop()
            let cost = try session.sandboxBudget().usage
            session = try session.restoringSandboxState(checkpoints[index].state)
            try session.installSandboxBudget(SandboxBudget(limits: limits, usage: cost))
            interrupted = false
            paused = true
            keyboard.attach(to: session)
            guard let identity = session.copyCalculatorReadback().identity else { throw SandboxError.invalidSnapshot }
            route = SandboxRoute(role: route.role, launch: route.launch, sessionID: identity.id,
                                 stateRevision: route.stateRevision + 1)
            checkpoints.removeSubrange((index + 1)...)
        case let .continueTask(owner, access, checkpoint):
            if let checkpoint, !checkpoints.contains(where: { $0.handle == checkpoint }) {
                return try rejection(.staleCheckpoint)
            }
            // Only a validated higher task revision can renew the budget. Drain the old worker first
            // so a running program cannot consume the next task's allowance or resume without recovery.
            idle?.cancel()
            if !paused {
                session.stop()
                paused = true
            }
            guard session.sandboxKeyboardReleased else { throw SandboxError.inputFailed }
            interrupted = try stopped() || session.copyControlState().state.shutdown == 0
            try session.installSandboxBudget(SandboxBudget(limits: limits, usage: .init()))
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
        let budget = try session.sandboxBudget()
        let stop = interrupted ? .interrupted : budget.stop
        if stop != nil, !paused {
            session.stop()
            paused = true
        }
        let readback = sample ?? session.copyCalculatorReadback(includingProtection: copied)
        guard readback.identity?.id == route.sessionID else { throw SandboxError.wrongSession }
        sequence += 1
        return SandboxObservation(route: route, sequence: sequence, readback: readback,
                                  paused: paused, edges: keyboard.drain(), stop: stop, usage: budget.usage)
    }

    private func stopped() throws -> Bool {
        if interrupted { return true }
        return try session.sandboxBudget().stop != nil
    }

    private func idleDisplay() async throws -> (display: SandboxDisplay, top: Data?)? {
        // An editor can wake for a cursor blink between the two processes' checks. Wait only for idle,
        // never for a mismatched label to change back. No key has been queued at this point.
        let deadline = ContinuousClock.now + .milliseconds(300)
        repeat {
            if try stopped() { return nil }
            let sample = session.copyCalculatorReadback()
            guard let status = sample.status, !status.keyboardPending else { return nil }
            if status.cpuIdle, let pixels = sample.pixels, let modifiers = sample.modifiers {
                let display = try SandboxDisplay.read(pixels: pixels, displayOn: status.displayOn, modifiers: modifiers)
                if display.kind == .mainStack, case let .captured(levels) = sample.stack {
                    return (display, levels.first)
                }
                return (display, nil)
            }
            try await Task.sleep(for: .milliseconds(5))
        } while ContinuousClock.now < deadline
        return nil
    }

    private func resume() {
        guard paused else { return }
        session.start { _ in }
        paused = false
    }

    private func play(_ gesture: SandboxGesture, channel: SandboxChannel) async throws -> SandboxObservation {
        if try stopped() { return try rejection(.requiresRestore) }
        idle?.cancel()
        if try session.sandboxBudget(starting: gesture.keys.count).stop != nil { return try observation() }
        resume()
        do {
            try await keyboard.play(gesture, on: session, id: route.sessionID) {
                if try self.stopped() { throw CancellationError() }
                guard try channel.hasInput() else { return }
                let signal: SandboxRequest = try await channel.next()
                try signal.validate(for: self.route)
                guard case let .interruptGesture(target) = signal.action, target == self.sequence + 1 else {
                    throw SandboxError.invalidFrame
                }
                self.interrupted = true
                throw CancellationError()
            }
            guard session.sandboxKeyboardReleased else { throw SandboxError.inputFailed }
            schedulePause()
            return try observation()
        } catch is CancellationError {
            // Stop drains deferred releases as well as active sources, even when the ROM is busy.
            session.stop()
            paused = true
            guard session.sandboxKeyboardReleased else { throw SandboxError.inputFailed }
            return try observation()
        }
    }

    private func schedulePause() {
        idle = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(2))
                while let self {
                    if try stopped() { return }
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
