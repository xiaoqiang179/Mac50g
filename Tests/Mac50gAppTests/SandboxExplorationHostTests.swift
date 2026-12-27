#if DEBUG
import AppKit
import Darwin
import Foundation
@testable import Mac50g
@testable import Mac50gAIAssistant
import Mac50gHost
import Testing

/// Connect the fixed evaluation peer to the production sandbox transport, without an app or foreground socket.
@MainActor
struct SandboxExplorationHostTests {
    @Test(.enabled(if: ProcessInfo.processInfo.environment["MAC50G_SANDBOX_EVAL_DIR"]?.isEmpty == false))
    func runSandboxPeer() async throws {
        let environment = ProcessInfo.processInfo.environment
        let directory = try #require(environment["MAC50G_SANDBOX_EVAL_DIR"])
        let mode = environment["MAC50G_SANDBOX_EVAL_MODE"] ?? "offline"
        try #require(["offline", "live", "series"].contains(mode))
        try #require(environment["HP50G_ROM"]?.hasPrefix("/") == true)
        try #require(directory.wholeMatch(of: #//(?:private/)?tmp/m50s-[a-zA-Z0-9_-]{6,}/#) != nil)
        try Self.requirePrivateDirectory(directory)

        let files = FileManager.default
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let file = mode == "series" ? "s7-live.mjs" : "sandbox-peer.mjs"
        let script = root.appendingPathComponent("tools/evals/" + file)
        try #require(files.isReadableFile(atPath: script.path))
        let defaults = (environment["PATH"] ?? "").split(separator: ":").map { $0 + "/node" }
            + ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
        let candidates = environment["MAC50G_NODE"].map { [$0] } ?? defaults
        let node = try #require(candidates.first { $0.hasPrefix("/") && files.isExecutableFile(atPath: $0) })
        let logs = directory + "/logs"
        try #require(mkdir(logs, 0o700) == 0 || errno == EEXIST)
        try Self.requirePrivateDirectory(logs)

        let pair = try SandboxROMPair(headless: true)
        defer { pair.stop() }
        try await pair.boot(mirrored: false)
        let store: [HP50gKey] = [.seven, .three, .nine, .one, .enter, .quote, .alpha, .soft1, .enter, .store]
        let recall: [HP50gKey] = [.alpha, .soft1, .enter]
        let printTop: [HP50gKey] = [.alpha, .symbolic, .alpha, .squareRoot, .one, .enter]
        try await pair.press(store + recall + printTop, background: false)
        let prepared = try await pair.screen(background: false, containing: ["{HOME}", "1: 7391"])

        // Grant a local copy to a different owner and verify that the private object really exists there.
        // Neither its machine image nor the approval may reach the separate model-facing adapter.
        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let control = CalculatorControlHandler(host: pair.foreground)
        let approval = pair.sandbox.approveCopy(for: owner, sessionID: try #require(prepared.identity?.id),
                                               through: control)
        let local = try await pair.sandbox.start(for: owner, from: pair.foreground, access: .readWrite, copy: approval)
        let copy = try await pair.sandbox.readScreen(on: local)
        try #require(copy.pixels == prepared.pixels && copy.display.text.contains("1: 7391"))
        try #require(copy.capturedPaper?.data.isEmpty == true)
        pair.sandbox.stop()

        // Freeze the foreground clock so a slow provider cannot trigger automatic power-off.
        let foreground = pair.foreground
        foreground.stop()
        let before = foreground.copyCalculatorReadback()
        let identity = try #require(before.identity)
        try #require(identity.model == "HP50g" && identity.rom == "2.15")
        try #require(before.pixels != nil && before.status?.keyboardPending == false)
        try #require(foreground.sandboxKeyboardReleased)
        try #require(before.stack == .captured([Data([4, 1, 6, 2, 0, 10, 0, 0, 0, 0, 1, 9, 3, 7, 0])]))
        guard case let .captured(_, paper) = before.paper else {
            Issue.record("Missing foreground paper.")
            return
        }
        try #require(paper == Data("7391\r\n".utf8))
        let edges = pair.nativeTrace
        try #require(edges == pair.expectedNative)

        let products = Bundle(for: SandboxConcurrencyTests.self).bundleURL.deletingLastPathComponent()
        let agent = SandboxAgent(foreground: foreground, executableURL: products.appendingPathComponent("Mac50g"))
        let peer = Process()
        peer.executableURL = URL(fileURLWithPath: node)
        peer.arguments = [script.path]
        peer.currentDirectoryURL = root
        // Keep model credentials, app settings and real control endpoints out of this process tree.
        peer.environment = ["MAC50G_SANDBOX_EVAL_MODE": mode, "MAC50G_SANDBOX_EVAL_DIR": directory,
                            "MAC50G_AGENT_LOG_DIR": logs]
        if mode == "series" {
            // Share only a closed task identifier. Expected answers and audit decisions stay outside the peer.
            let trial = try #require(environment["MAC50G_S7_TRIAL"])
            try #require(trial.wholeMatch(of: #/[a-z]+-[1-3]/#) != nil)
            peer.environment?["MAC50G_S7_TRIAL"] = trial
        }
        let link = try AgentSandboxLink(device: agent, process: peer)
        defer {
            link.stop()
            if peer.isRunning {
                kill(peer.processIdentifier, SIGKILL)
                peer.waitUntilExit()
            }
        }
        let client = try #require(peer.standardInput as? FileHandle)
        // Watch the actual growing trace, including the interval before the peer has written run_end.
        // A reused evaluation directory may contain unrelated runs. Never follow another session.
        let watch = try mode == "offline" && files.contentsOfDirectory(atPath: logs).isEmpty
        let preview = watch ? try Self.openPreview(logs) : nil
        defer { preview?.browser.stop(); preview?.close() }
        var followed = Set<Int>()
        do {
            // Only Node retains the client side after launch, so disconnect reaches the native reader.
            defer { try? client.close() }
            try peer.run()
        }
        var helpers = Set<pid_t>()
        let deadline = ContinuousClock.now + .seconds(900)
        while peer.isRunning {
            try #require(ContinuousClock.now < deadline, "Sandbox evaluation exceeded 900 seconds.")
            if let pid = agent.processIdentifier { helpers.insert(pid) }
            if let browser = preview?.browser, let run = browser.timeline.run, !run.end["status"].exists,
               let selected = browser.timeline.selected, selected.id == run.sandbox.latest,
               selected.isSandbox, selected.record["image"].exists, browser.inspector.text.string.contains("\u{fffc}") {
                followed.insert(selected.id)
            }
            try await Task.sleep(for: .milliseconds(25))
        }
        link.stop()
        #expect(peer.terminationReason == .exit && peer.terminationStatus == 0)
        #expect(!helpers.isEmpty, "The peer did not exercise a sandbox helper.")
        #expect(agent.processIdentifier == nil)
        for pid in helpers {
            #expect(kill(pid, 0) == -1 && errno == ESRCH, "Sandbox helper \(pid) is still present.")
        }

        let after = foreground.copyCalculatorReadback()
        #expect(after.identity?.id == identity.id)
        #expect(after.identity?.model == identity.model)
        #expect(after.identity?.rom == identity.rom)
        #expect(after.status == before.status)
        #expect(after.pixels == before.pixels)
        #expect(after.stack == before.stack)
        #expect(after.paper == before.paper)
        #expect(after.inputProgress?.presses == before.inputProgress?.presses)
        #expect(foreground.sandboxKeyboardReleased)
        #expect(pair.nativeTrace == edges)
        if let browser = preview?.browser {
            #expect(followed.count >= 2)
            for _ in 0..<200 where browser.timeline.run?.end["status"].exists != true {
                try await Task.sleep(for: .milliseconds(25))
            }
            let run = try #require(browser.timeline.run)
            let selected = try #require(browser.timeline.selected)
            #expect(run.status == "verified" && run.keyCount == 0 && run.damaged == 0)
            #expect(run.events.contains { $0.isSandbox && $0.label == "manual" })
            #expect(run.events.contains { $0.record["outcome"].text == "romError" && run.sandbox.discarded($0) })
            #expect(browser.inspector.followsSandbox && selected.id == run.sandbox.latest)
            #expect(selected.record["display"]["text"].text?.contains("1: 21") == true)
            #expect(selected.record["printer"]["text"].text == "21")
            #expect(browser.inspector.text.string.contains("\u{fffc}"))
        }
    }

    private static func openPreview(_ path: String) throws -> AgentDebuggerWindowController {
        _ = NSApplication.shared
        let store = TraceStore(directory: URL(fileURLWithPath: path, isDirectory: true))
        let controller = AgentDebuggerWindowController(store: store)
        let browser = controller.browser
        browser.start(runID: nil)
        let tabs = browser.inspector.tabs
        tabs.selectedSegment = 4
        try #require(tabs.sendAction(tabs.action, to: tabs.target))
        return controller
    }

    private static func requirePrivateDirectory(_ path: String) throws {
        var info = stat()
        try #require(lstat(path, &info) == 0)
        try #require(info.st_uid == geteuid() && info.st_mode == (S_IFDIR | 0o700))
    }
}
#endif
