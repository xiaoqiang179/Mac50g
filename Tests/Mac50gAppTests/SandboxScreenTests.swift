import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

final class SandboxScreenTests: XCTestCase {
    private let softKeys: [HP50gKey] = [.soft1, .soft2, .soft3, .soft4, .soft5, .soft6]

    func testInvalidFramesAndMissingMenuAreNotBlankLabels() throws {
        var pixels = [UInt8](repeating: 0, count: 131 * 80)
        let empty = try SandboxDisplay.read(pixels: pixels, displayOn: true, modifiers: 0)
        XCTAssertEqual(empty.kind, .unknown)
        XCTAssertEqual(empty.softKeys.map(\.key), softKeys)
        XCTAssertTrue(empty.softKeys.allSatisfy { $0.state == .absent && $0.label == nil })
        XCTAssertThrowsError(try SandboxDisplay.read(pixels: [], displayOn: true, modifiers: 0))
        XCTAssertThrowsError(try SandboxDisplay.read(pixels: pixels, displayOn: true, modifiers: 8))
        pixels[1] = 2
        XCTAssertThrowsError(try SandboxDisplay.read(pixels: pixels, displayOn: true, modifiers: 0))
    }

    func testRequireStableReleasedFramesAndCompareUnreadableIconsAndTapeByLineage() throws {
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let launch = SandboxLaunch(owner: owner, access: .readWrite, instanceID: UUID())
        let route = SandboxRoute(role: "sandbox", launch: launch, sessionID: UUID())
        let roll = UUID()
        var pixels = [UInt8](repeating: 0, count: 131 * 80)
        for y in 73..<80 {
            for x in 0..<21 {
                pixels[y * 131 + x] = 1
                pixels[y * 131 + x + 22] = 1
            }
        }
        func sample(_ number: UInt64, pending: Bool = false, revision: UInt64 = 0,
                    paper: HP82240PaperReadback? = nil) -> SandboxObservation {
            var session = route
            session.stateRevision = revision
            let readback = CalculatorReadback(
                stack: .captured([Data([1])]), pixels: pixels,
                paper: paper ?? .captured(paperID: roll, rawData: Data([1])),
                modifiers: 0, inputProgress: .init(),
                status: .init(cpuIdle: true, keyboardPending: pending, cycles: number,
                              displayOn: true, contrast: 7, annunciators: 0)
            )
            return .init(route: session, sequence: number, readback: readback, paused: false, edges: [])
        }
        let start = sample(1)
        XCTAssertNil(try SandboxScreen.stable(start, sample(3)))
        XCTAssertNil(try SandboxScreen.stable(start, sample(2, pending: true)))
        XCTAssertNil(try SandboxScreen.stable(start, sample(2, paper: .oversized)))
        XCTAssertThrowsError(try SandboxScreen.stable(start, sample(2, revision: 1)))
        for y in 74...78 { pixels[y * 131 + 4 + y % 3] = 0 }
        XCTAssertNil(try SandboxScreen.stable(start, sample(2)))
        let first = try XCTUnwrap(SandboxScreen.stable(sample(2), sample(3)))
        XCTAssertNil(first.stack)
        XCTAssertEqual(first.display.softKeys.first?.state, .unreadable)
        XCTAssertNil(first.display.softKeys.first?.label)
        XCTAssertEqual(first.display.softKeys[1].state, .blank)
        let json = try JSONSerialization.jsonObject(with: first.diagnosticJSON())
        let report = try XCTUnwrap(json as? [String: Any])
        XCTAssertEqual(Set(report.keys), ["display", "physicalKeys"])
        let legends = try XCTUnwrap(report["physicalKeys"] as? [[String: Any]])
        XCTAssertEqual(legends.count, HP50gKey.allCases.count)
        let display = try XCTUnwrap(report["display"] as? [String: Any])
        let slots = try XCTUnwrap(display["softKeys"] as? [[String: String]])
        XCTAssertEqual(slots[0], ["key": "soft1", "state": "unreadable"])
        XCTAssertEqual(slots[1], ["key": "soft2", "state": "blank", "label": ""])
        pixels[74 * 131 + 8] = 0
        let replaced = HP82240PaperReadback.captured(paperID: UUID(), rawData: Data([1, 2]))
        let next = try XCTUnwrap(SandboxScreen.stable(sample(4, paper: replaced), sample(5, paper: replaced)))
        XCTAssertEqual(next.display.softKeys.first?.state, .unreadable)
        XCTAssertEqual(try next.changes(since: first).softKeys, [.soft1])
        XCTAssertNil(try next.changes(since: first).appendedPaper)
        let revised = try XCTUnwrap(SandboxScreen.stable(sample(6, revision: 1), sample(7, revision: 1)))
        XCTAssertThrowsError(try revised.changes(since: next))
        XCTAssertThrowsError(try first.changes(since: next))
    }

    #if DEBUG
    @MainActor
    func testGradianHeaderKeepsAlgebraicAndRPNReadbackDistinct() async throws {
        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let route = try await pair.sandbox.start(for: owner, from: pair.foreground, access: .readWrite)
        _ = try await pair.sandbox.readScreen(on: route, timeout: .seconds(12), coldBoot: true)
        func run(_ keys: [HP50gKey]) async throws -> SandboxScreen {
            let reply = try await pair.sandbox.run([.keys(keys)], on: route)
            XCTAssertEqual(reply.confirmed, keys.map(SandboxGesture.tap))
            return try XCTUnwrap(reply.screen)
        }
        _ = try await run([.soft6])
        _ = try await run([.soft6])
        let menu = try await run([.mode, .down, .down, .soft2])
        XCTAssertEqual(menu.display.kind, .menu)
        XCTAssertTrue(menu.display.text.contains("Grads"))
        let algebraic = try await run([.down, .soft6, .soft6])
        XCTAssertTrue(algebraic.display.text.hasPrefix("GRD "), algebraic.display.text)
        XCTAssertEqual(algebraic.display.kind, .algebraic)
        XCTAssertNil(algebraic.stack)
        let rpn = try await run([.mode, .soft2, .down, .soft6, .soft6])
        XCTAssertTrue(rpn.display.text.hasPrefix("GRD "), rpn.display.text)
        XCTAssertEqual(rpn.display.kind, .mainStack)
        XCTAssertEqual(rpn.stack?.count, 0)
        XCTAssertTrue(pair.nativeTrace.isEmpty)
    }

    @MainActor
    func testExploreRealScreensAndRecoverTheStack() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let route = try await pair.sandbox.start(for: owner, from: pair.foreground, access: .readWrite)
        pair.route = route
        let home = ["EDIT", "VIEW", "RCL", "STO►", "PURGE", "CLEAR"]
        let mode = ["FLAGS", "CHOOS", "CAS", "DISP", "CANCL", "OK"]
        let list = ["", "", "", "", "CANCL", "OK"]
        let editor = ["EDIT", "CURS", "BIG ■", "EVAL", "FACTO", "SIMP"]
        let plot = ["EDIT", "ADD", "DEL", "CHOOS", "ERASE", "DRAW"]
        var presses: UInt64 = 0
        func tap(_ keys: HP50gKey...) async throws {
            try await pair.press(keys, background: true)
            presses += UInt64(keys.count)
        }

        func dump(_ frame: SandboxScreen, named name: String) throws {
            guard let path = ProcessInfo.processInfo.environment["MAC50G_SANDBOX_DUMPS"] else { return }
            let file = URL(fileURLWithPath: path).appendingPathComponent("s3-" + name)
            try frame.png().write(to: file.appendingPathExtension("png"))
            try JSONEncoder().encode(frame.display).write(to: file.appendingPathExtension("json"))
        }

        // The optional offline manual test acknowledges each term only after checking its sources.
        // The helper can idle-pause here. A passive lookup must not send a key to keep it awake.
        func lookup(_ stage: String, _ term: String, at before: SandboxScreen) async throws {
            guard let path = ProcessInfo.processInfo.environment["MAC50G_SANDBOX_LOOKUP_DIR"] else { return }
            let original = try await pair.observe().readback
            let dir = URL(fileURLWithPath: path)
            let file = dir.appendingPathComponent(stage)
            try Data(term.utf8).write(to: file, options: .atomic)
            let deadline = ContinuousClock.now + .seconds(90)
            while !FileManager.default.fileExists(atPath: file.appendingPathExtension("done").path) {
                guard ContinuousClock.now < deadline,
                      !FileManager.default.fileExists(atPath: dir.appendingPathComponent("stop").path)
                else { throw SandboxError.busy }
                try await Task.sleep(for: .milliseconds(50))
            }
            let after = try await pair.sandbox.readScreen(on: route)
            try dump(after, named: stage + "-after")
            let current = try await pair.observe().readback
            XCTAssertEqual(original.stack, current.stack, stage)
            XCTAssertEqual(original.paper, current.paper, stage)
            XCTAssertEqual(after.presses, before.presses, stage)
            XCTAssertEqual(after.stack, before.stack, stage)
            let changes = try after.changes(since: before)
            XCTAssertTrue(changes.softKeys.isEmpty, stage)
            XCTAssertEqual(changes.appendedPaper, Data(), stage)
            if before.pixels == after.pixels {
                XCTAssertEqual(after.display, before.display, stage)
            } else {
                try Self.verifyCursorBlink(before, after)
            }
        }

        @discardableResult
        func read(_ name: String, _ kind: SandboxDisplay.Kind, _ labels: [String]?,
                  text: String = "", focus: String? = nil) async throws -> SandboxScreen {
            let frame = try await pair.sandbox.readScreen(on: route, timeout: .seconds(12), coldBoot: presses == 0)
            let display = frame.display
            try dump(frame, named: name)
            XCTAssertEqual(frame.presses, presses, name)
            XCTAssertEqual(display.kind, kind, name + " " + display.text)
            XCTAssertTrue(text.isEmpty || display.text.contains(text), name + " " + display.text)
            XCTAssertEqual(display.focus?.text, focus, name)
            XCTAssertEqual(display.softKeys.map(\.key), softKeys)
            if let labels {
                XCTAssertEqual(display.softKeys.map(\.label), labels.map(Optional.some), name)
                XCTAssertEqual(display.softKeys.map(\.state), labels.map { $0.isEmpty ? .blank : .labeled }, name)
            }
            if kind != .mainStack { XCTAssertNil(frame.stack, name) }
            return frame
        }

        let front = try await pair.screen(background: false, containing: ["Try To Recover Memory?"])
        try await read("boot", .prompt, ["YES", "", "", "", "", "NO"], text: "Try To Recover Memory?")
        try await tap(.soft6)
        try await read("clear", .prompt, ["", "", "", "", "", "OK"], text: "Memory Clear")
        try await tap(.soft6)
        try await read("algebraic", .algebraic, home, text: "ALG")
        try await tap(.mode)
        let modes = try await read("modes", .form, mode, text: "CALCULATOR MODES", focus: "Algebraic")
        let title = try XCTUnwrap(modes.display.text.split(separator: "\n").first)
        try await lookup("modes", String(title), at: modes)
        try await tap(.soft2)
        let options = try await read("choices", .menu, list, text: "Algebraic\nRPN", focus: "Algebraic")
        XCTAssertThrowsError(try pair.sandbox.requireCurrent(modes))
        XCTAssertNoThrow(try pair.sandbox.requireCurrent(options))
        XCTAssertEqual(try options.changes(since: modes).softKeys, [.soft1, .soft2, .soft3, .soft4])
        try await tap(.down)
        let selected = try await read("rpn-choice", .menu, list, focus: "RPN")
        XCTAssertEqual(try selected.changes(since: options).softKeys, [])
        try await tap(.soft6, .soft6, .alpha, .alpha, .soft4, .soft5, .soft3, .enter)
        let rpn = try await read("rpn", .mainStack, home, text: "RAD XYZ DEC")
        XCTAssertEqual(rpn.stack, [])
        try await tap(.seven, .three)
        try await read("entry", .entry, home, text: "73")
        try await tap(.enter)
        let value = try await read("value", .mainStack, home, text: "1: 73")
        XCTAssertEqual(value.stack?.count, 1)
        try Self.checkDamagedScreens(value)
        try await tap(.mode)
        try await read("mode-rpn", .form, mode, focus: "RPN")
        try await tap(.down)
        try await read("mode-std", .form, mode, focus: "Std")
        try await tap(.on)
        let restored = try await read("return", .mainStack, home, text: "1: 73")
        XCTAssertEqual(restored.stack, value.stack)
        try await tap(.add)
        let error = try await read("error", .error, home, text: "+ Error:\nToo Few\nArguments")
        XCTAssertFalse(error.display.text.contains("1:"))
        try await tap(.on, .rightShift)
        let shifted = try await read("shift", .mainStack, home, text: "1: 73")
        XCTAssertEqual(shifted.display.modifiers, 2)
        try await tap(.quote)
        let first = try await read("editor", .editor, editor)
        let quote = try XCTUnwrap(SandboxKeyLegends.all.first { $0.key == .quote })
        try await lookup("editor", quote.rightShift, at: first)
        try await tap(.next)
        let second = try await read("next", .editor, ["CMDS", "HELP", "", "", "", ""])
        XCTAssertEqual(try second.changes(since: first).softKeys, softKeys)
        try await tap(.next, .cosine, .seven)
        let cosine = try await read("cosine", .editor, editor, text: "COS(7")
        XCTAssertEqual(cosine.display.text.replacingOccurrences(of: "◄", with: ""), "COS(7)")
        var broken = cosine.pixels
        let top = try XCTUnwrap(broken.firstIndex(of: 1))
        // Cover both blink phases regardless of when the idle samples happened to arrive.
        let closing = try XCTUnwrap(broken[top..<((top / 131 + 1) * 131)].lastIndex(of: 1))
        let code = try XCTUnwrap(HP50gSystemFontData.symbols.firstIndex(of: "◄"))
        let cursor = try XCTUnwrap(HP50gSystemFontData.glyphs[8]?[code])
        for visible in [true, false] {
            var pixels = cosine.pixels
            for y in 0..<8 {
                for x in 0..<6 {
                    pixels[closing - 6 + x + (y + 1) * 131] = visible ? (cursor[y] >> x) & 1 : 0
                }
            }
            let display = try SandboxDisplay.read(pixels: pixels, displayOn: true, modifiers: 0)
            XCTAssertEqual(display.text, visible ? "COS(7◄)" : "COS(7)")
        }
        // Erase a vertical stroke from the tall opening parenthesis.
        broken[top + 4 * 131 - 2] = 0
        let partial = try SandboxDisplay.read(pixels: broken, displayOn: true, modifiers: 0)
        XCTAssertNotEqual(partial.text, cosine.display.text)
        XCTAssertGreaterThan(partial.unrecognizedInkRatio, 0)
        try await tap(.on, .left)
        try await read("picture", .graph, ["", "(X,Y)", "", "", "EDIT", "CANCL"])
        try await tap(.on, .apps)
        try await read("apps", .menu, list, focus: "1.Plot functions…")
        try await tap(.soft6)
        try await read("plot-menu", .menu, list, focus: "1.Equation entry…")
        try await tap(.soft6)
        try await read("plot", .form, plot, text: "No Equ., Press ADD")
        try await tap(.soft2)
        try await read("equation", .editor, editor, text: "Y1(X)=")
        try await tap(.sine, .variable)
        let draft = try await read("draft", .editor, editor, text: "Y1(X)=SIN(X")
        XCTAssertEqual(draft.display.text.replacingOccurrences(of: "◄", with: ""), "Y1(X)=SIN(X)")
        try await tap(.enter)
        try await read("function", .form, plot, text: "Y1(X)=SIN(X)")
        try await tap(.soft6)
        let graph = try await read("graph", .graph, ["ZOOM", "(X,Y)", "TRACE", "FCN", "EDIT", "CANCL"])
        let menu = graph.display.softKeys.prefix(4).compactMap(\.label)
        try await lookup("graph", menu.joined(separator: "\n"), at: graph)
        XCTAssertEqual(graph.display.text, "")
        try await tap(.on)
        try await read("function-return", .form, plot, text: "Y1(X)=SIN(X)")
        try await tap(.on)
        let result = try await read("graph-return", .mainStack, home, text: "1: 73")
        XCTAssertEqual(result.stack, value.stack)
        try await tap(.alpha, .symbolic, .alpha, .squareRoot, .one, .enter)
        let printed = try await read("print", .mainStack, home, text: "1: 73")
        XCTAssertEqual(try printed.changes(since: result).appendedPaper, Data("73\r\n".utf8))
        let after = try await pair.sandbox.readScreen(on: route)
        XCTAssertEqual(try after.changes(since: printed).appendedPaper, Data())
        try await tap(.rightShift, .on)
        let off = try await read("off", .off, nil)
        XCTAssertTrue(off.display.softKeys.allSatisfy { $0.state == .absent })
        XCTAssertEqual(off.display.text, "")
        let final = try await pair.screen(background: false, containing: ["Try To Recover Memory?"])
        XCTAssertTrue(final.pixels == front.pixels)
        XCTAssertEqual(final.paper, front.paper)
        XCTAssertEqual(final.stack, front.stack)
        XCTAssertTrue(pair.nativeTrace.isEmpty)
    }

    private static func verifyCursorBlink(_ a: SandboxScreen, _ b: SandboxScreen) throws {
        // A long vector lookup can span either blink phase. All changed pixels must form one
        // exact cursor glyph in the blank editor. A moving cursor or any additional ink fails.
        XCTAssertEqual(a.display.kind, .editor)
        XCTAssertEqual(b.display.kind, .editor)
        XCTAssertEqual(a.display.modifiers, b.display.modifiers)
        XCTAssertEqual(a.display.focus, b.display.focus)
        XCTAssertEqual(Set([a.display.text, b.display.text]), ["", "◄"])
        let delta = zip(a.pixels, b.pixels).map { $0 ^ $1 }
        let cursor = try XCTUnwrap(HP50gGlyphMatcher.matches(pixels: delta).first { $0.symbol == "◄" })
        XCTAssertLessThanOrEqual(cursor.row + cursor.height, 73)
        let bounds = (cursor.column..<(cursor.column + cursor.width), cursor.row..<(cursor.row + cursor.height))
        XCTAssertTrue(delta.indices.allSatisfy { i in
            delta[i] == 0 || (bounds.0.contains(i % 131) && bounds.1.contains(i / 131))
        })
    }

    private static func checkDamagedScreens(_ screen: SandboxScreen) throws {
        // Preserve the real header and level one behind an off-center popup.
        var overlay = screen.pixels
        for y in 28...44 {
            for x in 18...58 where y == 28 || y == 44 || x == 18 || x == 58 { overlay[y * 131 + x] = 1 }
        }
        XCTAssertNotEqual(try SandboxDisplay.read(pixels: overlay, displayOn: true, modifiers: 0).kind, .mainStack)
        var missing = screen.pixels
        for y in 8..<14 {
            for x in 15..<32 { missing[y * 131 + x] = 0 }
        }
        XCTAssertNotEqual(try SandboxDisplay.read(pixels: missing, displayOn: true, modifiers: 0).kind, .mainStack)
        var partial = screen.pixels
        for y in 74...78 { partial[y * 131 + 1] = UInt8(y % 2) }
        let display = try SandboxDisplay.read(pixels: partial, displayOn: true, modifiers: 0)
        XCTAssertEqual(display.softKeys.first?.state, .unreadable)
        XCTAssertNil(display.softKeys.first?.label)
        XCTAssertEqual(display.softKeys[1].label, "VIEW")
    }
    #endif
}
