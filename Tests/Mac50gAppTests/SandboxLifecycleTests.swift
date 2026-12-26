import Darwin
import Emu48LegacyCore
import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

final class SandboxLifecycleTests: XCTestCase {
    private var executable: URL {
        Bundle(for: Self.self).bundleURL.deletingLastPathComponent().appendingPathComponent("Mac50g")
    }

    private let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)

    @MainActor
    private func foreground() throws -> EmulatorSession {
        guard let path = ProcessInfo.processInfo.environment["HP50G_ROM"] else {
            throw XCTSkip("Set HP50G_ROM to test the sandbox with HP 50g ROM 2.15.")
        }
        let packed = try EmulatorSession.prepareROM(at: URL(fileURLWithPath: path), model: HPEmu48LegacyModel50g)
        return try EmulatorSession.headless(rom: packed)
    }

    @MainActor
    func testDisabledAccessPrecedesROMAndEndpointLookup() async throws {
        let empty = EmulatorSession(persistenceEnabled: false, audioEnabled: false, applicationSupport: nil)
        let sandbox = CalculatorSandbox(executableURL: nil)
        do {
            _ = try await sandbox.start(for: owner, from: empty, access: .disabled)
            XCTFail("A disabled device must not be started.")
        } catch SandboxError.accessDenied {}
        var invalid = Data(repeating: 0xff, count: 2_097_152)
        invalid[0] = 0xf6
        _ = try empty.replacingROM(invalid, model: HPEmu48LegacyModel50g)
        defer { empty.stop() }
        do {
            _ = try await sandbox.start(for: owner, from: empty, access: .readWrite)
            XCTFail("The ROM size cannot establish the firmware version.")
        } catch SandboxError.unsupportedROM {}
        XCTAssertNil(sandbox.processIdentifier)
    }

    private static func expectExit(_ task: Process, status: Int32) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while task.isRunning && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(25))
        }
        guard !task.isRunning else { return XCTFail("Helper did not exit.") }
        XCTAssertEqual(task.terminationReason, .exit)
        XCTAssertEqual(task.terminationStatus, status)
    }

    private func helperPeer() throws -> (SandboxChannel, Process) {
        // Bypass the parent validator to check the helper's own trust boundary.
        let (channel, endpoint) = try SandboxChannel.pair()
        let task = Process()
        task.executableURL = executable
        task.arguments = [SandboxHelper.argument]
        task.environment = [:]
        task.standardInput = endpoint
        try task.run()
        try endpoint.close()
        return (channel, task)
    }

    func testHelperWithoutInheritedSocketExitsBeforeOpeningAnApp() async throws {
        let task = Process()
        task.executableURL = executable
        task.arguments = [SandboxHelper.argument]
        task.environment = [:]
        task.standardInput = FileHandle.nullDevice
        try task.run()
        defer { if task.isRunning { task.terminate() } }
        try await Self.expectExit(task, status: EXIT_FAILURE)
    }

    @MainActor
    func testHelperRejectsStaleSessionOnWireAndExitsWhenPeerCloses() async throws {
        let foreground = try foreground()
        defer { foreground.stop() }
        let rom = try XCTUnwrap(foreground.sandboxROM)
        for sendStaleWrite in [false, true] {
            let (channel, task) = try helperPeer()
            defer { if task.isRunning { task.terminate() } }
            let launch = SandboxLaunch(owner: owner, access: .readWrite, instanceID: UUID())
            let ready: SandboxObservation = try await channel.exchange(SandboxBoot(launch: launch, rom: rom))
            try ready.validate(for: launch)
            if sendStaleWrite {
                let stale = SandboxRoute(role: ready.route.role, launch: launch, sessionID: UUID())
                let bad = SandboxRequest(route: stale, action: .tap(.one))
                do {
                    let _: SandboxObservation = try await channel.exchange(bad)
                    XCTFail("The helper accepted an invalid ROM session.")
                } catch SandboxError.disconnected {}
            } else {
                channel.disconnect()
            }
            try await Self.expectExit(task, status: sendStaleWrite ? EXIT_FAILURE : EXIT_SUCCESS)
        }
        XCTAssertEqual(foreground.copyCalculatorReadback().inputProgress?.presses, 0)
    }

    @MainActor
    func testIdentityAndReadOnlyChecksPrecedeInputAndOldRoutesExpire() async throws {
        let foreground = try foreground()
        defer { foreground.stop() }
        let before = foreground.copyCalculatorReadback()
        let sandbox = CalculatorSandbox(executableURL: executable)
        defer { sandbox.stop() }
        let route = try await sandbox.start(for: owner, from: foreground, access: .readWrite)
        let initialPID = try XCTUnwrap(sandbox.processIdentifier)
        let same = try await sandbox.start(for: owner, from: foreground, access: .readWrite)
        XCTAssertEqual(route, same)
        XCTAssertNotEqual(route.sessionID, before.identity?.id)
        let revised = SandboxOwner(conversationID: owner.conversationID, taskRevision: 2)
        let other = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let wrong = [
            SandboxRoute(role: "foreground", launch: route.launch, sessionID: route.sessionID),
            SandboxRoute(role: route.role, launch: route.launch, sessionID: UUID()),
            SandboxRoute(role: route.role, launch: .init(owner: owner, access: .readWrite, instanceID: UUID()),
                         sessionID: route.sessionID),
        ] + [revised, other].map {
            SandboxRoute(role: route.role, launch: .init(owner: $0, access: .readWrite, instanceID: route.launch.instanceID),
                         sessionID: route.sessionID)
        }
        for bad in wrong {
            do {
                _ = try await sandbox.perform(.tap(.nine), on: bad)
                XCTFail("An unrelated route was accepted.")
            } catch SandboxError.wrongSession {}
        }
        let clean = try await sandbox.perform(.observe, on: route)
        XCTAssertEqual(clean.readback.inputProgress?.presses, 0)
        XCTAssertEqual(clean.sequence, 3, "Rejected writes must not reach the helper.")
        let readOnly = try await sandbox.start(for: other, from: foreground, access: .readOnly)
        XCTAssertNotEqual(readOnly.sessionID, route.sessionID)
        XCTAssertNotEqual(readOnly.launch.instanceID, route.launch.instanceID)
        XCTAssertEqual(kill(initialPID, 0), -1)
        do {
            _ = try await sandbox.perform(.tap(.nine), on: readOnly)
            XCTFail("Read-only mode allowed input.")
        } catch SandboxError.accessDenied {}
        do {
            _ = try await sandbox.perform(.tap(.nine), on: route)
            XCTFail("An old session sent input to a new calculator.")
        } catch SandboxError.wrongSession {}
        let fresh = try await sandbox.perform(.observe, on: readOnly)
        XCTAssertEqual(fresh.readback.inputProgress?.presses, 0)
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        sandbox.stop()
        XCTAssertNil(sandbox.processIdentifier)
        XCTAssertEqual(kill(pid, 0), -1)
        let after = foreground.copyCalculatorReadback()
        XCTAssertEqual(after.identity?.id, before.identity?.id)
        XCTAssertEqual(after.status?.cycles, before.status?.cycles)
        XCTAssertEqual(after.inputProgress?.presses, 0)
        XCTAssertEqual(after.paper, before.paper)
    }

    @MainActor
    func testStoppingAHungHelperInterruptsPendingReadAndRejectsConcurrentWrites() async throws {
        let foreground = try foreground()
        defer { foreground.stop() }
        let sandbox = CalculatorSandbox(executableURL: executable)
        defer { sandbox.stop() }
        let route = try await sandbox.start(for: owner, from: foreground, access: .readWrite)
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        guard pid > 1, pid != getpid(), kill(pid, SIGSTOP) == 0 else { return XCTFail("No private helper.") }
        let read = Task { @MainActor in try await sandbox.perform(.observe, on: route) }
        try await Task.sleep(for: .milliseconds(100))
        do {
            _ = try await sandbox.perform(.tap(.one), on: route)
            XCTFail("A write overtook a pending read.")
        } catch SandboxError.busy {}
        sandbox.stop()
        XCTAssertEqual(kill(pid, 0), -1)
        if case .success = await read.result { XCTFail("An invalidated observation escaped.") }
        do {
            _ = try await sandbox.perform(.tap(.one), on: route)
            XCTFail("A missing endpoint accepted a write.")
        } catch SandboxError.disconnected {}
        XCTAssertEqual(foreground.copyCalculatorReadback().inputProgress?.presses, 0)
    }

    @MainActor
    func testUnresponsiveHelperTimesOutWithoutManualStop() async throws {
        let foreground = try foreground()
        defer { foreground.stop() }
        let sandbox = CalculatorSandbox(executableURL: executable)
        defer { sandbox.stop() }
        let route = try await sandbox.start(for: owner, from: foreground, access: .readWrite)
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        guard pid > 1, pid != getpid(), kill(pid, SIGSTOP) == 0 else { return XCTFail("No private helper.") }
        let watchdog = Task {
            try await Task.sleep(for: .seconds(10))
            XCTFail("Socket timeout did not retire the suspended helper.")
            sandbox.stop()
        }
        defer { watchdog.cancel() }
        do {
            _ = try await sandbox.perform(.observe, on: route)
            XCTFail("A suspended helper replied.")
        } catch {
            XCTAssertNil(sandbox.processIdentifier)
            XCTAssertEqual(kill(pid, 0), -1)
        }
    }
}

// Keep the local process stationary so any unexpected change to its machine image is observable.
@MainActor
extension SandboxLifecycleTests {
    private func idleForeground() async throws -> EmulatorSession {
        let session = try foreground()
        session.start { _ in }
        defer { session.stop() }
        let deadline = ContinuousClock.now + .seconds(12)
        while ContinuousClock.now < deadline {
            let sample = session.copyCalculatorReadback()
            if sample.status?.cpuIdle == true, sample.status?.keyboardPending == false,
               let pixels = sample.pixels, HP50gLCDRecognition.recognize(pixels: pixels).text.contains("F6: NO") {
                return session
            }
            try await Task.sleep(for: .milliseconds(80))
        }
        throw SandboxError.busy
    }

    private func reject<T>(_ expected: SandboxError, file: StaticString = #filePath, line: UInt = #line,
                           _ perform: () async throws -> T) async throws {
        do {
            _ = try await perform()
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch let error as SandboxError {
            XCTAssertEqual(error, expected, file: file, line: line)
        }
    }

    func testCopyRequiresSingleApprovalForThisOwnerHostAndROMSession() async throws {
        let foreground = try await idleForeground()
        defer { foreground.stop() }
        let sandbox = CalculatorSandbox(executableURL: executable)
        defer { sandbox.stop() }
        let control = CalculatorControlHandler(host: foreground)
        let id = try XCTUnwrap(foreground.copyCalculatorReadback().identity?.id)
        let original = try foreground.captureDocumentSnapshot()
        let other = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let stale = sandbox.approveCopy(for: owner, sessionID: UUID(), through: control)
        try await reject(.wrongSession) {
            try await sandbox.start(for: owner, from: foreground, access: .readOnly, copy: stale)
        }
        let approval = sandbox.approveCopy(for: owner, sessionID: id, through: control)
        try await reject(.accessDenied) {
            try await sandbox.start(for: other, from: foreground, access: .readOnly, copy: approval)
        }
        XCTAssertNil(sandbox.processIdentifier)
        let copied = try await sandbox.start(for: owner, from: foreground, access: .readOnly, copy: approval)
        try await reject(.accessDenied) {
            try await sandbox.start(for: owner, from: foreground, access: .readWrite, copy: approval)
        }
        try await reject(.accessDenied) { try await sandbox.saveCheckpoint(on: copied) }
        let clean = try await sandbox.start(for: owner, from: foreground, access: .readOnly)
        XCTAssertNotEqual(copied.launch.instanceID, clean.launch.instanceID)
        let pending = sandbox.approveCopy(for: owner, sessionID: id, through: control)
        let fresh = try await sandbox.start(for: other, from: foreground, access: .readWrite)
        try await reject(.accessDenied) {
            try await sandbox.start(for: owner, from: foreground, access: .readWrite, copy: pending)
        }
        let sample = try await sandbox.perform(.observe, on: fresh)
        XCTAssertEqual(sample.readback.inputProgress?.presses, 0)
        XCTAssertEqual(try foreground.captureDocumentSnapshot(), original)
        control.stopInput(retiring: true)
        try await reject(.wrongSession) { try control.captureForSandbox(foreground, sessionID: id) }
    }

    func testCopyRefusesLockedQueuedAndHeldInputAndAnAttachedCardWithoutDisturbingThem() async throws {
        let foreground = try await idleForeground()
        defer { foreground.stop() }
        let id = try XCTUnwrap(foreground.copyCalculatorReadback().identity?.id)
        let control = CalculatorControlHandler(host: foreground, makeLockToken: { "test-lock" },
                                              userInputLockFeedback: { _ in })
        let lock = control.handle(.init(jsonrpc: "2.0", id: 1, method: "lock_input", params: nil))
        XCTAssertNil(lock.error)
        try await reject(.busy) { try control.captureForSandbox(foreground, sessionID: id) }
        let unlock = control.handle(.init(jsonrpc: "2.0", id: 2, method: "unlock_input",
                                          params: ["token": .string("test-lock")]))
        XCTAssertNil(unlock.error)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        XCTAssertEqual(hpemu48_legacy_sd_mount(directory.path), HPEmu48LegacyStatusOK)
        defer { _ = hpemu48_legacy_sd_unmount() }
        try await reject(.externalCard) { try control.captureForSandbox(foreground, sessionID: id) }
        XCTAssertNotEqual(hpemu48_legacy_sd_is_mounted(), 0)
        XCTAssertEqual(hpemu48_legacy_sd_unmount(), HPEmu48LegacyStatusOK)
        _ = try control.captureForSandbox(foreground, sessionID: id)

        // A queued native press has not yet reached the matrix. A rejected copy must leave it queued.
        foreground.setKey(.soft6, pressed: true)
        try await reject(.busy) { try control.captureForSandbox(foreground, sessionID: id) }
        XCTAssertTrue(foreground.copyControlState().keyboardPending)
        foreground.start { _ in }
        foreground.setKey(.soft6, pressed: true)
        let deadline = ContinuousClock.now + .seconds(5)
        while foreground.copyCalculatorReadback().inputProgress?.presses == 0 && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertEqual(foreground.copyCalculatorReadback().inputProgress?.presses, 1)
        try await reject(.busy) { try control.captureForSandbox(foreground, sessionID: id) }
        XCTAssertEqual(foreground.copyCalculatorReadback().status?.keyboardPending, true)
        foreground.setKey(.soft6, pressed: false)
        while ContinuousClock.now < deadline {
            if let pixels = foreground.copyLCDPixels(),
               HP50gLCDRecognition.recognize(pixels: pixels).text.contains("Memory Clear"),
               (try? control.captureForSandbox(foreground, sessionID: id)) != nil { return }
            try await Task.sleep(for: .milliseconds(80))
        }
        XCTFail("The foreground did not process the user's own key release.")
    }

    func testHelperRejectsWrongROMCorruptAndInvalidCoreSnapshotsOnTheWire() async throws {
        let foreground = try await idleForeground()
        defer { foreground.stop() }
        let rom = try XCTUnwrap(foreground.sandboxROM)
        let original = try foreground.captureDocumentSnapshot()
        var other = rom
        other[0] ^= 1
        let wrong = MachineStateStore.encodeEnvelope(rom: other, payload: original)
        var broken = MachineStateStore.encodeEnvelope(rom: rom, payload: original)
        broken[broken.count - 1] ^= 1
        // A valid outer digest cannot make an unsupported legacy format safe to activate.
        let invalid = MachineStateStore.encodeEnvelope(rom: rom, payload: original.dropLast())
        for image in [wrong, broken, invalid] {
            let (channel, task) = try helperPeer()
            defer { if task.isRunning { task.terminate() } }
            let launch = SandboxLaunch(owner: owner, access: .readWrite, instanceID: UUID())
            let boot = SandboxBoot(launch: launch, rom: rom, machine: image)
            do {
                let _: SandboxObservation = try await channel.exchange(boot)
                XCTFail("The helper activated an invalid snapshot or fell back to a clean boot.")
            } catch SandboxError.disconnected {}
            try await Self.expectExit(task, status: EXIT_FAILURE)
        }
        XCTAssertEqual(try foreground.captureDocumentSnapshot(), original)
    }

    func testContinuationChecksHistoryAndCannotRestoreAnAbandonedBranchOrRenewAccess() async throws {
        let foreground = try await idleForeground()
        defer { foreground.stop() }
        let sandbox = CalculatorSandbox(executableURL: executable)
        defer { sandbox.stop() }
        let before = foreground.copyCalculatorReadback()
        let approval = sandbox.approveCopy(for: owner, sessionID: try XCTUnwrap(before.identity?.id),
                                          through: CalculatorControlHandler(host: foreground))
        let start = try await sandbox.start(for: owner, from: foreground, access: .readWrite, copy: approval)
        let save = try await sandbox.perform(.saveCheckpoint, on: start)
        let root = try XCTUnwrap(save.checkpoint)
        let branch = try await sandbox.saveCheckpoint(on: start)
        let next = SandboxOwner(conversationID: owner.conversationID, taskRevision: 2)
        let other = SandboxOwner(conversationID: UUID(), taskRevision: 2)
        try await reject(.wrongSession) {
            try await sandbox.continueSession(on: start, for: other, access: .readWrite)
        }
        let continued = try await sandbox.continueSession(on: start, for: next, access: .readWrite, requiring: root)
        XCTAssertEqual(continued.route.launch.owner, next)
        XCTAssertEqual(continued.route.sessionID, start.sessionID)
        XCTAssertEqual(continued.readback.status, save.readback.status)
        XCTAssertEqual(continued.readback.paper, save.readback.paper)
        XCTAssertGreaterThan(continued.sequence, save.sequence)
        try await reject(.wrongSession) { try await sandbox.perform(.tap(.one), on: start) }
        try await reject(.wrongSession) { try await sandbox.start(for: owner, from: foreground, access: .disabled) }
        let first = try await sandbox.restore(root, on: continued.route)
        XCTAssertEqual(first.route.stateRevision, 1)
        XCTAssertEqual(first.readback.status, save.readback.status)
        XCTAssertEqual(first.readback.pixels, save.readback.pixels)
        XCTAssertEqual(first.route.launch, continued.route.launch)
        try await reject(.wrongSession) { try await sandbox.perform(.tap(.one), on: continued.route) }
        try await reject(.staleCheckpoint) { try await sandbox.restore(branch, on: first.route) }
        let third = SandboxOwner(conversationID: owner.conversationID, taskRevision: 3)
        try await reject(.staleCheckpoint) {
            try await sandbox.continueSession(on: first.route, for: third, access: .readOnly, requiring: branch)
        }
        let second = try await sandbox.restore(root, on: first.route)
        XCTAssertEqual(second.route.stateRevision, 2)
        XCTAssertNotEqual(second.route.sessionID, first.route.sessionID)
        XCTAssertEqual(second.readback.status, save.readback.status)
        XCTAssertEqual(sandbox.restorations.map(\.previous), [continued.route, first.route])
        XCTAssertEqual(sandbox.restorations.map(\.current), [first.route, second.route])
        XCTAssertEqual(sandbox.restorations.map(\.checkpoint), [root, root])
        let readOnly = try await sandbox.continueSession(on: second.route, for: third, access: .readOnly, requiring: root)
        try await reject(.accessDenied) { try await sandbox.restore(root, on: readOnly.route) }
        try await reject(.accessDenied) { try await sandbox.restart(on: readOnly.route, from: foreground) }
        let fourth = SandboxOwner(conversationID: owner.conversationID, taskRevision: 4)
        try await reject(.accessDenied) {
            try await sandbox.continueSession(on: readOnly.route, for: fourth, access: .readWrite)
        }
        try await reject(.accessDenied) {
            try await sandbox.continueSession(on: readOnly.route, for: fourth, access: .disabled)
        }
        XCTAssertNil(sandbox.processIdentifier)
        XCTAssertTrue(sandbox.restorations.isEmpty)
        XCTAssertEqual(foreground.copyCalculatorReadback().status, before.status)
    }

    func testNewTaskRenewsExhaustedBudgetButStillRequiresRecovery() async throws {
        let foreground = try await idleForeground()
        defer { foreground.stop() }
        let rom = try XCTUnwrap(foreground.sandboxROM)
        let image = MachineStateStore.encodeEnvelope(rom: rom, payload: try foreground.captureDocumentSnapshot())
        let (channel, task) = try helperPeer()
        defer { channel.disconnect() }
        let launch = SandboxLaunch(owner: owner, access: .readWrite, instanceID: UUID())
        // Seed a previously charged worker instead of sending 1,024 physical contacts.
        let cost = SandboxUsage(keys: SandboxUsage.maximum.keys, instructions: 42, paperBytes: 6)
        let boot = SandboxBoot(launch: launch, rom: rom, machine: image, usage: cost)
        let ready: SandboxObservation = try await channel.exchange(boot)
        func perform(_ action: SandboxAction, on route: SandboxRoute) async throws -> SandboxObservation {
            try await channel.exchange(SandboxRequest(route: route, action: action))
        }
        let saved = try await perform(.saveCheckpoint, on: ready.route)
        let handle = try XCTUnwrap(saved.checkpoint)
        let exhausted = try await perform(.tap(.soft6), on: ready.route)
        XCTAssertEqual(exhausted.stop, .input)
        XCTAssertEqual(exhausted.usage, cost)
        XCTAssertTrue(exhausted.edges.isEmpty)

        let next = SandboxOwner(conversationID: owner.conversationID, taskRevision: owner.taskRevision + 1)
        let stale = SandboxCheckpoint(id: UUID(), instanceID: launch.instanceID, conversationID: owner.conversationID)
        let denied = try await perform(.continueTask(next, .readWrite, requiring: stale), on: ready.route)
        XCTAssertEqual(denied.failure, .staleCheckpoint)
        XCTAssertEqual(denied.usage, cost)
        let continued = try await perform(.continueTask(next, .readWrite, requiring: handle), on: ready.route)
        XCTAssertEqual(continued.route.launch.owner, next)
        XCTAssertEqual(continued.usage, SandboxUsage())
        XCTAssertEqual(continued.stop, .interrupted)
        XCTAssertTrue(continued.paused)
        XCTAssertEqual(continued.readback.pixels, saved.readback.pixels)
        for action in [SandboxAction.tap(.soft6), .saveCheckpoint] {
            let blocked = try await perform(action, on: continued.route)
            XCTAssertEqual(blocked.failure, .requiresRestore)
            XCTAssertEqual(blocked.usage, SandboxUsage())
            XCTAssertTrue(blocked.edges.isEmpty)
        }
        let restored = try await perform(.restore(handle), on: continued.route)
        XCTAssertNil(restored.stop)
        XCTAssertEqual(restored.usage, SandboxUsage())
        let tap = try await perform(.tap(.soft6), on: restored.route)
        XCTAssertEqual(tap.edges, SandboxGesture.tap(.soft6).edges)
        XCTAssertEqual(tap.usage.keys, 1)
        let cancelled = try await perform(.interruptExecution, on: restored.route)
        XCTAssertEqual(cancelled.stop, .interrupted)
        let third = SandboxOwner(conversationID: owner.conversationID, taskRevision: next.taskRevision + 1)
        let paused = try await perform(.continueTask(third, .readWrite, requiring: handle), on: restored.route)
        XCTAssertEqual(paused.stop, .interrupted)
        XCTAssertEqual(paused.usage, SandboxUsage())
        let blocked = try await perform(.tap(.soft6), on: paused.route)
        XCTAssertEqual(blocked.failure, .requiresRestore)
        XCTAssertTrue(blocked.edges.isEmpty)
        channel.disconnect()
        try await Self.expectExit(task, status: EXIT_SUCCESS)
    }

    func testCheckpointEvictionAndCleanRestartInvalidateOldHandles() async throws {
        let foreground = try await idleForeground()
        defer { foreground.stop() }
        let sandbox = CalculatorSandbox(executableURL: executable)
        defer { sandbox.stop() }
        let id = try XCTUnwrap(foreground.copyCalculatorReadback().identity?.id)
        let approval = sandbox.approveCopy(for: owner, sessionID: id, through: CalculatorControlHandler(host: foreground))
        let route = try await sandbox.start(for: owner, from: foreground, access: .readWrite, copy: approval)
        var handles: [SandboxCheckpoint] = []
        for _ in 0..<9 { handles.append(try await sandbox.saveCheckpoint(on: route)) }
        try await reject(.staleCheckpoint) { try await sandbox.restore(handles[0], on: route) }
        let latest = try await sandbox.restore(handles[8], on: route)
        let clean = try await sandbox.restart(on: latest.route, from: foreground)
        XCTAssertNotEqual(clean.launch.instanceID, route.launch.instanceID)
        XCTAssertEqual(clean.stateRevision, 0)
        XCTAssertTrue(sandbox.restorations.isEmpty)
        try await reject(.staleCheckpoint) { try await sandbox.restore(handles[8], on: clean) }
        let after = try await sandbox.perform(.observe, on: clean)
        XCTAssertEqual(after.sequence, 2)
        XCTAssertEqual(after.readback.inputProgress?.presses, 0)
    }

    func testCancellingAnInFlightCopyReleasesTheForegroundAndRetiresTheChild() async throws {
        let foreground = try await idleForeground()
        defer { foreground.stop() }
        let sandbox = CalculatorSandbox(executableURL: executable)
        defer { sandbox.stop() }
        let control = CalculatorControlHandler(host: foreground)
        let id = try XCTUnwrap(foreground.copyCalculatorReadback().identity?.id)
        let original = try foreground.captureDocumentSnapshot()
        let approval = sandbox.approveCopy(for: owner, sessionID: id, through: control)
        let copy = Task { @MainActor in
            try await sandbox.start(for: owner, from: foreground, access: .readWrite, copy: approval)
        }
        let deadline = ContinuousClock.now + .seconds(3)
        while sandbox.processIdentifier == nil && ContinuousClock.now < deadline { await Task.yield() }
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        // The private channel exists, but the helper has not yet acknowledged the 6 MiB boot frame.
        copy.cancel()
        do {
            _ = try await copy.value
            XCTFail("A cancelled boot returned a usable route.")
        } catch is CancellationError {}
        XCTAssertNil(sandbox.processIdentifier)
        XCTAssertEqual(kill(pid, 0), -1)
        XCTAssertEqual(try foreground.captureDocumentSnapshot(), original)
        _ = try control.captureForSandbox(foreground, sessionID: id)
        try await reject(.accessDenied) {
            try await sandbox.start(for: owner, from: foreground, access: .readWrite, copy: approval)
        }
    }

    func testConversationSwitchRetiresAnOutstandingReplyWithoutClosingTheNewSession() async throws {
        let foreground = try foreground()
        defer { foreground.stop() }
        let sandbox = CalculatorSandbox(executableURL: executable)
        defer { sandbox.stop() }
        let first = try await sandbox.start(for: owner, from: foreground, access: .readWrite)
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        guard pid > 1, pid != getpid(), kill(pid, SIGSTOP) == 0 else { return XCTFail("No private helper.") }
        let late = Task { @MainActor in try await sandbox.perform(.observe, on: first) }
        try await Task.sleep(for: .milliseconds(60))
        try await reject(.busy) { try await sandbox.restart(on: first, from: foreground) }
        let other = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let fresh = try await sandbox.start(for: other, from: foreground, access: .readWrite)
        if case .success = await late.result { XCTFail("An old observation escaped into the next conversation.") }
        XCTAssertEqual(kill(pid, 0), -1)
        let stale = SandboxOwner(conversationID: owner.conversationID, taskRevision: 2)
        try await reject(.wrongSession) { try await sandbox.continueSession(on: first, for: stale, access: .disabled) }
        let sample = try await sandbox.perform(.observe, on: fresh)
        XCTAssertEqual(sample.route.launch.owner, other)
        XCTAssertEqual(sample.sequence, 2)
        XCTAssertEqual(sample.readback.inputProgress?.presses, 0)
        XCTAssertEqual(foreground.copyCalculatorReadback().inputProgress?.presses, 0)
    }
}
