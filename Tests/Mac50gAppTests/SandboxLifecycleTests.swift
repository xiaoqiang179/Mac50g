import Darwin
import Emu48LegacyCore
import Foundation
@testable import Mac50g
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
            // Bypass the parent validator to check the helper's own trust boundary.
            let (channel, endpoint) = try SandboxChannel.pair()
            let task = Process()
            task.executableURL = executable
            task.arguments = [SandboxHelper.argument]
            task.environment = [:]
            task.standardInput = endpoint
            try task.run()
            defer { if task.isRunning { task.terminate() } }
            try endpoint.close()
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
