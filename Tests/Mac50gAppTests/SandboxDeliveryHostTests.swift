#if DEBUG
import Darwin
import Foundation
@testable import Mac50g
@testable import Mac50gAIAssistant
import Mac50gHost
import XCTest

extension SandboxDocumentTests {
    /// The private peer owns only this test socket and temporary document chooser.
    func testHandoffThroughWebAndTwoIsolatedROMs() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let directory = env["MAC50G_HANDOFF_EVAL_DIR"] else {
            throw XCTSkip("Set MAC50G_HANDOFF_EVAL_DIR to a new private /tmp/m50h-XXXXXX directory.")
        }
        let files = FileManager.default
        var info = stat()
        guard directory.wholeMatch(of: #//(?:private/)?tmp/m50h-[a-zA-Z0-9_-]{6,}/#) != nil,
              lstat(directory, &info) == 0, info.st_uid == geteuid(), info.st_mode == (S_IFDIR | 0o700),
              try files.contentsOfDirectory(atPath: directory).isEmpty, mkdir(directory + "/logs", 0o700) == 0 else {
            return XCTFail("Require an empty, private handoff evaluation directory.")
        }
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let node = try XCTUnwrap(env["MAC50G_NODE"])
        let rom = try XCTUnwrap(env["HP50G_ROM"])
        guard node.hasPrefix("/"), rom.hasPrefix("/"), files.isExecutableFile(atPath: node) else {
            return XCTFail("Use an absolute Node executable and HP 50g ROM path.")
        }
        try await isolated(rom: URL(fileURLWithPath: rom)) { f in
            f.dialogs.decision = .save
            f.dialogs.original = f.source
            let originalID = try XCTUnwrap(f.documents.current?.id)
            let original = f.controller.session
            // The evaluation baseline is 1×, independent of application preferences.
            original.setSpeedMultiplier(1.0)
            original.setAudioEnabled(false)
            let descriptor = open(directory + "/edges.txt", O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
            guard descriptor >= 0 else { return XCTFail("Cannot create the matrix trace.") }
            let trace = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
            defer { original.setMatrixObserver(nil); try? trace.close() }
            let names = Dictionary(uniqueKeysWithValues: HP50gKey.allCases.flatMap { key in
                KeyboardMatrixKey.targets(for: key).map { ($0, key.rawValue) }
            })
            original.setMatrixObserver { edge in
                let line = (edge.pressed ? "+" : "-") + (names[edge.key] ?? "?") + "\n"
                do { try trace.write(contentsOf: Data(line.utf8)) }
                catch { XCTFail("Cannot record the foreground input.") }
            }
            let service = CalculatorControlService(handler: CalculatorControlHandler(host: original))
            try service.start(at: directory + "/control.sock")
            f.documents.reserveControl = service.reserveDocumentSwitch
            defer { service.stop(retiring: true) }
            let products = Bundle(for: Self.self).bundleURL.deletingLastPathComponent()
            let agent = SandboxAgent(foreground: original, executableURL: products.appendingPathComponent("Mac50g"),
                                     documents: f.documents)
            let peer = Process()
            peer.executableURL = URL(fileURLWithPath: node)
            peer.currentDirectoryURL = root
            peer.arguments = [root.appendingPathComponent("tools/evals/handoff-peer.mjs").path]
            peer.environment = ["MAC50G_HANDOFF_EVAL_DIR": directory, "MAC50G_AGENT_LOG_DIR": directory + "/logs"]
            let link = try AgentSandboxLink(device: agent, process: peer)
            defer {
                link.stop()
                if peer.isRunning { kill(peer.processIdentifier, SIGKILL); peer.waitUntilExit() }
            }
            var drained = false
            f.controller.willReplaceCalculator = {
                XCTAssertTrue(f.documents.activatingSandbox)
                service.stop(retiring: true)
            }
            f.controller.didReplaceCalculator = { success in
                XCTAssertTrue(success && f.documents.activatingSandbox)
                link.retireAfterReply { drained = true }
            }
            defer { f.controller.willReplaceCalculator = nil; f.controller.didReplaceCalculator = nil }
            let input = try XCTUnwrap(peer.standardInput as? FileHandle)
            do {
                defer { try? input.close() }
                try peer.run()
            }
            let deadline = ContinuousClock.now + .seconds(300)
            var slowed = false
            while peer.isRunning {
                guard ContinuousClock.now < deadline else { return XCTFail("Handoff peer timed out.") }
                if !slowed && files.fileExists(atPath: directory + "/slow.request") {
                    original.setSpeedMultiplier(0.1)
                    slowed = true
                    try Data().write(to: URL(fileURLWithPath: directory + "/slow.ready"), options: .withoutOverwriting)
                }
                try await Task.sleep(for: .milliseconds(50))
            }
            guard peer.terminationStatus == 0 else {
                if let pixels = f.controller.session.copyLCDPixels() {
                    try LCDImageRenderer.pngData(pixels: pixels, width: 131, height: 80, scale: 4)
                        .write(to: URL(fileURLWithPath: directory + "/failed.png"), options: .withoutOverwriting)
                }
                return XCTFail("Handoff peer failed. Check its isolated trace.")
            }
            // Process exit and EOF notification arrive on different queues. Require the link to
            // finish well before its five-second watchdog, whichever callback arrives first.
            let eofDeadline = ContinuousClock.now + .seconds(2)
            while !drained && ContinuousClock.now < eofDeadline {
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTAssertTrue(drained)
            XCTAssertTrue(slowed)
            XCTAssertTrue(f.dialogs.errors.isEmpty)
            XCTAssertNil(agent.processIdentifier)
            XCTAssertNil(service.socketPath)
            XCTAssertNotEqual(f.documents.current?.id, originalID)
            XCTAssertEqual(f.documents.current?.url, f.target)
            let independent = try CalculatorDocument.read(from: f.target)
            let saved = try CalculatorDocument.read(from: f.source)
            XCTAssertEqual(saved.id, originalID)
            XCTAssertNotEqual(saved.id, independent.id)
            f.controller.willReplaceCalculator = nil
            f.controller.didReplaceCalculator = nil
            f.dialogs.decision = .discard
            for (stage, levels) in [("opened", ["1: 42"]), ("original", ["1: 21", "2: 73"]), ("reopened", ["1: 42"])] {
                if stage != "opened" { try f.documents.openDocument(at: stage == "original" ? f.source : f.target) }
                let sample = f.controller.session.copyCalculatorReadback()
                let pixels = try XCTUnwrap(sample.pixels)
                let lcd = HP50gLCDRecognition.recognize(pixels: pixels)
                for level in levels { XCTAssertTrue(lcd.text.contains(level), lcd.text) }
                guard case .captured(_, let paper) = sample.paper else { return XCTFail("Missing local paper.") }
                XCTAssertTrue(paper.isEmpty)
                try LCDImageRenderer.pngData(pixels: pixels, width: 131, height: 80, scale: 4)
                    .write(to: URL(fileURLWithPath: directory + "/document-" + stage + ".png"), options: .withoutOverwriting)
            }
        }
    }
}
#endif
