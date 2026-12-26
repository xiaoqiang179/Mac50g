import Darwin
import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

#if DEBUG
@MainActor
final class SandboxHandoffTests: XCTestCase {
    private func reject<T>(_ reason: SandboxError, file: StaticString = #filePath, line: UInt = #line,
                           _ operation: () async throws -> T) async throws {
        do {
            _ = try await operation()
            XCTFail("Expected \(reason).", file: file, line: line)
        } catch let error as SandboxError {
            XCTAssertEqual(error, reason, file: file, line: line)
        }
    }

    func testTransferReopensAnIndependentMachineWithoutItsPaperOrAnAgentRoute() async throws {
        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        let sandbox = pair.sandbox
        let (route, front) = try await pair.prepareExperiment()
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        _ = try await pair.runProgram(SandboxUserRPL.enter("2 3 + PR1"), "handoff-program")
        let result = try await pair.runProgram([SandboxUserRPL.evaluate], "handoff-result")
        XCTAssertEqual(result.display.kind, .mainStack)
        XCTAssertTrue(result.display.text.contains("1: 5"), result.display.text)
        XCTAssertEqual(result.capturedPaper?.data, Data("5\r\n".utf8))
        try await sandbox.verifySource(on: route, expectedSequence: result.sequence)
        try await sandbox.verifySource(on: route, expectedSequence: result.sequence)
        try sandbox.requireCurrent(result)
        let document = try await sandbox.takeDocument(on: route, expectedSequence: result.sequence)
        XCTAssertNil(sandbox.processIdentifier)
        XCTAssertEqual(kill(pid, 0), -1)
        XCTAssertNotEqual(document.id, route.sessionID)
        XCTAssertNotEqual(document.id, route.launch.instanceID)
        XCTAssertEqual(document.rom, pair.foreground.sandboxROM)
        try await reject(.disconnected) { try await sandbox.perform(.tap(.nine), on: route) }
        try await reject(.disconnected) {
            try await sandbox.takeDocument(on: route, expectedSequence: result.sequence)
        }

        // Emu48 owns one set of globals per process. Reopen in a separate, paused peer so the
        // foreground stays live for the entire check and cannot supply a result by accident.
        let file = try CalculatorDocument.decode(document.encode())
        let (channel, endpoint) = try SandboxChannel.pair()
        defer { channel.disconnect() }
        let task = Process()
        let products = Bundle(for: Self.self).bundleURL.deletingLastPathComponent()
        task.executableURL = products.appendingPathComponent("Mac50g")
        task.arguments = [SandboxHelper.argument]
        task.environment = [:]
        task.standardInput = endpoint
        try task.run()
        defer { if task.isRunning { task.terminate() } }
        try endpoint.close()
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let launch = SandboxLaunch(owner: owner, access: .readOnly, instanceID: UUID())
        let machine = MachineStateStore.encodeEnvelope(rom: file.rom, payload: file.snapshot)
        let boot = SandboxBoot(launch: launch, rom: file.rom, machine: machine)
        let reopened: SandboxObservation = try await channel.exchange(boot)
        try reopened.validate(for: launch)
        XCTAssertTrue(reopened.paused)
        XCTAssertNotEqual(reopened.route.sessionID, route.sessionID)
        XCTAssertEqual(reopened.readback.pixels, result.pixels)
        XCTAssertEqual(reopened.readback.stack, .captured(try XCTUnwrap(result.stack)))
        guard case let .captured(roll, paper) = reopened.readback.paper else { return XCTFail("Missing roll.") }
        XCTAssertNotEqual(roll, result.capturedPaper?.id)
        XCTAssertTrue(paper.isEmpty)
        channel.disconnect()
        try await pair.verifyForeground(front, label: "handoff")
    }

    func testOnlyTheLastStableWritableSourceCanBeTransferred() async throws {
        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        let sandbox = pair.sandbox
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let readOnly = try await sandbox.start(for: owner, from: pair.foreground, access: .readOnly)
        let first = try await sandbox.readScreen(on: readOnly, coldBoot: true)
        try await reject(.accessDenied) {
            try await sandbox.takeDocument(on: readOnly, expectedSequence: first.sequence)
        }
        let route = try await sandbox.start(for: owner, from: pair.foreground, access: .readWrite)
        let live = try await sandbox.readScreen(on: route, coldBoot: true)
        try await reject(.wrongSession) {
            try await sandbox.takeDocument(on: readOnly, expectedSequence: live.sequence)
        }
        try await reject(.accessDenied) {
            try await sandbox.perform(.handoff(.takeDocument, expectedSequence: live.sequence), on: route)
        }
        let saved = try await sandbox.saveCheckpoint(on: route)
        try await reject(.wrongSession) {
            try await sandbox.verifySource(on: route, expectedSequence: live.sequence)
        }
        let current = try await sandbox.readScreen(on: route)
        let input = Task { try await sandbox.run([.init(gestures: [.hold(.leftShift, milliseconds: 1_500)])], on: route) }
        try await Task.sleep(for: .milliseconds(650))
        try await reject(.busy) {
            try await sandbox.takeDocument(on: route, expectedSequence: current.sequence)
        }
        input.cancel()
        let halted = try await input.value
        XCTAssertEqual(halted.outcome, .stopped(.interrupted))
        let paused = try await sandbox.perform(.observe, on: route)
        XCTAssertEqual(paused.stop, .interrupted)
        try await reject(.requiresRestore) {
            try await sandbox.takeDocument(on: route, expectedSequence: paused.sequence)
        }
        let restored = try await sandbox.restore(saved, on: route)
        try await reject(.busy) {
            try await sandbox.takeDocument(on: restored.route, expectedSequence: restored.sequence)
        }
        let stable = try await sandbox.readScreen(on: restored.route)
        try await reject(.wrongSession) {
            try await sandbox.verifySource(on: route, expectedSequence: stable.sequence)
        }
        try await sandbox.verifySource(on: stable.route, expectedSequence: stable.sequence)
        XCTAssertTrue(pair.nativeTrace.isEmpty)
    }

    func testAnExecutingProgramCannotBeExportedEvenWhileWaiting() async throws {
        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        let sandbox = pair.sandbox
        let (route, front) = try await pair.prepareExperiment()
        let checkpoint = try await sandbox.saveCheckpoint(on: route)
        let ready = try await pair.runProgram(SandboxUserRPL.enter("30 WAIT 9"), "handoff-wait")
        XCTAssertTrue(ready.display.text.replacingOccurrences(of: "\n", with: " ").contains("30 WAIT 9"))
        _ = try await sandbox.perform(.gesture(.tap(.evaluate)), on: route)
        try await Task.sleep(for: .milliseconds(400))
        _ = try await pair.observe()
        try await Task.sleep(for: .milliseconds(120))
        let waiting = try await pair.observe()
        let status = try XCTUnwrap(waiting.readback.status)
        XCTAssertNil(waiting.stop)
        XCTAssertTrue(!status.cpuIdle || status.annunciators & 0x10 != 0, "\(status)")
        try await reject(.busy) {
            try await sandbox.verifySource(on: route, expectedSequence: waiting.sequence)
        }
        try await reject(.busy) {
            try await sandbox.takeDocument(on: route, expectedSequence: waiting.sequence)
        }
        let restored = try await sandbox.restore(checkpoint, on: route)
        let original = try await sandbox.readScreen(on: restored.route)
        XCTAssertEqual(original.stack, [])
        try await pair.verifyForeground(front, label: "handoff-wait")
    }

    func testCancellingAStalledTransferRetiresOnlyThatHelper() async throws {
        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        let sandbox = pair.sandbox
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let route = try await sandbox.start(for: owner, from: pair.foreground, access: .readWrite)
        let screen = try await sandbox.readScreen(on: route, coldBoot: true)
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        guard pid > 1, pid != getpid(), kill(pid, SIGSTOP) == 0 else { return XCTFail("Missing private helper.") }
        let pending = Task { try await sandbox.takeDocument(on: route, expectedSequence: screen.sequence) }
        try await Task.sleep(for: .milliseconds(100))
        try await reject(.busy) { try await sandbox.perform(.tap(.soft6), on: route) }
        pending.cancel()
        do {
            _ = try await pending.value
            XCTFail("A cancelled handoff returned a document.")
        } catch is CancellationError {}
        XCTAssertNil(sandbox.processIdentifier)
        XCTAssertEqual(kill(pid, 0), -1)
        XCTAssertTrue(pair.nativeTrace.isEmpty)
    }
}
#endif
