#if DEBUG
import Darwin
import Emu48LegacyCore
import Foundation
@testable import Mac50g
@testable import Mac50gHost
import os
import XCTest

final class SandboxConcurrencyTests: XCTestCase {
    private static let pr1: [HP50gKey] = [.alpha, .symbolic, .alpha, .squareRoot, .one, .enter]

    @MainActor
    func testTwoROMsKeepKeysStacksDisplaysAndPaperSeparateThroughPauseAndCrash() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let foreground = pair.foreground
        let sandbox = pair.sandbox
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let route = try await sandbox.start(for: owner, from: foreground, access: .readWrite)
        pair.route = route
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        guard pid > 1, pid != getpid() else { return XCTFail("Expected a separate helper process.") }

        try await pair.boot(mirrored: true)
        let home = ["RAD XYZ DEC R=", "{HOME}", "1:"]
        let front = try await pair.screen(background: false, containing: home)
        let back = try await pair.screen(background: true, containing: home)
        let foregroundSession = try XCTUnwrap(front.identity?.id)
        XCTAssertNotEqual(foregroundSession, route.sessionID)
        XCTAssertEqual(back.identity?.id, route.sessionID)
        XCTAssertEqual(front.stack, .captured([]))
        XCTAssertEqual(back.stack, .captured([]))
        guard case .captured(let frontID, let frontData) = front.paper,
              case .captured(let backID, let backData) = back.paper else { return XCTFail("Missing initial paper") }
        XCTAssertNotEqual(frontID, backID)
        XCTAssertTrue(frontData.isEmpty && backData.isEmpty)

        try await pair.tap(.seven, .one)
        try await pair.tap(.three, .seven)
        try await pair.tap(.enter, .enter)
        let frontNumber = try await pair.screen(background: false, containing: ["1: 73"])
        let backNumber = try await pair.screen(background: true, containing: ["1: 17"])
        XCTAssertNotEqual(frontNumber.stack, backNumber.stack)
        XCTAssertEqual(frontNumber.paper, front.paper)
        XCTAssertEqual(backNumber.paper, back.paper)
        for key in Self.pr1 { try await pair.tap(key, key) }
        let printedFront = try await pair.screen(background: false, containing: ["1: 73"])
        let printedBack = try await pair.screen(background: true, containing: ["1: 17"])
        XCTAssertEqual(printedFront.stack, frontNumber.stack)
        XCTAssertEqual(printedBack.stack, backNumber.stack)
        let frontTape = HP82240PaperReadback.captured(paperID: frontID, rawData: Data("73\r\n".utf8))
        let backTape = HP82240PaperReadback.captured(paperID: backID, rawData: Data("17\r\n".utf8))
        try Self.verify(printedFront, ["73"], frontTape, "foreground")
        try Self.verify(printedBack, ["17"], backTape, "sandbox")

        let deadline = ContinuousClock.now + .seconds(10)
        var idle = try await pair.observe()
        while !idle.paused && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(150))
            idle = try await pair.observe()
        }
        XCTAssertTrue(idle.paused, "Passive reads should not prevent idle pause.")
        try await pair.tap(.two, nil)
        try await pair.tap(.add, nil)
        let live = try await pair.screen(background: false, containing: ["1: 75"])
        try Self.verify(live, ["75"], frontTape, "foreground-while-paused")
        let paused = try await pair.observe()
        XCTAssertTrue(paused.paused)
        XCTAssertEqual(paused.cycles, idle.cycles)
        XCTAssertEqual(paused.readback.stack, printedBack.stack)
        XCTAssertEqual(paused.readback.paper, backTape)

        try await pair.tap(nil, .three)
        try await pair.tap(nil, .add)
        let resumed = try await pair.screen(background: true, containing: ["1: 20"])
        try Self.verify(resumed, ["20"], backTape, "sandbox-resumed")
        XCTAssertGreaterThan(try XCTUnwrap(resumed.status?.cycles), paused.cycles)
        XCTAssertEqual(foreground.copyCalculatorReadback().stack, live.stack)
        XCTAssertEqual(pair.nativeTrace, pair.expectedNative)

        // Only terminate this test's own helper, with the original route still alive.
        guard sandbox.processIdentifier == pid else { return XCTFail("Helper changed before crash test.") }
        XCTAssertEqual(kill(pid, SIGKILL), 0)
        let limit = ContinuousClock.now + .seconds(5)
        while kill(pid, 0) == 0 && ContinuousClock.now < limit {
            try await Task.sleep(for: .milliseconds(50))
        }
        let exited = kill(pid, 0) == -1 && errno == ESRCH
        XCTAssertTrue(exited, "The helper was not reaped after SIGKILL.")
        do {
            _ = try await sandbox.perform(.tap(.nine), on: route)
            XCTFail("A failed sandbox accepted a key.")
        } catch {
            XCTAssertNil(sandbox.processIdentifier)
        }
        try await pair.tap(.one, nil)
        try await pair.tap(.add, nil)
        let afterCrash = try await pair.screen(background: false, containing: ["1: 76"])
        XCTAssertEqual(afterCrash.identity?.id, foregroundSession)
        try Self.verify(afterCrash, ["76"], frontTape, "foreground-after-crash")
        XCTAssertEqual(pair.nativeTrace, pair.expectedNative)
    }

    @MainActor
    func testAuthorizedCopyRestoresPrivateStateAndCleanStartDoesNotWakeForeground() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let foreground = pair.foreground
        let sandbox = pair.sandbox
        try await pair.boot(mirrored: false)
        _ = try await pair.screen(background: false, containing: ["RAD XYZ DEC R=", "{HOME}", "1:"])
        let name: [HP50gKey] = [.quote, .alpha, .soft1, .enter]
        let recall = name + [.leftShift, .store]
        let store = name + [.store]
        let numbers: [HP50gKey] = [.seven, .three, .enter, .one, .nine, .enter]
        try await pair.press(numbers + store + Self.pr1, background: false)
        let source = try await pair.screen(background: false, containing: ["RAD", "1: 73"])
        let sourceID = try XCTUnwrap(source.identity?.id)
        let sourceEdges = pair.nativeTrace
        XCTAssertEqual(sourceEdges, pair.expectedNative)
        guard case .captured(let sourceRoll, _) = source.paper else { return XCTFail("Missing foreground roll.") }
        try Self.verify(source, ["73"], .captured(paperID: sourceRoll, rawData: Data("73\r\n".utf8)), "copy-source")

        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let control = CalculatorControlHandler(host: foreground)
        let approval = sandbox.approveCopy(for: owner, sessionID: sourceID, through: control)
        let route = try await sandbox.start(for: owner, from: foreground, access: .readWrite, copy: approval)
        pair.route = route
        let copied = try await pair.observe()
        XCTAssertTrue(copied.paused)
        XCTAssertNotEqual(route.sessionID, sourceID)
        XCTAssertEqual(copied.readback.stack, source.stack)
        XCTAssertEqual(copied.readback.pixels, source.pixels)
        XCTAssertEqual(copied.readback.modifiers, 0)
        XCTAssertEqual(copied.readback.inputProgress?.presses, 0)
        guard case .captured(let roll, let tape) = copied.readback.paper else { return XCTFail("Missing private roll.") }
        XCTAssertNotEqual(roll, sourceRoll)
        XCTAssertTrue(tape.isEmpty)
        try Self.verify(copied.readback, ["73"], copied.readback.paper, "copy-private")

        // Verify hidden HOME data through the ROM, then remove only the recalled copy.
        try await pair.press(recall, background: true)
        let initial = try await pair.screen(background: true, containing: ["1: 19", "2: 73"])
        try Self.verify(initial, ["19", "73"], copied.readback.paper, "copy-recalled")
        try await pair.press([.backspace] + Self.pr1, background: true)
        let saved = try await pair.screen(background: true, containing: ["RAD", "1: 73"])
        XCTAssertEqual(saved.stack, source.stack)
        XCTAssertEqual(saved.paper, .captured(paperID: roll, rawData: Data("73\r\n".utf8)))
        let receipt = try await sandbox.perform(.saveCheckpoint, on: route)
        let checkpoint = try XCTUnwrap(receipt.checkpoint)
        try Self.verify(receipt.readback, ["73"], saved.paper, "checkpoint-saved")

        try await pair.press([.four, .two, .enter] + store, background: true)
        try await pair.press([.mode, .down, .down, .negate, .negate, .soft6], background: true)
        _ = try await pair.screen(background: true, containing: ["DEG", "1: 73"])
        try await pair.press(recall + Self.pr1, background: true)
        let changed = try await pair.screen(background: true, containing: ["DEG", "1: 42", "2: 73"])
        try Self.verify(changed, ["42", "73"], .captured(paperID: roll, rawData: Data("73\r\n42\r\n".utf8)),
                        "checkpoint-changed")

        let restored = try await sandbox.restore(checkpoint, on: route)
        pair.route = restored.route
        XCTAssertTrue(restored.paused)
        XCTAssertEqual(restored.route.launch, route.launch)
        XCTAssertNotEqual(restored.route.sessionID, route.sessionID)
        XCTAssertEqual(restored.route.stateRevision, route.stateRevision + 1)
        XCTAssertEqual(restored.readback.inputProgress?.presses, 0)
        XCTAssertEqual(restored.readback.identity?.id, restored.route.sessionID)
        XCTAssertTrue(restored.edges.isEmpty)
        XCTAssertFalse(restored.keyboardPending)
        XCTAssertEqual(restored.readback.modifiers, 0)
        XCTAssertEqual(restored.readback.status, receipt.readback.status)
        XCTAssertEqual(restored.readback.stack, saved.stack)
        XCTAssertEqual(restored.readback.pixels, saved.pixels)
        guard case .captured(let restoredRoll, _) = restored.readback.paper else { return XCTFail("Missing restored roll.") }
        XCTAssertNotEqual(restoredRoll, roll)
        let originalTape = HP82240PaperReadback.captured(paperID: restoredRoll, rawData: Data("73\r\n".utf8))
        try Self.verify(restored.readback, ["73"], originalTape, "checkpoint-restored")
        try await pair.press(recall, background: true)
        let recovered = try await pair.screen(background: true, containing: ["RAD", "1: 19", "2: 73"])
        XCTAssertEqual(recovered.stack, initial.stack)
        try Self.verify(recovered, ["19", "73"], originalTape, "checkpoint-recalled")

        let untouched = try await pair.screen(background: false, containing: ["RAD", "1: 73"])
        XCTAssertEqual(pair.nativeTrace, sourceEdges)
        XCTAssertEqual(untouched.identity?.id, sourceID)
        XCTAssertEqual(untouched.stack, source.stack)
        XCTAssertEqual(untouched.pixels, source.pixels)
        XCTAssertEqual(untouched.paper, source.paper)
        try Self.verify(untouched, ["73"], source.paper, "foreground-untouched")
        try await pair.press(recall, background: false)
        let local = try await pair.screen(background: false, containing: ["1: 19", "2: 73"])
        XCTAssertEqual(local.stack, initial.stack)
        try Self.verify(local, ["19", "73"], source.paper, "copy-foreground-after-restore")

        // Roll back the same checkpoint after the user has moved on. Neither calculator should follow the other.
        try await pair.tap(.add, nil)
        let advanced = try await pair.screen(background: false, containing: ["1: 92"])
        let advancedEdges = pair.nativeTrace
        let again = try await sandbox.restore(checkpoint, on: restored.route)
        pair.route = again.route
        XCTAssertEqual(again.route.stateRevision, 2)
        XCTAssertEqual(again.readback.status, restored.readback.status)
        XCTAssertEqual(again.readback.stack, saved.stack)
        XCTAssertEqual(again.readback.pixels, saved.pixels)
        XCTAssertFalse(again.keyboardPending)
        guard case .captured(let nextRoll, let raw) = again.readback.paper else { return XCTFail("Missing second roll.") }
        XCTAssertNotEqual(nextRoll, restoredRoll)
        XCTAssertEqual(raw, Data("73\r\n".utf8))
        let active = try await pair.screen(background: false, containing: ["RAD", "1: 92"])
        XCTAssertEqual(active.identity?.id, sourceID)
        XCTAssertEqual(active.stack, advanced.stack)
        XCTAssertEqual(active.pixels, advanced.pixels)
        XCTAssertEqual(pair.nativeTrace, advancedEdges)
        try Self.verify(active, ["92"], source.paper, "foreground-after-second-restore")

        // A fresh conversation must boot privately, even if the user has turned off their calculator.
        try await pair.press([.rightShift, .on], background: false)
        let deadline = ContinuousClock.now + .seconds(5)
        var off = foreground.copyCalculatorReadback()
        while ContinuousClock.now < deadline {
            if case .poweredOff = off.stack, off.status?.displayOn == false { break }
            try await Task.sleep(for: .milliseconds(100))
            off = foreground.copyCalculatorReadback()
        }
        guard case .captured(let levels) = active.stack else { return XCTFail("Missing stack before OFF.") }
        XCTAssertEqual(off.status?.displayOn, false)
        XCTAssertEqual(off.stack, .poweredOff(levels))
        let idleEdges = pair.nativeTrace
        let next = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        pair.route = try await sandbox.start(for: next, from: foreground, access: .readWrite)
        _ = try await pair.screen(background: true, containing: ["Try To Recover Memory?", "F6: NO"])
        try await pair.tap(nil, .soft6)
        _ = try await pair.screen(background: true, containing: ["Memory Clear", "F6: OK"])
        let asleep = foreground.copyCalculatorReadback()
        XCTAssertEqual(asleep.status?.displayOn, false)
        XCTAssertEqual(asleep.stack, .poweredOff(levels))
        XCTAssertEqual(asleep.paper, source.paper)
        XCTAssertEqual(pair.nativeTrace, idleEdges)

        // Even an authorized copy of a powered-off machine must not synthesize ON on either calculator.
        let readOnly = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let sleepingCopy = sandbox.approveCopy(for: readOnly, sessionID: sourceID, through: control)
        pair.route = try await sandbox.start(for: readOnly, from: foreground, access: .readOnly, copy: sleepingCopy)
        let sleeping = try await pair.observe()
        XCTAssertTrue(sleeping.paused)
        XCTAssertFalse(sleeping.displayOn)
        XCTAssertEqual(sleeping.readback.stack, .poweredOff(levels))
        XCTAssertEqual(foreground.copyCalculatorReadback().status?.displayOn, false)
        XCTAssertEqual(pair.nativeTrace, idleEdges)
        try await pair.tap(.on, nil)
        let awake = try await pair.screen(background: false, containing: ["RAD", "1: 92"])
        XCTAssertEqual(awake.stack, active.stack)
        XCTAssertEqual(awake.paper, source.paper)
        XCTAssertEqual(pair.nativeTrace, pair.expectedNative)
    }

    private static func verify(_ sample: CalculatorReadback, _ values: [String],
                               _ tape: HP82240PaperReadback, _ label: String) throws {
        XCTAssertEqual(sample.paper, tape, label)
        guard case .captured(let levels) = sample.stack, levels.count == values.count else {
            return XCTFail("\(label): expected \(values.count) raw stack objects, got \(sample.stack)")
        }
        let pixels = try XCTUnwrap(sample.pixels, label)
        let lcd = HP50gLCDRecognition.recognize(pixels: pixels)
        let rows = lcd.text.components(separatedBy: "\n")
        for (index, value) in values.enumerated() {
            var text = [CChar](repeating: 0, count: 32)
            var type = HPEmu48LegacyRPLObjectTypeUnsupported
            let object = [UInt8](levels[index])
            XCTAssertEqual(hpemu48_legacy_rpl_decode_object(object, object.count, &text, text.count, &type),
                           HPEmu48LegacyStatusOK, label)
            XCTAssertEqual(type, HPEmu48LegacyRPLObjectTypeInteger, label)
            XCTAssertEqual(text.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }, value, label)
            XCTAssertTrue(rows.contains("\(index + 1): \(value)"), "\(label): \(lcd.text)")
        }
        let menu = lcd.elements.filter { $0.key != nil }
        XCTAssertEqual(menu.compactMap(\.key), (1...6).map { "soft\($0)" }, label)
        XCTAssertEqual(menu.map(\.text), ["EDIT", "VIEW", "RCL", "STO►", "PURGE", "CLEAR"], label)
        if let path = ProcessInfo.processInfo.environment["MAC50G_SANDBOX_DUMPS"], path.hasPrefix("/") {
            let directory = URL(fileURLWithPath: path, isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try LCDImageRenderer.pngData(pixels: pixels, width: 131, height: 80)
                .write(to: directory.appendingPathComponent(label + ".png"), options: .atomic)
            try JSONEncoder().encode(sample.status)
                .write(to: directory.appendingPathComponent(label + ".json"), options: .atomic)
        }
    }
}

/// Exercise the same native input and private helper paths across sandbox tests.
@MainActor
final class SandboxROMPair {
    let foreground: EmulatorSession
    let sandbox: CalculatorSandbox
    var route: SandboxRoute?
    private let nativeEdges = OSAllocatedUnfairLock(initialState: [KeyboardMatrixChange]())
    private(set) var expectedNative: [KeyboardMatrixChange] = []
    var nativeTrace: [KeyboardMatrixChange] { nativeEdges.withLock { $0 } }

    init(limits: SandboxLimits = .init(), headless: Bool = false) throws {
        guard let path = ProcessInfo.processInfo.environment["HP50G_ROM"] else {
            throw XCTSkip("Set HP50G_ROM to test concurrent HP 50g ROM 2.15 sessions.")
        }
        let products = Bundle(for: SandboxConcurrencyTests.self).bundleURL.deletingLastPathComponent()
        // The evaluation host needs the same keyboard fixture without wake observers or paper payload logging.
        foreground = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                     applicationSupport: nil, headless: headless)
        sandbox = CalculatorSandbox(executableURL: products.appendingPathComponent("Mac50g"), limits: limits)
        _ = try foreground.loadROM(at: URL(fileURLWithPath: path))
        foreground.setMatrixObserver { [nativeEdges] edge in nativeEdges.withLock { $0.append(edge) } }
        foreground.start { _ in }
    }

    func stop() {
        sandbox.stop()
        foreground.stop()
        foreground.setMatrixObserver(nil)
    }

    func observe() async throws -> SandboxObservation {
        let result = try await sandbox.perform(.observe, on: XCTUnwrap(route))
        XCTAssertTrue(result.edges.isEmpty, "Unexpected background input between taps: \(result.edges)")
        return result
    }

    func tap(_ local: HP50gKey?, _ remote: HP50gKey?) async throws {
        if let local {
            expectedNative += try Self.edges(local)
            // Native key-up goes through the worker's minimum hold, overlapping the other ROM's tap.
            foreground.setKey(local, pressed: true)
            foreground.setKey(local, pressed: false)
        }
        if let remote {
            let reply = try await sandbox.perform(.tap(remote), on: XCTUnwrap(route))
            XCTAssertEqual(reply.edges, try Self.edges(remote).map(SandboxMatrixEdge.init), remote.rawValue)
        }
        try await Task.sleep(for: .milliseconds(300))
    }

    // Wait for the actual boot prompts and two matching frames. The ROMs can boot at different rates.
    func screen(background: Bool, containing labels: [String]) async throws -> CalculatorReadback {
        let deadline = ContinuousClock.now + .seconds(15)
        var previous: [UInt8]?
        var text = ""
        repeat {
            let sample = background ? try await observe().readback : foreground.copyCalculatorReadback()
            let ready = sample.status.map { $0.cpuIdle && !$0.keyboardPending && $0.displayOn } ?? false
            if ready, let pixels = sample.pixels, pixels == previous {
                text = HP50gLCDRecognition.recognize(pixels: pixels).text
                if labels.allSatisfy({ text.contains($0) }) { return sample }
            }
            previous = ready ? sample.pixels : nil
            try await Task.sleep(for: .milliseconds(120))
        } while ContinuousClock.now < deadline
        struct LCDTimeout: Error { let background: Bool; let expected: [String]; let lastScreen: String }
        throw LCDTimeout(background: background, expected: labels, lastScreen: text)
    }

    func boot(mirrored: Bool) async throws {
        let targets = mirrored ? [false, true] : [false]
        for prompt in [["Try To Recover Memory?", "F6: NO"], ["Memory Clear", "F6: OK"]] {
            for background in targets { _ = try await screen(background: background, containing: prompt) }
            try await tap(.soft6, mirrored ? .soft6 : nil)
        }
        for background in targets {
            _ = try await screen(background: background, containing: ["{HOME}", "ALG"])
        }
        let rpn: [HP50gKey] = [.mode, .soft2, .down, .soft6, .soft6,
                               .alpha, .alpha, .soft4, .soft5, .soft3, .enter]
        for key in rpn { try await tap(key, mirrored ? key : nil) }
    }

    func press(_ keys: [HP50gKey], background: Bool) async throws {
        for key in keys { try await tap(background ? nil : key, background ? key : nil) }
    }

    private static func edges(_ key: HP50gKey) throws -> [KeyboardMatrixChange] {
        let target = try XCTUnwrap(KeyboardMatrixKey.targets(for: key).first)
        return [true, false].map { KeyboardMatrixChange(key: target, pressed: $0) }
    }
}
#endif
