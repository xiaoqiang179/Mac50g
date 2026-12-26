#if DEBUG
import Darwin
import Emu48LegacyCore
import Foundation
@testable import Mac50g
@testable import Mac50gHost
import os
import XCTest

final class SandboxConcurrencyTests: XCTestCase {
    @MainActor
    func testTwoROMsKeepKeysStacksDisplaysAndPaperSeparateThroughPauseAndCrash() async throws {
        guard let path = ProcessInfo.processInfo.environment["HP50G_ROM"] else {
            throw XCTSkip("Set HP50G_ROM to test concurrent HP 50g ROM 2.15 sessions.")
        }
        let foreground = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        let nativeEdges = OSAllocatedUnfairLock(initialState: [KeyboardMatrixChange]())
        defer { foreground.stop(); foreground.setMatrixObserver(nil) }
        _ = try foreground.loadROM(at: URL(fileURLWithPath: path))
        foreground.setMatrixObserver { edge in nativeEdges.withLock { $0.append(edge) } }
        foreground.start { _ in }

        let products = Bundle(for: Self.self).bundleURL.deletingLastPathComponent()
        let sandbox = CalculatorSandbox(executableURL: products.appendingPathComponent("Mac50g"))
        defer { sandbox.stop() }
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let route = try await sandbox.start(for: owner, from: foreground, access: .readWrite)
        let pid = try XCTUnwrap(sandbox.processIdentifier)
        guard pid > 1, pid != getpid() else { return XCTFail("Expected a separate helper process.") }

        @MainActor func observe() async throws -> SandboxObservation {
            let result = try await sandbox.perform(.observe, on: route)
            XCTAssertTrue(result.edges.isEmpty, "Unexpected background input between taps: \(result.edges)")
            return result
        }

        var expectedNative: [KeyboardMatrixChange] = []
        @MainActor func tap(_ local: HP50gKey?, _ remote: HP50gKey?) async throws {
            if let local {
                expectedNative += try Self.edges(local)
                // Native key-up goes through the worker's minimum hold, overlapping the other ROM's tap.
                foreground.setKey(local, pressed: true)
                foreground.setKey(local, pressed: false)
            }
            if let remote {
                let reply = try await sandbox.perform(.tap(remote), on: route)
                XCTAssertEqual(reply.edges, try Self.edges(remote).map(SandboxMatrixEdge.init), remote.rawValue)
            }
            try await Task.sleep(for: .milliseconds(300))
        }

        // Wait for the actual boot prompts and two matching frames. The ROMs can boot at different rates.
        @MainActor func screen(background: Bool, containing labels: [String]) async throws -> CalculatorReadback {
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

        for prompt in [["Try To Recover Memory?", "F6: NO"], ["Memory Clear", "F6: OK"]] {
            _ = try await screen(background: false, containing: prompt)
            _ = try await screen(background: true, containing: prompt)
            try await tap(.soft6, .soft6)
        }
        for background in [false, true] {
            _ = try await screen(background: background, containing: ["{HOME}", "ALG"])
        }
        let rpn: [HP50gKey] = [.mode, .soft2, .down, .soft6, .soft6,
                                .alpha, .alpha, .soft4, .soft5, .soft3, .enter]
        for key in rpn { try await tap(key, key) }
        let home = ["RAD XYZ DEC R=", "{HOME}", "1:"]
        let front = try await screen(background: false, containing: home)
        let back = try await screen(background: true, containing: home)
        let foregroundSession = try XCTUnwrap(front.identity?.id)
        XCTAssertNotEqual(foregroundSession, route.sessionID)
        XCTAssertEqual(back.identity?.id, route.sessionID)
        XCTAssertEqual(front.stack, .captured([]))
        XCTAssertEqual(back.stack, .captured([]))
        guard case .captured(let frontID, let frontData) = front.paper,
              case .captured(let backID, let backData) = back.paper else { return XCTFail("Missing initial paper") }
        XCTAssertNotEqual(frontID, backID)
        XCTAssertTrue(frontData.isEmpty && backData.isEmpty)

        try await tap(.seven, .one)
        try await tap(.three, .seven)
        try await tap(.enter, .enter)
        let frontNumber = try await screen(background: false, containing: ["1: 73"])
        let backNumber = try await screen(background: true, containing: ["1: 17"])
        XCTAssertNotEqual(frontNumber.stack, backNumber.stack)
        XCTAssertEqual(frontNumber.paper, front.paper)
        XCTAssertEqual(backNumber.paper, back.paper)
        let pr1: [HP50gKey] = [.alpha, .symbolic, .alpha, .squareRoot, .one, .enter]
        for key in pr1 { try await tap(key, key) }
        let printedFront = try await screen(background: false, containing: ["1: 73"])
        let printedBack = try await screen(background: true, containing: ["1: 17"])
        XCTAssertEqual(printedFront.stack, frontNumber.stack)
        XCTAssertEqual(printedBack.stack, backNumber.stack)
        let frontTape = HP82240PaperReadback.captured(paperID: frontID, rawData: Data("73\r\n".utf8))
        let backTape = HP82240PaperReadback.captured(paperID: backID, rawData: Data("17\r\n".utf8))
        try Self.verify(printedFront, "73", frontTape, "foreground")
        try Self.verify(printedBack, "17", backTape, "sandbox")

        let deadline = ContinuousClock.now + .seconds(10)
        var idle = try await observe()
        while !idle.paused && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(150))
            idle = try await observe()
        }
        XCTAssertTrue(idle.paused, "Passive reads should not prevent idle pause.")
        try await tap(.two, nil)
        try await tap(.add, nil)
        let live = try await screen(background: false, containing: ["1: 75"])
        try Self.verify(live, "75", frontTape, "foreground-while-paused")
        let paused = try await observe()
        XCTAssertTrue(paused.paused)
        XCTAssertEqual(paused.cycles, idle.cycles)
        XCTAssertEqual(paused.readback.stack, printedBack.stack)
        XCTAssertEqual(paused.readback.paper, backTape)

        try await tap(nil, .three)
        try await tap(nil, .add)
        let resumed = try await screen(background: true, containing: ["1: 20"])
        try Self.verify(resumed, "20", backTape, "sandbox-resumed")
        XCTAssertGreaterThan(try XCTUnwrap(resumed.status?.cycles), paused.cycles)
        XCTAssertEqual(foreground.copyCalculatorReadback().stack, live.stack)
        XCTAssertEqual(nativeEdges.withLock { $0 }, expectedNative)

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
        try await tap(.one, nil)
        try await tap(.add, nil)
        let afterCrash = try await screen(background: false, containing: ["1: 76"])
        XCTAssertEqual(afterCrash.identity?.id, foregroundSession)
        try Self.verify(afterCrash, "76", frontTape, "foreground-after-crash")
        XCTAssertEqual(nativeEdges.withLock { $0 }, expectedNative)
    }

    private static func edges(_ key: HP50gKey) throws -> [KeyboardMatrixChange] {
        let target = try XCTUnwrap(KeyboardMatrixKey.targets(for: key).first)
        return [true, false].map { KeyboardMatrixChange(key: target, pressed: $0) }
    }

    private static func verify(_ sample: CalculatorReadback, _ value: String,
                               _ tape: HP82240PaperReadback, _ label: String) throws {
        XCTAssertEqual(sample.paper, tape, label)
        guard case .captured(let levels) = sample.stack, levels.count == 1 else {
            return XCTFail("\(label): expected one raw stack object, got \(sample.stack)")
        }
        var text = [CChar](repeating: 0, count: 32)
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        let object = [UInt8](levels[0])
        XCTAssertEqual(hpemu48_legacy_rpl_decode_object(object, object.count, &text, text.count, &type),
                       HPEmu48LegacyStatusOK, label)
        XCTAssertEqual(type, HPEmu48LegacyRPLObjectTypeInteger, label)
        XCTAssertEqual(text.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }, value, label)
        let pixels = try XCTUnwrap(sample.pixels, label)
        let lcd = HP50gLCDRecognition.recognize(pixels: pixels)
        XCTAssertTrue(lcd.text.components(separatedBy: "\n").contains("1: \(value)"), "\(label): \(lcd.text)")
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
#endif
