import Foundation
import Mac50gHost
import Mac50gAIAssistant
@testable import Mac50g
import XCTest

final class SandboxAgentTests: XCTestCase {
    @MainActor
    func testPrivateFailureDistinguishesLocalRejectionFromAnUnconfirmedDeviceAction() async throws {
        let empty = EmulatorSession(persistenceEnabled: false, audioEnabled: false, applicationSupport: nil)
        let agent = SandboxAgent(foreground: empty, executableURL: nil)
        defer { agent.stop() }
        let owner: [String: Any] = ["conversation": UUID().uuidString, "task": 1]
        for (fields, beforeDispatch) in [
            (["action": "program", "operation": "insert", "text": "☃"], true),
            (["action": "start"], false)
        ] {
            let data = try JSONSerialization.data(withJSONObject: owner.merging(fields) { _, new in new })
            do {
                _ = try await agent.call(data)
                XCTFail("Unexpected sandbox success")
            } catch let error as AgentSandboxFailure {
                XCTAssertEqual(error.beforeDispatch, beforeDispatch)
            }
        }
    }

    @MainActor
    func testRejectsUntrustedTargetsAndMalformedInputBeforeOpeningADevice() async throws {
        let empty = EmulatorSession(persistenceEnabled: false, audioEnabled: false, applicationSupport: nil)
        let client = Client(empty, executableURL: nil)
        defer { client.agent.stop() }
        for field in ["path", "socket", "copy", "machine", "role", "session", "access", "limits", "usage"] {
            try await client.reject(.invalidFrame, "start", [field: "unauthorized"])
        }
        try await client.reject(.invalidFrame, "start", ["task": 0])
        try await client.reject(.invalidFrame, "start", ["task": true])
        try await client.reject(.invalidFrame, "start", ["task": 9_007_199_254_740_992])
        try await client.reject(.invalidFrame, "start", ["conversation": "not-a-uuid"])
        try await client.reject(.invalidFrame, "restore", ["checkpoint": NSNull()])
        try await client.reject(.invalidFrame, "save", ["checkpoint": "from-another-conversation"])
        try await client.reject(.invalidFrame, "program", ["operation": "evaluate", "text": "1"])
        try await client.reject(.unsupportedCharacter, "program", ["operation": "enter", "text": "☃"])
        try await client.reject(.invalidFrame, "run", ["segments": [
            ["gestures": [["key": "one"]], "expecting": ["program": "editor"]]
        ]])
        try await client.reject(.invalidFrame, "run", ["segments": [
            ["gestures": [["key": "one"], ["key": "two", "copy": true]]]
        ]])
        try await client.reject(.invalidGesture, "run", ["segments": [
            ["gestures": [["key": "one", "chord": ["one", "two"]]]]
        ]])
        try await client.reject(.invalidGesture, "run", ["segments": [
            ["gestures": [["key": "one", "ms": 1_501]]]
        ]])
        try await client.reject(.invalidGesture, "run", ["segments": [
            ["gestures": [["chord": ["leftShift", "leftShift"]]]]
        ]])
        try await client.reject(.invalidFrame, "run", ["segments": [["gestures": [["key": "Alpha"]]]]])
        try await client.reject(.invalidBatch, "run", ["segments": []])
        try await client.reject(.wrongSession, "observe")
        try await client.reject(.unsupportedROM, "start")
        try await client.close()
    }

    #if DEBUG
    @MainActor
    func testApprovedCopyUsesTheLiveControlGateAndRevocationSurvivesAConversation() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        try await pair.press([.seven, .enter], background: false)
        let before = try await pair.screen(background: false, containing: ["1: 7"])
        let handler = CalculatorControlHandler(host: pair.foreground)
        let service = CalculatorControlService(handler: handler)
        let client = Client(pair.foreground, controlService: service)
        defer { client.agent.stop() }
        func begin(_ task: UUID) async throws {
            _ = try await client.agent.respond(to: JSONSerialization.data(withJSONObject: [
                "action": "beginControl", "controlTaskID": task.uuidString
            ]))
        }
        let task = UUID()
        let copy: [String: Any] = ["copy": true, "controlTaskID": task.uuidString]
        try await client.reject(.accessDenied, "start", copy)
        try await begin(task)
        try await client.reject(.invalidFrame, "start", ["copy": true])
        try await client.reject(.accessDenied, "start", ["copy": true, "controlTaskID": UUID().uuidString])
        let release = try service.reserveDocumentSwitch()
        try await client.reject(.busy, "start", copy)
        release()
        let copied = try await client.call("start", copy)
        guard case .captured(let levels) = before.stack else { return XCTFail("Missing native stack") }
        XCTAssertEqual(copied.stack, levels)
        XCTAssertEqual(copied.paper, Data())
        XCTAssertTrue(service.permitsManualInput)
        try await pair.press([.eight, .enter], background: false)
        _ = try await pair.screen(background: false, containing: ["1: 8", "2: 7"])
        let isolated = try await client.call("observe")
        XCTAssertEqual(isolated.stack, copied.stack)
        let refreshed = try await client.call("start", copy)
        XCTAssertNotEqual(copied.instance, refreshed.instance)
        XCTAssertEqual(refreshed.stack?.count, 2)
        XCTAssertTrue(service.endControlTask())
        try await client.reject(.accessDenied, "observe")
        try await client.reject(.accessDenied, "start", copy)
        try await begin(UUID())
        client.task += 1
        let resumed = try await client.call("start")
        XCTAssertEqual(resumed.stack, refreshed.stack)
        XCTAssertEqual(resumed.instance, refreshed.instance)
        try await client.close()
    }

    @MainActor
    func testHandoffRechecksTheExactPrivateSourceAndRejectsInjectedDestinations() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let client = Client(pair.foreground)
        defer { client.agent.stop() }
        try await pair.boot(mirrored: false)
        let before = pair.nativeTrace
        _ = try await client.call("start")
        _ = try await client.run(["soft6"])
        _ = try await client.run(["soft6"])
        let home = try await client.run(["mode", "soft2", "down", "soft6", "soft6", "five", "enter"])
        XCTAssertTrue(home.display?.text.contains("1: 5") == true)
        let source: [String: Any] = ["instance": home.instance, "session": home.session,
                                     "revision": home.revision, "sequence": home.sequence]
        for field in ["path", "keys", "grant", "role", "snapshot", "url"] {
            try await client.reject(.invalidFrame, "document", source.merging([field: "forged"]) { _, new in new })
        }
        for field in ["conversation", "task", "instance", "session", "revision", "sequence"] {
            var stale = source
            if ["task", "revision", "sequence"].contains(field) { stale[field] = home.sequence + 1 }
            else { stale[field] = UUID().uuidString }
            try await client.reject(.wrongSession, "verify", stale)
        }
        for _ in 0..<2 {
            let data = try await client.send("verify", source)
            XCTAssertEqual(try JSONDecoder().decode([String: Bool].self, from: data), ["ready": true])
        }
        try await client.reject(.accessDenied, "document", source)
        _ = try await client.call("observe")
        try await client.reject(.wrongSession, "verify", source)
        XCTAssertEqual(before, pair.nativeTrace)
    }

    @MainActor
    func testCleanMachineNeverExposesForegroundHomeStackOrPaper() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let client = Client(pair.foreground)
        defer { client.agent.stop() }
        try await pair.boot(mirrored: false)
        let recall: [HP50gKey] = [.alpha, .soft1, .enter]
        let printTop: [HP50gKey] = [.alpha, .symbolic, .alpha, .squareRoot, .one, .enter]
        try await pair.press([.seven, .three, .nine, .one, .enter, .quote, .alpha, .soft1, .enter, .store]
                             + recall + printTop, background: false)
        let source = try await pair.screen(background: false, containing: ["1: 7391"])
        guard case let .captured(_, tape) = source.paper else { return XCTFail("Missing foreground paper.") }
        XCTAssertEqual(tape, Data("7391\r\n".utf8))
        let frontEdges = pair.nativeTrace
        let first = try await client.call("start")
        XCTAssertEqual(first.role, "sandbox")
        XCTAssertEqual(first.conversation, client.conversation)
        XCTAssertNotEqual(first.session, source.identity?.id.uuidString.lowercased())
        XCTAssertEqual(first.legends?.map(\.key), HP50gKey.allCases)
        XCTAssertEqual(first.display?.kind, .prompt)
        XCTAssertTrue(first.display?.text.contains("Try To Recover Memory?") == true)
        XCTAssertNil(first.stack)
        XCTAssertEqual(first.paper, Data())
        let firstRoll = try XCTUnwrap(first.paperID)
        XCTAssertNotNil(UUID(uuidString: firstRoll))
        XCTAssertEqual(firstRoll, firstRoll.lowercased())
        XCTAssertEqual(first.paperText, "")
        XCTAssertEqual(first.paperLines, 0)
        XCTAssertEqual(first.graphicsLines, 0)
        let png = try XCTUnwrap(first.png)
        XCTAssertEqual(Array(png.dropFirst(16).prefix(8)), [0, 0, 2, 12, 0, 0, 1, 64],
                       "The 131×80 LCD must be enlarged 4×.")
        let stale = try await client.run(["soft6"], expecting: ["kind": "prompt", "label": "YES"])
        XCTAssertEqual(stale.outcome, "screenChanged")
        XCTAssertEqual(stale.submitted, 0)
        XCTAssertEqual(stale.usage.keys, 0)
        XCTAssertEqual(stale.png, first.png)
        let clear = try await client.run(["soft6"], expecting: ["kind": "prompt", "label": "NO"])
        XCTAssertEqual(clear.outcome, "prompt")
        XCTAssertEqual(clear.requested, 1)
        XCTAssertEqual(clear.submitted, 1)
        XCTAssertEqual(clear.confirmed, [[.soft6]])
        XCTAssertEqual(clear.edges, SandboxGesture.tap(.soft6).edges)
        XCTAssertTrue(clear.display?.text.contains("Memory Clear") == true)
        _ = try await client.run(["soft6"], expecting: ["kind": "prompt", "label": "OK"])
        let home = try await client.run(["mode", "soft2", "down", "soft6", "soft6",
                                         "alpha", "alpha", "soft4", "soft5", "soft3", "enter"])
        XCTAssertEqual(home.display?.kind, .mainStack)
        XCTAssertEqual(home.stack, [])
        XCTAssertEqual(home.paper, Data())
        let saved = try await client.call("save")
        let checkpoint = try XCTUnwrap(saved.checkpoint)
        XCTAssertEqual(saved.stack, home.stack)
        XCTAssertEqual(saved.paperID, home.paperID)
        XCTAssertEqual(saved.usage.keys, home.usage.keys)
        let missing = try await client.run(["quote", "alpha", "soft1", "enter", "leftShift", "store"])
        XCTAssertEqual(missing.outcome, "romError")
        XCTAssertEqual(missing.display?.kind, .error)
        XCTAssertNil(missing.stack)
        XCTAssertFalse(missing.display?.text.contains("7391") == true)
        let restored = try await client.call("restore", ["checkpoint": checkpoint])
        XCTAssertEqual(restored.revision, 1)
        XCTAssertNotEqual(restored.session, first.session)
        XCTAssertNotEqual(restored.paperID, saved.paperID)
        XCTAssertEqual(restored.png, saved.png)
        XCTAssertEqual(restored.stack, [])
        let program = try await client.call("program", ["operation": "enter", "text": "2 3 + PR1"])
        XCTAssertEqual(program.outcome, "completed")
        let result = try await client.call("program", ["operation": "evaluate"])
        XCTAssertEqual(result.evaluation?.depth, 0)
        XCTAssertNotNil(result.evaluation?.position)
        XCTAssertEqual(result.stack, [Data([4, 1, 6, 2, 0, 7, 0, 0, 0, 0, 5, 0])])
        XCTAssertEqual(result.paper, Data("5\r\n".utf8))
        XCTAssertEqual(result.paperID, restored.paperID)
        XCTAssertEqual(result.paperText, "5")
        XCTAssertEqual(result.paperLines, 1)
        XCTAssertEqual(result.graphicsLines, 0)
        XCTAssertTrue(result.display?.text.contains("1: 5") == true)
        let rewind = try await client.call("restore", ["checkpoint": checkpoint])
        XCTAssertEqual(rewind.paper, Data())
        XCTAssertNotEqual(rewind.paperID, result.paperID)
        XCTAssertEqual(rewind.paperText, "")
        XCTAssertEqual(rewind.paperLines, 0)
        XCTAssertEqual(rewind.usage.keys, result.usage.keys)
        XCTAssertEqual(rewind.usage.paperBytes, result.usage.paperBytes)
        XCTAssertEqual(pair.nativeTrace, frontEdges)
        let after = try await pair.screen(background: false, containing: ["1: 7391"])
        XCTAssertEqual(after.identity?.id, source.identity?.id)
        XCTAssertEqual(after.stack, source.stack)
        XCTAssertEqual(after.paper, source.paper)
        try await pair.press(recall, background: false)
        _ = try await pair.screen(background: false, containing: ["1: 7391", "2: 7391"])
        XCTAssertEqual(pair.nativeTrace, pair.expectedNative)
    }

    @MainActor
    func testCancellationParksTheHeldKeyAndKeepsRecoveryPrivate() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let client = Client(pair.foreground)
        defer { client.agent.stop() }
        let first = try await client.call("start")
        let saved = try await client.call("save")
        let checkpoint = try XCTUnwrap(saved.checkpoint)
        let input = Task {
            try await client.call("run", ["segments": [
                ["gestures": [["key": "leftShift", "ms": 1_500], ["key": "soft6"]]]
            ]])
        }
        try await Task.sleep(for: .milliseconds(650))
        try await client.reject(.busy, "observe")
        input.cancel()
        do {
            _ = try await input.value
            XCTFail("A cancelled gesture must not publish a success receipt.")
        } catch is CancellationError {}
        let paused = try await client.call("observe")
        XCTAssertEqual(paused.outcome, "stopped")
        XCTAssertEqual(paused.stop, .interrupted)
        XCTAssertEqual(paused.usage.keys, 1)
        XCTAssertNil(paused.png)
        XCTAssertNil(paused.display)
        XCTAssertNil(paused.paper)
        XCTAssertNil(paused.stack)
        let recovered = try await client.call("restore", ["checkpoint": checkpoint])
        XCTAssertEqual(recovered.png, first.png)
        XCTAssertEqual(recovered.usage.keys, paused.usage.keys)
        client.agent.stop()
        try await client.reject(.wrongSession, "observe")
        XCTAssertTrue(pair.nativeTrace.isEmpty)
    }

    @MainActor
    func testOwnerContinuationCheckpointExpiryAndColdRestart() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let client = Client(pair.foreground)
        defer { client.agent.stop() }
        let initial = try await client.call("start")
        let again = try await client.call("start")
        XCTAssertEqual(initial.instance, again.instance)
        XCTAssertGreaterThan(again.sequence, initial.sequence)
        let oldest = try await client.call("save")
        let expired = try XCTUnwrap(oldest.checkpoint)
        for _ in 0..<6 { _ = try await client.call("save") }
        let saved = try await client.call("save")
        let first = try XCTUnwrap(saved.checkpoint)
        let changed = try await client.run(["soft6"])
        let secondSave = try await client.call("save")
        let second = try XCTUnwrap(secondSave.checkpoint)
        XCTAssertNotEqual(first, second)
        try await client.reject(.staleCheckpoint, "restore", ["checkpoint": expired])
        try await client.reject(.wrongSession, "observe", ["task": 2])
        client.task = 2
        let continued = try await client.call("start")
        XCTAssertEqual(continued.instance, initial.instance)
        XCTAssertEqual(continued.session, initial.session)
        XCTAssertEqual(continued.png, changed.png)
        XCTAssertEqual(continued.usage, SandboxUsage())
        let changedAgain = try await client.run(["soft6"])
        XCTAssertEqual(changedAgain.usage.keys, 1)
        let sameTask = try await client.call("start")
        XCTAssertEqual(sameTask.usage.keys, changedAgain.usage.keys)
        try await client.reject(.wrongSession, "start", ["task": 1])
        try await client.reject(.wrongSession, "close", ["task": 1])
        let restored = try await client.call("restore", ["checkpoint": first])
        XCTAssertEqual(restored.png, initial.png)
        XCTAssertEqual(restored.usage.keys, changedAgain.usage.keys)
        XCTAssertGreaterThan(restored.sequence, continued.sequence)
        try await client.reject(.staleCheckpoint, "restore", ["checkpoint": second])
        let restarted = try await client.call("restart")
        XCTAssertEqual(restarted.legends?.count, 51)
        XCTAssertNotEqual(restarted.instance, initial.instance)
        XCTAssertEqual(restarted.revision, 0)
        XCTAssertEqual(restarted.usage.keys, restored.usage.keys)
        try await client.reject(.staleCheckpoint, "restore", ["checkpoint": first])
        let prior = client.conversation
        client.conversation = UUID().uuidString.lowercased()
        client.task = 1
        let other = try await client.call("start")
        XCTAssertNotEqual(other.instance, restarted.instance)
        XCTAssertEqual(other.usage.keys, 0)
        try await client.reject(.wrongSession, "observe", ["conversation": prior])
        try await client.close()
        try await client.close()
        try await client.reject(.wrongSession, "observe")
        XCTAssertTrue(pair.nativeTrace.isEmpty)
    }
    #endif
}

private struct Reply: Codable {
    struct Display: Codable {
        let kind: SandboxDisplay.Kind
        let text: String
    }
    struct Evaluation: Codable {
        let position, depth: Int
        let body: String?
    }
    let evaluation: Evaluation?
    let algebraicValue: String?
    let role, conversation, instance, session, outcome: String
    let task, revision, sequence, requested, submitted: Int
    let confirmed: [[HP50gKey]]
    let edges: [SandboxMatrixEdge]
    let usage: SandboxUsage
    let display: Display?
    let checkpoint: String?
    let legends: [SandboxKeyLegend]?
    let png, paper: Data?
    let paperID, paperText: String?
    let paperLines, graphicsLines: Int?
    let stop: SandboxStop?
    let stack: [Data]?
}

@MainActor
private final class Client {
    let agent: SandboxAgent
    var conversation = UUID().uuidString.lowercased()
    var task = 1

    init(_ foreground: EmulatorSession, controlService: CalculatorControlService? = nil,
         executableURL: URL? = Bundle(for: SandboxAgentTests.self).bundleURL
        .deletingLastPathComponent().appendingPathComponent("Mac50g")) {
        agent = SandboxAgent(foreground: foreground, executableURL: executableURL, controlService: controlService)
    }

    func send(_ action: String, _ fields: [String: Any]) async throws -> Data {
        var body: [String: Any] = ["conversation": conversation, "task": task, "action": action]
        body.merge(fields) { _, new in new }
        return try await agent.respond(to: JSONSerialization.data(withJSONObject: body))
    }

    func close() async throws {
        let data = try await send("close", [:])
        XCTAssertEqual(data, Data("{}".utf8))
    }

    func call(_ action: String, _ fields: [String: Any] = [:]) async throws -> Reply {
        let data = try await send(action, fields)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let reply = try JSONDecoder().decode(Reply.self, from: data)
        // Detect extra top-level data against the decoded wire type, including
        // optional evidence that appears only on an actual program evaluation.
        let encoded = try JSONEncoder().encode(reply)
        let expected = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        XCTAssertEqual(Set(object.keys), Set(expected.keys))
        XCTAssertEqual(reply.conversation, conversation)
        XCTAssertEqual(reply.task, task)
        XCTAssertGreaterThan(reply.sequence, 0)
        if action != "start" && action != "restart" { XCTAssertNil(reply.legends) }
        return reply
    }

    func run(_ keys: [String], expecting: [String: Any]? = nil) async throws -> Reply {
        var segment: [String: Any] = ["gestures": keys.map { ["key": $0] }]
        segment["expecting"] = expecting
        return try await call("run", ["segments": [segment]])
    }

    func reject(_ reason: SandboxError, _ action: String, _ fields: [String: Any] = [:]) async throws {
        do {
            _ = try await send(action, fields)
            XCTFail("Unexpectedly accepted \(action).")
        } catch let error as SandboxError {
            XCTAssertEqual(error, reason, action)
        }
    }
}
