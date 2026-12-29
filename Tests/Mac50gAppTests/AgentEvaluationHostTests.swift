#if DEBUG
import Darwin
import Emu48LegacyCore
import Foundation
import Mac50gHost
import Testing
@testable import Mac50g

/// Run only from the evaluation script. Each problem gets one process and shares a temporary calculator across turns.
@MainActor
struct AgentEvaluationHostTests {
    @Test(.enabled(if: ProcessInfo.processInfo.environment["MAC50G_EVAL_DIR"] != nil))
    func serveIsolatedCalculator() async throws {
        let environment = ProcessInfo.processInfo.environment
        let directory = try #require(environment["MAC50G_EVAL_DIR"])

        // start(at:) unlinks first. Require a new, empty, private directory under /tmp owned by the current user.
        let socket = directory + "/control.sock"
        let files = FileManager.default
        var original = stat()
        try #require(directory.wholeMatch(of: #//(?:private/)?tmp/m50e-[a-zA-Z0-9_-]{6,}/#) != nil)
        try #require(lstat(directory, &original) == 0)
        try #require(original.st_uid == geteuid())
        try #require(original.st_mode == (S_IFDIR | 0o700))
        try #require(socket.utf8.count < MemoryLayout.size(ofValue: sockaddr_un().sun_path))
        let contents = try files.contentsOfDirectory(atPath: directory)
        try #require(contents.isEmpty)

        let rom = try #require(environment["HP50G_ROM"])
        try #require(rom.hasPrefix("/"))
        let descriptor = open(directory + "/keys.jsonl", O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        try #require(descriptor >= 0)
        let log = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        let names = Dictionary(uniqueKeysWithValues: HP50gKey.allCases.flatMap { key in
            KeyboardMatrixKey.targets(for: key).map { ($0, key.rawValue) }
        })
        let packed = try EmulatorSession.prepareROM(at: URL(fileURLWithPath: rom), model: HPEmu48LegacyModel50g)
        let session = try EmulatorSession.headless(rom: packed)
        defer {
            session.stop()
            session.setMatrixObserver(nil)
            try? log.close()
        }
        session.setMatrixObserver { edge in
            guard let name = names[edge.key] else {
                Issue.record("The evaluation received an unknown keyboard matrix position.")
                return
            }
            let line = "{\"key\":\"\(name)\",\"down\":\(edge.pressed)}\n"
            do {
                try log.write(contentsOf: Data(line.utf8))
            } catch {
                Issue.record(error)
            }
        }
        let executable = Bundle(for: SandboxAgentTests.self).bundleURL
            .deletingLastPathComponent().appendingPathComponent("Mac50g")
        let service = CalculatorControlService(handler: CalculatorControlHandler(host: session, previewExecutable: executable))
        session.start { _ in }
        try service.start(at: socket)
        defer { service.stop() }

        let deadline = ContinuousClock.now + .seconds(900)
        while ContinuousClock.now < deadline {
            var current = stat()
            guard lstat(directory, &current) == 0, current.st_dev == original.st_dev,
                  current.st_ino == original.st_ino else {
                service.socketPath = nil // Leave any replacement directory untouched during cleanup.
                return
            }
            if files.fileExists(atPath: directory + "/stop") { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        Issue.record("Timed out waiting for the isolated evaluation host to receive a stop signal.")
    }
}
#endif
