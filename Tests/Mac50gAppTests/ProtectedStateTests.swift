#if DEBUG
import Emu48LegacyCore
import Foundation
import Mac50gHost
@testable import Mac50g
import XCTest

final class ProtectedStateTests: XCTestCase {
    func testProtectionRequiresAnIdleKnownMapAndAnExactDirectoryBoundary() {
        var probe = HPEmu48LegacyProbeState()
        XCTAssertNil(CalculatorProtection.capture(state: probe))
        probe.shutdown = 1
        probe.displayOn = 1
        XCTAssertNil(CalculatorProtection.capture(state: probe))
        // A detached empty DORRP has a five-nibble prolog, three attachment
        // nibbles and a zero first-entry offset.
        let empty: [UInt8] = [6, 9, 10, 2, 0] + Array(repeating: 0, count: 8)
        XCTAssertTrue(CalculatorProtection.validHome(empty, size: 13))
        XCTAssertFalse(CalculatorProtection.validHome(empty, size: 12))
        XCTAssertFalse(CalculatorProtection.validHome(empty, size: 14))
        XCTAssertFalse(CalculatorProtection.validHome(empty + [0], size: 14))
        var damaged = empty
        damaged[5] = 1
        XCTAssertFalse(CalculatorProtection.validHome(damaged, size: 13))
        damaged = empty
        damaged[8] = 7
        XCTAssertFalse(CalculatorProtection.validHome(damaged, size: 13))
    }

    @MainActor
    func testDraftsCursorAndMenuPreserveEvidenceWhileFlagsAndAngleChangesDoNot() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let session = pair.foreground
        _ = try await pair.screen(background: false, containing: ["{HOME}", "RAD"])
        let baseline = try XCTUnwrap(session.copyCalculatorReadback(includingProtection: true).protectedState)
        XCTAssertEqual(baseline.count, 64)
        XCTAssertNil(session.copyCalculatorReadback().protectedState)
        let original = pair.nativeTrace
        for _ in 0..<8 {
            XCTAssertEqual(session.copyCalculatorReadback(includingProtection: true).protectedState, baseline)
        }
        XCTAssertEqual(pair.nativeTrace, original)

        for keys: [HP50gKey] in [
            [.leftShift, .quote], [.one, .enter], [.two, .enter], [.left], [.enter],
            [.soft3], [.soft6], [.mode]
        ] {
            try await pair.press(keys, background: false)
            _ = try await pair.screen(background: false, containing: [])
            XCTAssertEqual(session.copyCalculatorReadback(includingProtection: true).protectedState, baseline)
        }
        try await pair.press([.down, .down, .negate, .negate, .soft6], background: false)
        _ = try await pair.screen(background: false, containing: ["DEG"])
        let degrees = try XCTUnwrap(session.copyCalculatorReadback(includingProtection: true).protectedState)
        XCTAssertNotEqual(baseline, degrees)

        // Set and clear user flag 1 while leaving the visible stack unchanged.
        try await pair.press([.one, .alpha, .sine, .alpha, .soft6, .enter], background: false)
        let flag = try XCTUnwrap(session.copyCalculatorReadback(includingProtection: true).protectedState)
        XCTAssertNotEqual(flag, degrees)
        try await pair.press([.one, .alpha, .soft3, .alpha, .soft6, .enter], background: false)
        XCTAssertEqual(session.copyCalculatorReadback(includingProtection: true).protectedState, degrees)
    }

    @MainActor
    func testCopiedProgramCannotHideAStoreBehindAnUnchangedStackAndPaper() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let session = pair.foreground
        try await pair.press([.seven, .enter, .quote, .alpha, .soft1, .enter, .store], background: false)
        _ = try await pair.screen(background: false, containing: ["{HOME}", "1:"])
        let source = session.copyCalculatorReadback(includingProtection: true)
        let initial = try XCTUnwrap(source.protectedState)
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let handler = CalculatorControlHandler(host: session)
        let approval = pair.sandbox.approveCopy(for: owner, sessionID: try XCTUnwrap(source.identity?.id),
                                                through: handler)
        pair.route = try await pair.sandbox.start(for: owner, from: session, access: .readWrite, copy: approval)
        let before = try await pair.observe().readback
        XCTAssertEqual(before.protectedState, initial)

        // Compile and evaluate « 9 'A' STO ». Execution replaces the existing
        // value without changing depth, object length or printer output.
        try await pair.press([.rightShift, .add, .nine, .space, .quote, .alpha, .soft1, .right, .space,
                              .alpha, .sine, .alpha, .cosine, .alpha, .quote, .enter], background: true)
        let compiled = try await pair.screen(background: true, containing: ["STO"])
        XCTAssertEqual(compiled.protectedState, initial)
        try await pair.press([.evaluate], background: true)
        let after = try await pair.screen(background: true, containing: ["{HOME}", "1:"])
        XCTAssertEqual(after.stack, before.stack)
        XCTAssertEqual(after.paper, before.paper)
        XCTAssertNotEqual(try XCTUnwrap(after.protectedState), initial)
        try await pair.press([.alpha, .soft1, .enter], background: true)
        _ = try await pair.screen(background: true, containing: ["1: 9"])
        XCTAssertEqual(session.copyCalculatorReadback(includingProtection: true).protectedState, initial)
        try await pair.press([.alpha, .soft1, .enter], background: false)
        _ = try await pair.screen(background: false, containing: ["1: 7"])
    }

    @MainActor
    func testDetectSameLengthOverwritePurgeAndNavigationInNestedHome() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let session = pair.foreground
        func state() throws -> String {
            try XCTUnwrap(session.copyCalculatorReadback(includingProtection: true).protectedState)
        }
        _ = try await pair.screen(background: false, containing: ["{HOME}"])
        let empty = try state()
        let name: [HP50gKey] = [.quote, .alpha, .soft1, .enter]
        let directory: [HP50gKey] = [.quote, .alpha, .soft2, .enter]
        // Create B, enter it and write two identically sized values to A.
        let create: [HP50gKey] = [.alpha, .soft3, .alpha, .squareRoot, .alpha, .soft4, .alpha, .toolbox,
                                  .alpha, .squareRoot, .enter]
        try await pair.press(directory + create, background: false)
        let created = try state()
        XCTAssertNotEqual(created, empty)
        try await pair.press([.alpha, .soft2, .enter], background: false)
        _ = try await pair.screen(background: false, containing: ["HOME B"])
        let entered = try state()
        XCTAssertNotEqual(entered, created)
        try await pair.press([.seven, .enter] + name + [.store], background: false)
        let first = try state()
        XCTAssertNotEqual(first, entered)
        try await pair.press([.nine, .enter] + name + [.store], background: false)
        let replaced = try state()
        XCTAssertNotEqual(replaced, first)

        try await pair.press([.alpha, .soft1, .enter], background: false)
        _ = try await pair.screen(background: false, containing: ["1: 9"])
        XCTAssertEqual(try state(), replaced)
        let purge: [HP50gKey] = [.alpha, .symbolic, .alpha, .tangent, .alpha, .squareRoot,
                                 .alpha, .apps, .alpha, .soft5, .enter]
        try await pair.press(name + purge, background: false)
        XCTAssertEqual(try state(), entered)
        try await pair.press([.leftShift, .variables], background: false)
        _ = try await pair.screen(background: false, containing: ["{HOME}", "1: 9"])
        XCTAssertEqual(try state(), created)
    }
}
#endif
