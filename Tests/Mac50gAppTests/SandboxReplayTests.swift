#if DEBUG
import Darwin
import Foundation
@testable import Mac50g
import Mac50gHost
import XCTest

@MainActor
final class SandboxReplayTests: XCTestCase {
    /// Independently replay a cold run's confirmed taps and chords through the graph frame.
    /// The later window probe is evaluator input and must never enter the model's history.
    func testReadWindowAfterRecordedGraph() async throws {
        try await replay(variable: "MAC50G_S7_PLOT_DIR", plot: true)
    }

    func testReadRecordedPrefixes() async throws {
        try await replay(variable: "MAC50G_S7_REPLAY_DIR", plot: false)
    }

    private func replay(variable: String, plot: Bool) async throws {
        let environment = ProcessInfo.processInfo.environment
        guard let path = environment[variable] else {
            throw XCTSkip("Set \(variable) to a private /tmp/m50plot-XXXXXXXX directory with gestures.json.")
        }
        let directory = URL(fileURLWithPath: path, isDirectory: true)
        let input = directory.appendingPathComponent("gestures.json")
        var info = stat()
        guard path.wholeMatch(of: #//(?:private/)?tmp/m50plot-[a-zA-Z0-9_-]{6,}/#) != nil,
              lstat(path, &info) == 0, info.st_uid == geteuid(), info.st_mode == (S_IFDIR | 0o700),
              try FileManager.default.contentsOfDirectory(atPath: path) == ["gestures.json"],
              lstat(input.path, &info) == 0, info.st_uid == geteuid(), info.st_mode & S_IFMT == S_IFREG,
              info.st_size <= 65_536 else { return XCTFail("Require a private replay directory.") }
        let keys = try JSONDecoder().decode([[[HP50gKey]]].self, from: Data(contentsOf: input))
        let batches = try keys.map { batch in
            let gestures: [SandboxGesture] = batch.map { $0.count == 1 ? .tap($0[0]) : .chord($0) }
            let segment = SandboxSegment(gestures: gestures)
            try SandboxSegment.validate([segment])
            return segment
        }

        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        // Exercise the bundled helper without starting the document UI or restoring user data.
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let bundled = root.appendingPathComponent("dist/Mac50g.app/Contents/MacOS/Mac50g")
        let sandbox = environment["MAC50G_S7_PACKAGE"] == "1"
            ? CalculatorSandbox(executableURL: bundled) : pair.sandbox
        defer { sandbox.stop() }
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let route = try await sandbox.start(for: owner, from: pair.foreground, access: .readWrite)
        var screen = try await sandbox.readScreen(on: route, timeout: .seconds(12), coldBoot: true)
        guard screen.display.kind == .prompt, screen.display.text.contains("Try To Recover Memory?") else {
            return XCTFail("The replay needs the initial HP 50g memory prompt.")
        }
        for (index, batch) in batches.enumerated() {
            let reply = try await sandbox.run([batch], on: route)
            guard reply.confirmed == batch.gestures, reply.edges == batch.gestures.flatMap(\.edges) else {
                return XCTFail("Replay diverged at batch \(index + 1).")
            }
            screen = try XCTUnwrap(reply.screen)
            if !plot {
                let prefix = directory.appendingPathComponent("step-\(index + 1)")
                try screen.png(scale: 4).write(to: prefix.appendingPathExtension("png"), options: .withoutOverwriting)
                try Data(screen.display.text.utf8).write(to: prefix.appendingPathExtension("txt"), options: .withoutOverwriting)
            }
        }
        XCTAssertTrue(pair.nativeTrace.isEmpty)
        guard plot else { return }
        guard screen.display.kind == .graph else { return XCTFail("The replay did not reach a graph.") }
        try screen.png(scale: 4).write(to: directory.appendingPathComponent("graph.png"), options: .withoutOverwriting)

        // Return through the equation form without editing it. The cold machine can still be in ALG mode.
        let exit = try await sandbox.run([
            .keys([.on], expecting: .init(kind: .graph)), .keys([.on], expecting: .init(kind: .form))
        ], on: route)
        let home = try XCTUnwrap(exit.screen?.display.kind)
        guard exit.outcome == .completed, home == .algebraic || home == .mainStack else {
            return XCTFail("The plot did not return through the equation form.")
        }
        let probe = try await sandbox.run([
            .init(gestures: [.chord([.leftShift, .soft2])], expecting: .init(kind: home, modifiers: 0))
        ], on: route)
        let window = try XCTUnwrap(probe.screen)
        guard probe.outcome == .completed, window.display.kind == .form,
              window.display.text.contains("H−View:"), window.display.text.contains("V−View:") else {
            return XCTFail("No readable plot window after the graph.")
        }
        try window.png(scale: 4).write(to: directory.appendingPathComponent("window.png"), options: .withoutOverwriting)
        try Data(window.display.text.utf8).write(to: directory.appendingPathComponent("window.txt"), options: .withoutOverwriting)
        XCTAssertTrue(pair.nativeTrace.isEmpty)
    }
}
#endif
