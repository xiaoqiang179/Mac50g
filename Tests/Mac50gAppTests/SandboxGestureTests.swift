import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

final class SandboxGestureTests: XCTestCase {
    func testRejectInvalidKeysDurationsAndReceiptsBeforeCountingAnyGesture() throws {
        let invalid: [SandboxGesture] = [
            .chord([]), .chord([.one]), .chord([.on, .on]), .chord([.one, .two, .three, .four]),
            .hold(.one, milliseconds: Int.min), .hold(.one, milliseconds: 49),
            .chord([.leftShift, .space], milliseconds: 1_501), .hold(.on, milliseconds: Int.max)
        ]
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let launch = SandboxLaunch(owner: owner, access: .readWrite, instanceID: UUID())
        let route = SandboxRoute(role: "sandbox", launch: launch, sessionID: UUID())
        for gesture in invalid {
            let request = SandboxRequest(route: route, action: .gesture(gesture))
            XCTAssertThrowsError(try request.validate(for: route)) {
                XCTAssertEqual($0 as? SandboxError, .invalidGesture)
            }
        }
        let readOnly = SandboxLaunch(owner: owner, access: .readOnly, instanceID: launch.instanceID)
        let denied = SandboxRoute(role: "sandbox", launch: readOnly, sessionID: UUID())
        let chord = SandboxGesture.chord([.leftShift, .space])
        XCTAssertThrowsError(try SandboxRequest(route: denied, action: .gesture(chord)).validate(for: denied)) {
            XCTAssertEqual($0 as? SandboxError, .accessDenied)
        }
        for key in HP50gKey.allCases {
            try SandboxGesture.hold(key, milliseconds: 50).validate()
            try SandboxGesture.hold(key, milliseconds: 1_500).validate()
        }
        let edges = chord.edges
        XCTAssertTrue(chord.accepts(edges, interrupted: false))
        XCTAssertFalse(chord.accepts([edges[0], edges[1], edges[3], edges[2]], interrupted: false))
        XCTAssertFalse(chord.accepts(Array(edges.dropLast()), interrupted: true))
        XCTAssertFalse(chord.accepts([edges[0], edges[1], edges[2], edges[2]], interrupted: true))
        XCTAssertTrue(chord.accepts([edges[0], edges[3]], interrupted: true))
    }

    #if DEBUG
    @MainActor
    func testPhysicalChordsProduceExactPiAndACancelledHoldReleasesBeforeRestore() async throws {
        let pair = try SandboxROMPair()
        defer { pair.stop() }
        let (route, front) = try await pair.prepareExperiment()
        let sandbox = pair.sandbox
        let checkpoint = try await sandbox.saveCheckpoint(on: route)
        let pid = sandbox.processIdentifier

        @discardableResult
        func play(_ gesture: SandboxGesture, _ label: String) async throws -> SandboxScreen {
            let receipt = try await sandbox.perform(.gesture(gesture), on: route)
            XCTAssertFalse(receipt.interrupted)
            XCTAssertFalse(receipt.keyboardPending)
            XCTAssertEqual(receipt.edges, gesture.edges)
            let frame = try await sandbox.readScreen(on: route)
            try frame.dumpExperiment(label)
            return frame
        }

        let approximate = try await play(.chord([.rightShift, .enter]), "approximate")
        XCTAssertTrue(approximate.display.text.contains("DEC R~"))
        let exact = try await play(.chord([.rightShift, .enter]), "exact")
        XCTAssertTrue(exact.display.text.contains("DEC R="))
        let pi = try await play(.chord([.leftShift, .space]), "pi")
        XCTAssertTrue(pi.display.text.contains("1: π"))
        // Algebraic object, ROM pointer 39AC7 (pi), SEMI. A rounded real must not pass.
        XCTAssertEqual(pi.stack, [Data([8,11,10,2,0, 7,12,10,9,3, 11,2,1,3,0])])
        let number = try await play(.hold(.two, milliseconds: 120), "two")
        XCTAssertEqual(number.display.kind, .entry)
        try await play(.tap(.divide), "half")
        let result = try await play(.tap(.sine), "sin")
        XCTAssertTrue(result.display.text.contains("1: 1"))
        XCTAssertEqual(result.stack, [Data([4,1,6,2,0, 7,0,0,0,0, 1,0])])
        XCTAssertEqual(result.presses - exact.presses, 5)

        let hold = SandboxGesture.hold(.leftShift, milliseconds: 1_500)
        let pending = Task { try await sandbox.perform(.gesture(hold), on: route) }
        try await Task.sleep(for: .milliseconds(200))
        do {
            _ = try await sandbox.perform(.tap(.one), on: route)
            XCTFail("A second input overtook a held key.")
        } catch SandboxError.busy {}
        pending.cancel()
        let reply = try await pending.value
        XCTAssertTrue(reply.interrupted && reply.paused)
        XCTAssertFalse(reply.keyboardPending)
        XCTAssertEqual(reply.edges, hold.edges)
        XCTAssertEqual(reply.readback.inputProgress?.presses, result.presses + 1)

        let restored = try await sandbox.restore(checkpoint, on: route)
        pair.route = restored.route
        XCTAssertEqual(sandbox.processIdentifier, pid)
        XCTAssertFalse(restored.keyboardPending)
        let fresh = try await sandbox.readScreen(on: restored.route)
        XCTAssertEqual(fresh.stack, [])
        XCTAssertEqual(fresh.display.modifiers, 0)
        try await pair.verifyForeground(front, label: "gestures")
    }
    #endif
}

#if DEBUG
extension SandboxROMPair {
    func prepareExperiment() async throws -> (SandboxRoute, CalculatorReadback) {
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let current = try await sandbox.start(for: owner, from: foreground, access: .readWrite)
        route = current
        try await boot(mirrored: true)
        try await press([.seven, .three, .enter], background: false)
        let baseline = try await screen(background: false, containing: ["DEC R=", "1: 73"])
        let home = try await sandbox.readScreen(on: current)
        XCTAssertEqual(home.stack, [])
        XCTAssertEqual(home.display.modifiers, 0)
        return (current, baseline)
    }

    func verifyForeground(_ baseline: CalculatorReadback, label: String) async throws {
        let actual = try await screen(background: false, containing: ["DEC R=", "1: 73"])
        XCTAssertEqual(actual.identity?.id, baseline.identity?.id)
        XCTAssertEqual(actual.pixels, baseline.pixels)
        XCTAssertEqual(actual.stack, baseline.stack)
        XCTAssertEqual(actual.modifiers, baseline.modifiers)
        XCTAssertEqual(actual.paper, baseline.paper)
        XCTAssertEqual(actual.inputProgress?.presses, baseline.inputProgress?.presses)
        XCTAssertEqual(actual.status?.keyboardPending, false)
        XCTAssertEqual(nativeTrace, expectedNative)
        for (tag, sample) in [("before", baseline), ("after", actual)] {
            let pixels = try XCTUnwrap(sample.pixels)
            try SandboxScreen.dumpExperiment(label + "-foreground-" + tag, pixels: pixels)
        }
    }
}

extension SandboxScreen {
    func dumpExperiment(_ label: String) throws {
        try Self.dumpExperiment(label, pixels: pixels)
    }

    static func dumpExperiment(_ label: String, pixels: [UInt8]) throws {
        guard let path = ProcessInfo.processInfo.environment["MAC50G_SANDBOX_DUMPS"], path.hasPrefix("/") else { return }
        let dir = URL(fileURLWithPath: path, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try LCDImageRenderer.pngData(pixels: pixels, width: 131, height: 80, scale: 4)
            .write(to: dir.appendingPathComponent("s4-" + label + ".png"), options: .atomic)
    }
}
#endif
