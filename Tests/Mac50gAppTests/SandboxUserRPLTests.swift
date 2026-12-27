import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

final class SandboxUserRPLTests: XCTestCase {
    func testSpellArbitraryNamesFromLegendsAndReleaseAlphaBeforeAnOperator() throws {
        let text = try SandboxUserRPL.insert("QZ91 2/")
        XCTAssertEqual(text.gestures, [.alpha, .alpha, .power, .divide, .nine, .one, .space, .two, .alpha, .divide]
            .map(SandboxGesture.tap))
        XCTAssertThrowsError(try SandboxUserRPL.enter("A☃")) {
            XCTAssertEqual($0 as? SandboxError, .unsupportedCharacter)
        }
        XCTAssertThrowsError(try SandboxUserRPL.enter(String(repeating: "A", count: 60)))
        XCTAssertThrowsError(try SandboxUserRPL.insert(""))
    }

    #if DEBUG
    @MainActor
    func testRecordOnlyCompiledOperandsImmediatelyBeforePhysicalEvaluation() async throws {
        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        let (route, _) = try await pair.prepareExperiment()
        let sandbox = pair.sandbox
        let checkpoint = try await sandbox.saveCheckpoint(on: route)
        let empty = try await sandbox.run([.keys([.evaluate])], on: route)
        XCTAssertEqual(empty.outcome, .romError)
        XCTAssertNil(empty.evaluation)
        let restored = try await sandbox.restore(checkpoint, on: route)
        let original = try SandboxUserRPL.enter("12 3 + *")
        let failed = try await sandbox.run(original + [.keys([.evaluate])], on: restored.route)
        XCTAssertEqual(failed.outcome, .romError)
        XCTAssertEqual(failed.evaluation?.body, "12 3 + *")
        XCTAssertEqual(failed.evaluation?.depth, 0)
        XCTAssertEqual(failed.evaluation?.position, failed.confirmed.count)
        let reset = try await sandbox.restore(checkpoint, on: restored.route)
        let retained = try await sandbox.run(SandboxUserRPL.enter("8 +"), on: reset.route)
        XCTAssertNil(retained.evaluation)
        let fixed = try SandboxUserRPL.enter("8 13 +")
        let completed = try await sandbox.run(fixed + [SandboxUserRPL.evaluate], on: reset.route)
        XCTAssertEqual(completed.evaluation?.body, "8 13 +")
        XCTAssertEqual(completed.evaluation?.depth, 1)
        XCTAssertEqual(completed.screen?.stack?.count, 2)
        XCTAssertTrue(completed.screen?.display.text.contains("1: 21") == true)
    }

    @MainActor
    func testRecoverFailedProgramEditTheOriginalAndRunAnUnlistedCommand() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let (route, front) = try await pair.prepareExperiment()
        let sandbox = pair.sandbox

        let program = try await pair.runProgram(SandboxUserRPL.enter("2 +"), "original")
        let original = try XCTUnwrap(program.stack?.first)
        // Emu48 RPL.C defines DOCOL (02D9D) and SEMI (0312B). Check the object as well as the LCD.
        XCTAssertTrue(original.starts(with: [13, 9, 13, 2, 0]))
        XCTAssertEqual(Array(original.suffix(5)), [11, 2, 1, 3, 0])
        XCTAssertTrue(program.display.text.contains("1: « 2 + »"))
        let checkpoint = try await sandbox.saveCheckpoint(on: route)
        let failure = try await pair.runProgram([SandboxUserRPL.evaluate], "underflow", outcome: .romError)
        XCTAssertEqual(failure.display.kind, .error)
        XCTAssertTrue(failure.display.text.contains("+ Error:\nToo Few\nArguments"), failure.display.text)
        XCTAssertNil(failure.stack)
        let failed = try await pair.observe()
        XCTAssertEqual(failed.readback.stack, .captured([Self.integer(2)]))

        let rollback = try await sandbox.restore(checkpoint, on: route)
        pair.route = rollback.route
        let restored = try await sandbox.readScreen(on: rollback.route)
        try restored.dumpExperiment("original-restored")
        XCTAssertEqual(restored.stack, [original])
        XCTAssertEqual(restored.pixels, program.pixels)
        let editor = try await pair.runProgram([SandboxUserRPL.edit], "program-editor")
        XCTAssertEqual(editor.display.kind, .editor)
        XCTAssertTrue(editor.display.text.contains("PRG"))
        XCTAssertEqual(editor.display.softKeys.map(\.label), ["←SKIP", "SKIP→", "←DEL", "DEL→", "DEL L", "INS ■"])
        let draft = try await pair.runProgram([
            .keys([.right], expecting: .init(kind: .editor)), try SandboxUserRPL.insert("3 ")
        ], "edited")
        XCTAssertTrue(draft.display.text.contains("PRG"))
        XCTAssertNil(draft.stack)
        let corrected = try await pair.runProgram([SandboxUserRPL.finish], "corrected")
        XCTAssertTrue(corrected.display.text.contains("1: « 3 2 + »"), corrected.display.text)
        XCTAssertNotEqual(corrected.stack, restored.stack)
        let answer = try await pair.runProgram([SandboxUserRPL.evaluate], "five")
        XCTAssertTrue(answer.display.text.contains("1: 5"))
        XCTAssertEqual(answer.stack, [Self.integer(5)])
        let refused = try await sandbox.run([SandboxUserRPL.evaluate], on: rollback.route)
        XCTAssertEqual(refused.outcome, .screenChanged)
        XCTAssertEqual(refused.submitted, 0, "A numeric result is not a compiled program.")
        XCTAssertEqual(refused.screen?.presses, answer.presses)

        // DEPTH is deliberately missing from the foreground command table. The ROM resolves it by name.
        let depth = try await pair.runProgram(SandboxUserRPL.enter("DEPTH PR1"), "depth-program")
        XCTAssertTrue(depth.display.text.contains("« DEPTH PR1 »"))
        let printed = try await pair.runProgram([SandboxUserRPL.evaluate], "depth")
        XCTAssertTrue(printed.display.text.contains("2: 5\n1: 1."), printed.display.text)
        XCTAssertEqual(printed.stack, [Data([3,3,9,2,0] + [UInt8](repeating: 0, count: 14) + [1,0]), Self.integer(5)])
        XCTAssertEqual(try printed.changes(since: depth).appendedPaper, Data("1.\r\n".utf8))
        let again = try await sandbox.readScreen(on: rollback.route)
        XCTAssertEqual(try again.changes(since: printed).appendedPaper, Data())
        try await pair.verifyForeground(front, label: "user-rpl")
    }

    @MainActor
    func testCorrectSyntaxInPlaceWithoutReplacingTheProgramOrRestoring() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let (route, front) = try await pair.prepareExperiment()
        let syntax = try await pair.runProgram(SandboxUserRPL.enter("IF 1"), "syntax", outcome: .prompt)
        XCTAssertEqual(syntax.display.kind, .prompt)
        XCTAssertTrue(syntax.display.text.contains("Invalid\nSyntax"), syntax.display.text)
        XCTAssertNil(syntax.stack)
        XCTAssertEqual(syntax.display.softKeys.map(\.label), ["", "", "", "", "", "OK"])
        let draft = try await pair.runProgram([
            .keys([.soft6], expecting: .init(kind: .prompt, label: "OK"))
        ], "syntax-original")
        XCTAssertEqual(draft.display.kind, .editor)
        XCTAssertTrue(draft.display.text.contains("IF 1"))
        let fixed = try await pair.runProgram([
            .keys([.left], expecting: .init(kind: .editor)),
            try SandboxUserRPL.insert("THEN 7 END"), SandboxUserRPL.finish
        ], "syntax-corrected")
        XCTAssertTrue(fixed.display.text.contains("« IF 1 THEN 7 END »"), fixed.display.text)
        let answer = try await pair.runProgram([SandboxUserRPL.evaluate], "seven")
        XCTAssertEqual(answer.route, route)
        XCTAssertEqual(answer.stack, [Self.integer(7)])
        XCTAssertTrue(answer.display.text.contains("1: 7"))
        XCTAssertTrue(pair.sandbox.restorations.isEmpty)
        try await pair.verifyForeground(front, label: "syntax")
    }

    @MainActor
    func testProgramChangesOnlyCopiedHomeAndPaperWhileTheUserKeepsCalculating() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let recall: [HP50gKey] = [.alpha, .soft1, .enter]
        let printTop: [HP50gKey] = [.alpha, .symbolic, .alpha, .squareRoot, .one, .enter]
        try await pair.press([.seven, .three, .enter, .quote, .alpha, .soft1, .enter, .store] +
                             recall + printTop, background: false)
        let before = try await pair.screen(background: false, containing: ["1: 73"])
        let id = try XCTUnwrap(before.identity?.id)
        guard case let .captured(roll, data) = before.paper else { return XCTFail("Missing user roll.") }
        XCTAssertEqual(data, Data("73\r\n".utf8))
        try SandboxScreen.dumpExperiment("copy-front", pixels: XCTUnwrap(before.pixels))

        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let approval = pair.sandbox.approveCopy(for: owner, sessionID: id,
                                               through: CalculatorControlHandler(host: pair.foreground))
        let route = try await pair.sandbox.start(for: owner, from: pair.foreground, access: .readWrite, copy: approval)
        pair.route = route
        let copy = try await pair.sandbox.readScreen(on: route)
        XCTAssertEqual(copy.pixels, before.pixels)
        try copy.dumpExperiment("copy-sandbox")
        let n73 = Data([4,1,6,2,0, 8,0,0,0,0, 3,7,0])
        let n74 = Data([4,1,6,2,0, 8,0,0,0,0, 4,7,0])
        let n19 = Data([4,1,6,2,0, 8,0,0,0,0, 9,1,0])
        XCTAssertEqual(copy.stack, [n73])

        // Mix manual paired quotes with keyboard text. Right moves past the ROM's closing quote.
        let program = Task {
            try await pair.runProgram([
                .keys([.rightShift, .add], expecting: .init(kind: .mainStack, modifiers: 0)),
                try SandboxUserRPL.insert("19 "),
                .keys([.quote, .alpha, .soft1, .right], expecting: .init(modifiers: 0, program: .editor)),
                try SandboxUserRPL.insert(" STO\nA PR1"), SandboxUserRPL.finish
            ], "copy-program")
        }
        try await pair.press([.one, .add], background: false)
        let live = try await pair.screen(background: false, containing: ["1: 74"])
        XCTAssertEqual(live.stack, .captured([n74]))
        try SandboxScreen.dumpExperiment("copy-live", pixels: XCTUnwrap(live.pixels))
        let compiled = try await program.value
        XCTAssertTrue(compiled.display.text.contains("19 'A' STO A PR1"), compiled.display.text)
        let executed = try await pair.runProgram([SandboxUserRPL.evaluate], "copy-result")
        XCTAssertEqual(executed.stack, [n19, n73])
        XCTAssertEqual(try executed.changes(since: copy).appendedPaper, Data("19\r\n".utf8))
        let local = try await pair.runProgram([.keys(recall)], "copy-recalled")
        XCTAssertEqual(local.stack, [n19, n19, n73])
        let privateState = try await pair.observe()
        guard case let .captured(other, tape) = privateState.readback.paper else { return XCTFail("No copy roll.") }
        XCTAssertNotEqual(other, roll)
        XCTAssertEqual(tape, Data("19\r\n".utf8))

        try await pair.press(recall, background: false)
        let after = try await pair.screen(background: false, containing: ["2: 74", "1: 73"])
        XCTAssertEqual(after.identity?.id, id)
        XCTAssertEqual(after.stack, .captured([n73, n74]))
        XCTAssertEqual(after.paper, before.paper)
        XCTAssertEqual(after.status?.keyboardPending, false)
        XCTAssertEqual(pair.nativeTrace, pair.expectedNative)
        try SandboxScreen.dumpExperiment("copy-recalled-front", pixels: XCTUnwrap(after.pixels))
    }

    private static func integer(_ digit: UInt8) -> Data {
        Data([4, 1, 6, 2, 0, 7, 0, 0, 0, 0, digit, 0])
    }
    #endif
}

#if DEBUG
extension SandboxROMPair {
    func runProgram(_ segments: [SandboxSegment], _ name: String,
                    outcome: SandboxBatchResult.Outcome = .completed) async throws -> SandboxScreen {
        let reply = try await sandbox.run(segments, on: XCTUnwrap(route))
        let screen = try XCTUnwrap(reply.screen, "\(name) \(reply.outcome)")
        try screen.dumpExperiment(name)
        XCTAssertEqual(reply.outcome, outcome, name + " " + screen.display.text)
        XCTAssertEqual(reply.confirmed, segments.flatMap(\.gestures), name)
        XCTAssertEqual(reply.edges, reply.confirmed.flatMap(\.edges), name)
        return screen
    }
}
#endif
