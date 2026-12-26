import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

final class SandboxBatchTests: XCTestCase {
    func testRejectEmptyOversizeAndMalformedSegmentsBeforeSendingAPrefix() throws {
        let long: SandboxGesture = .hold(.up, milliseconds: 1_500)
        let invalid: [[SandboxSegment]] = [
            [], [.keys([])], Array(repeating: .keys([.space]), count: 9),
            [.keys([.one]), .keys(Array(repeating: .zero, count: 64))],
            [.init(gestures: Array(repeating: long, count: 9))],
            [.keys([.two]), .init(gestures: [.chord([.one, .one])])],
            [.keys([.soft2], expecting: .init(label: " "))],
            [.keys([.two], expecting: .init(label: "EDIT"))],
            [.keys([.alpha], expecting: .init(modifiers: 8))]
        ]
        for batch in invalid { XCTAssertThrowsError(try SandboxSegment.validate(batch)) }
        try SandboxSegment.validate([.keys(Array(repeating: .zero, count: 64))])
        try SandboxSegment.validate([.init(gestures: Array(repeating: long, count: 8))])
    }

    #if DEBUG
    @MainActor
    func testChangedLabelsAndFocusStopAtTheVerifiedPrefixAndNewGuardsDrawThePlot() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let (route, front) = try await pair.prepareExperiment()
        let sandbox = pair.sandbox
        let base = try await sandbox.readScreen(on: route)
        let checkpoint = try await sandbox.saveCheckpoint(on: route)
        do {
            _ = try await sandbox.run([.keys([.one]), .keys([])], on: route)
            XCTFail("A malformed suffix should reject the entire batch.")
        } catch SandboxError.invalidBatch {}
        let wrongShift = try await sandbox.run([.keys([.space], expecting: .init(modifiers: 1))], on: route)
        XCTAssertEqual(wrongShift.outcome, .screenChanged)
        XCTAssertEqual(wrongShift.screen?.presses, base.presses)

        let editor = try await sandbox.run([.keys([.rightShift, .quote])], on: route)
        let first = try XCTUnwrap(editor.screen)
        try first.dumpExperiment("editor")
        XCTAssertEqual(first.display.kind, .editor)
        XCTAssertEqual(first.display.softKeys.first?.label, "EDIT")
        let otherEditor = try await sandbox.run([SandboxUserRPL.insert("2")], on: route)
        XCTAssertEqual(otherEditor.outcome, .screenChanged)
        XCTAssertEqual(otherEditor.submitted, 0, "Program input must not leak into Equation Writer.")
        let previous = SandboxExpectation(kind: .editor, label: "EDIT")
        let stale = try await sandbox.run([
            .keys([.next], expecting: .init(kind: .editor)),
            .keys([.soft1, .seven], expecting: previous)
        ], on: route)
        XCTAssertEqual(stale.outcome, .screenChanged)
        XCTAssertEqual(stale.requested, 3)
        XCTAssertEqual(stale.submitted, 1)
        XCTAssertEqual(stale.confirmed, [.tap(.next)])
        XCTAssertEqual(stale.edges, SandboxGesture.tap(.next).edges)
        let actual = try XCTUnwrap(stale.screen)
        try actual.dumpExperiment("changed")
        XCTAssertEqual(actual.display.softKeys.map(\.label), ["CMDS", "HELP", "", "", "", ""])
        XCTAssertEqual(actual.presses, base.presses + 3)
        // Bypass the parent preflight to exercise the helper's independent last check.
        do {
            _ = try await sandbox.perform(.gesture(.tap(.soft1), expecting: previous), on: route)
            XCTFail("A changed label was accepted by the helper.")
        } catch SandboxError.screenChanged {}
        let after = try await pair.observe()
        XCTAssertEqual(after.readback.inputProgress?.presses, actual.presses)
        XCTAssertEqual(after.usage.keys, Int(actual.presses))

        let restored = try await sandbox.restore(checkpoint, on: route)
        let current = restored.route
        pair.route = current
        let apps = try await sandbox.run([.keys([.four, .two, .enter, .apps])], on: current)
        XCTAssertEqual(apps.confirmed.count, 4)
        let focus = try XCTUnwrap(apps.screen?.display.focus)
        XCTAssertEqual(focus.text, "1.Plot functions…")
        let menu = SandboxExpectation(kind: .menu, focus: focus, label: "OK")
        let changed = try await sandbox.run([.keys([.down]), .keys([.soft6], expecting: menu)], on: current)
        XCTAssertEqual(changed.outcome, .screenChanged)
        XCTAssertEqual(changed.confirmed, [.tap(.down)])
        XCTAssertNotEqual(changed.screen?.display.focus, focus)
        let form = try await sandbox.run([
            .keys([.up]), .keys([.soft6], expecting: menu),
            .keys([.soft6], expecting: .init(kind: .menu, label: "OK")),
            .keys([.soft2], expecting: .init(kind: .form, label: "ADD")),
            .keys([.sine, .variable, .enter], expecting: .init(kind: .editor))
        ], on: current)
        XCTAssertEqual(form.outcome, .completed)
        XCTAssertEqual(form.confirmed.count, 7)
        let function = try XCTUnwrap(form.screen)
        try function.dumpExperiment("function")
        XCTAssertTrue(function.display.text.contains("Y1(X)=SIN(X)"), function.display.text)
        let drawn = try await sandbox.run([.keys([.soft6], expecting: .init(kind: .form, label: "DRAW"))], on: current)
        let graph = try XCTUnwrap(drawn.screen)
        try graph.dumpExperiment("plot")
        XCTAssertEqual(graph.display.kind, .graph)
        XCTAssertEqual(graph.display.softKeys.map(\.label), ["ZOOM", "(X,Y)", "TRACE", "FCN", "EDIT", "CANCL"])
        XCTAssertNil(graph.stack)
        let back = try await sandbox.run([
            .keys([.on], expecting: .init(kind: .graph)), .keys([.on], expecting: .init(kind: .form))
        ], on: current)
        XCTAssertTrue(back.screen?.display.text.contains("1: 42") == true)
        XCTAssertEqual(back.screen?.stack?.count, 1)
        let win = try await sandbox.run([
            .init(gestures: [.chord([.leftShift, .soft2])], expecting: .init(kind: .mainStack, modifiers: 0))
        ], on: current)
        let window = try XCTUnwrap(win.screen)
        try window.dumpExperiment("window")
        XCTAssertEqual(window.display.kind, .form)
        let settings = window.display.text
        XCTAssertTrue(settings.contains("H−View: −6.5 6.5"), window.display.text)
        XCTAssertTrue(settings.contains("V−View:−3.9 4."), window.display.text)
        // The window places the origin at (65,40) with ten pixels per unit. Exclude the axis and ticks.
        for x in 0..<131 {
            let y = Int((40 - 10 * sin(Double(x - 65) / 10)).rounded())
            if abs(y - 40) < 4 { continue }
            XCTAssertTrue((y - 1...y + 1).contains { graph.pixels[$0 * 131 + x] == 1 },
                          "The graph misses the sine trace at column \(x).")
        }
        let exit = try await sandbox.run([.keys([.on], expecting: .init(kind: .form))], on: current)
        XCTAssertEqual(exit.screen?.stack, back.screen?.stack)
        let error = try await sandbox.run([.keys([.add, .nine, .enter])], on: current)
        XCTAssertEqual(error.outcome, .romError)
        XCTAssertEqual(error.confirmed, [.tap(.add)])
        XCTAssertEqual(error.screen?.display.kind, .error)
        XCTAssertNil(error.screen?.stack)

        let clean = try await sandbox.restore(checkpoint, on: current)
        pair.route = clean.route
        let chord = SandboxGesture.chord([.leftShift, .space], milliseconds: 1_500)
        let cancelled = Task {
            try await sandbox.run([.init(gestures: [chord, .tap(.enter)])], on: clean.route)
        }
        try await Task.sleep(for: .milliseconds(600))
        do {
            _ = try await sandbox.restore(checkpoint, on: clean.route)
            XCTFail("A restore overtook an active batch.")
        } catch SandboxError.busy {}
        cancelled.cancel()
        let stopped = try await cancelled.value
        XCTAssertEqual(stopped.outcome, .stopped(.interrupted))
        XCTAssertEqual(stopped.submitted, 1)
        XCTAssertTrue(stopped.confirmed.isEmpty)
        XCTAssertEqual(stopped.edges.count, 4)
        XCTAssertTrue(chord.accepts(stopped.edges, interrupted: true))
        let released = try await pair.observe()
        XCTAssertTrue(released.paused)
        XCTAssertFalse(released.keyboardPending)
        XCTAssertEqual(released.readback.inputProgress?.presses, 2)
        try await pair.verifyForeground(front, label: "batch")
    }
    #endif
}
