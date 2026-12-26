import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

final class SandboxBudgetTests: XCTestCase {
    func testBoundsCannotBeRaisedAndTheTaskCostSurvivesAReplacementWorker() throws {
        XCTAssertThrowsError(try SandboxLimits(instructions: Int.max).validate())
        XCTAssertThrowsError(try SandboxLimits(paperBytes: -1).validate())
        XCTAssertThrowsError(try SandboxLimits(seconds: 9).validate())
        XCTAssertThrowsError(try SandboxBudget(limits: .init(), usage: .init(keys: -1)))
        let start = ContinuousClock.now
        let cost = SandboxUsage(keys: 1_021, instructions: 63_999_990, paperBytes: 65_533)
        var first = try SandboxBudget(limits: .init(), usage: cost)
        first.begin(keys: 2, now: start)
        XCTAssertEqual(first.instructionsRemaining, 10)
        XCTAssertEqual(first.paperRemaining, 3)
        first.record(instructions: 9)
        first.record(paperRemaining: 1)
        first.checkTime(start + .seconds(8))
        XCTAssertEqual(first.stop, .elapsed)
        first.begin(keys: 1)
        XCTAssertEqual(first.usage.keys, 1_023)
        var next = try SandboxBudget(limits: .init(), usage: first.usage)
        XCTAssertEqual(next.paperRemaining, 1)
        XCTAssertEqual(next.instructionsRemaining, 1)
        next.begin(keys: 2)
        XCTAssertEqual(next.stop, .input)
        XCTAssertEqual(next.usage, first.usage)
        var last = try SandboxBudget(limits: .init(), usage: next.usage)
        last.record(instructions: 1)
        XCTAssertEqual(last.stop, .instructions)
        last = try SandboxBudget(limits: .init(), usage: next.usage)
        last.record(paperRemaining: 0)
        XCTAssertEqual(last.stop, .paper)
    }

    #if DEBUG
    @MainActor
    func testBusyProgramsStopWithoutScreenPollingAndRestoreWithoutRefundingWork() async throws {
        let limits = SandboxLimits(instructions: 3_000_000, paperBytes: 9)
        let pair = try SandboxROMPair(limits: limits)
        defer { pair.stop() }
        let (route, front) = try await pair.prepareExperiment()
        let sandbox = pair.sandbox
        let checkpoint = try await sandbox.saveCheckpoint(on: route)
        let pid = sandbox.processIdentifier

        func run(_ body: String, expected: SandboxStop, tape: Data) async throws {
            var current = try XCTUnwrap(pair.route)
            let ready = try await pair.runProgram(SandboxUserRPL.enter(body), expected.rawValue + "-program")
            XCTAssertEqual(ready.display.kind, .mainStack)
            XCTAssertEqual(ready.stack?.count, 1)
            XCTAssertTrue(ready.display.text.replacingOccurrences(of: "\n", with: " ").contains("« \(body) »"),
                          ready.display.text)
            if expected == .instructions {
                let saved = try await sandbox.saveCheckpoint(on: current)
                let running = Task { [current] in
                    try await sandbox.run([SandboxUserRPL.evaluate, .keys([.nine])], on: current)
                }
                try await Task.sleep(for: .seconds(1))
                running.cancel()
                let interrupted = try await running.value
                XCTAssertEqual(interrupted.outcome, .stopped(.interrupted))
                XCTAssertEqual(interrupted.confirmed, [.tap(.evaluate)])
                XCTAssertNil(interrupted.screen)
                let idle = try await pair.observe()
                XCTAssertTrue(idle.paused)
                XCTAssertFalse(idle.cpuIdle || idle.keyboardPending)
                let recovered = try await sandbox.restore(saved, on: current)
                current = recovered.route
                pair.route = current
                XCTAssertEqual(recovered.readback.pixels, ready.pixels)
            }
            let base = try await pair.observe()
            let eval = try await sandbox.perform(.gesture(.tap(.evaluate)), on: current)
            XCTAssertEqual(eval.edges, SandboxGesture.tap(.evaluate).edges)
            // No observation or pending request can be required to stop a runaway program.
            try await Task.sleep(for: expected == .paper ? .seconds(1) : .seconds(6))
            let deadline = ContinuousClock.now + .seconds(4)
            var halt = try await pair.observe()
            while halt.stop == nil && ContinuousClock.now < deadline {
                try await Task.sleep(for: .milliseconds(100))
                halt = try await pair.observe()
            }
            XCTAssertEqual(halt.stop, expected)
            XCTAssertTrue(halt.paused)
            XCTAssertFalse(halt.cpuIdle || halt.keyboardPending)
            if expected == .instructions {
                XCTAssertGreaterThanOrEqual(halt.usage.instructions - base.usage.instructions, limits.instructions)
            }
            guard case let .captured(_, bytes) = halt.readback.paper else { return XCTFail("No private roll.") }
            XCTAssertEqual(bytes, tape)
            XCTAssertEqual(halt.usage.paperBytes - base.usage.paperBytes, tape.count)
            try SandboxScreen.dumpExperiment(expected.rawValue + "-stop", pixels: XCTUnwrap(halt.readback.pixels))
            for action: SandboxAction in [.tap(.nine), .gesture(.tap(.one)), .saveCheckpoint] {
                do {
                    _ = try await sandbox.perform(action, on: current)
                    XCTFail("A stopped machine accepted new work.")
                } catch SandboxError.requiresRestore {}
            }
            let parked = try await pair.observe()
            XCTAssertEqual(parked.cycles, halt.cycles)
            XCTAssertEqual(parked.usage, halt.usage)
            XCTAssertEqual(parked.readback.paper, halt.readback.paper)
            let restored = try await sandbox.restore(checkpoint, on: current)
            pair.route = restored.route
            XCTAssertNil(restored.stop)
            XCTAssertEqual(sandbox.processIdentifier, pid)
            XCTAssertEqual(restored.usage, halt.usage)
            XCTAssertEqual(restored.readback.stack, .captured([]))
            XCTAssertFalse(restored.keyboardPending)
            guard case let .captured(_, fresh) = restored.readback.paper else { return XCTFail("No restored roll.") }
            XCTAssertTrue(fresh.isEmpty)
        }

        try await run("WHILE 1 REPEAT END", expected: .instructions, tape: Data())
        try await run("DO 7 PR1 DROP UNTIL 0 END", expected: .paper, tape: Data("7\r\n7\r\n7\r\n".utf8))
        try await pair.press([.seven, .enter], background: true)
        let active = try XCTUnwrap(pair.route)
        let fresh = try await sandbox.readScreen(on: active)
        XCTAssertTrue(fresh.display.text.contains("1: 7"))
        try fresh.dumpExperiment("recovered")
        let usage = try await pair.observe().usage
        pair.route = try await sandbox.restart(on: active, from: pair.foreground)
        let restarted = try await pair.observe()
        XCTAssertEqual(restarted.usage.keys, usage.keys)
        XCTAssertEqual(restarted.usage.paperBytes, 9)
        XCTAssertGreaterThanOrEqual(restarted.usage.instructions, usage.instructions)
        try await pair.verifyForeground(front, label: "limits")
    }
    #endif
}
