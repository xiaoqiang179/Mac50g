import AppKit
import Emu48LegacyCore
import Mac50gHost
import XCTest
@testable import Mac50g

@MainActor
final class SandboxDocumentTests: XCTestCase {
    private final class Dialogs: CalculatorDocumentDialogs {
        var target: URL?
        var original: URL?
        var decision: Leave = .cancel
        var autoSave = false
        var onLeave: (() -> Void)?
        var prompts = 0
        var errors: [Error] = []

        override var automaticallySave: Bool { autoSave }
        override func sandboxDestination() -> URL? { target }
        override func saveDestination(name: String, previous: URL?) -> URL? { original }
        override func beforeLeaving(name: String) -> Leave {
            prompts += 1
            onLeave?()
            return decision
        }
        override func report(_ error: Error) { errors.append(error) }
    }

    private struct Fixture {
        let root: URL
        let controller: CalculatorWindowController
        let documents: CalculatorDocumentCoordinator
        let dialogs: Dialogs
        let files: InMemoryRecentROMs
        let transfer: CalculatorDocument
        var target: URL { root.appendingPathComponent("Sandbox.mac50g") }
        var source: URL { root.appendingPathComponent("Original.mac50g") }
    }

    private func isolated(rom: URL? = nil, _ body: @MainActor (Fixture) async throws -> Void) async throws {
        _ = NSApplication.shared
        let domain = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent(domain, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer {
            defaults.removePersistentDomain(forName: domain)
            try? FileManager.default.removeItem(at: root)
        }
        let path = rom ?? root.appendingPathComponent("test-rom")
        if rom == nil {
            var image = Data(count: 2 * 1024 * 1024)
            image[0..<8] = Data([0xe6, 1, 0x80, 0x10, 8, 3, 1, 0])
            image[15...18] = Data([0x80, 0xae, 0x12, 0])
            image[0x3a069..<0x3a06f] = Data("HP49-C".utf8)
            image[0x3a077..<0x3a085] = Data("Revision #9.99".utf8)
            try image.write(to: path)
        }
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                      applicationSupport: root, documentMode: true)
        let controller = CalculatorWindowController(session: session, restoreLayout: false)
        defer { controller.session.stop(); controller.close() }
        let dialogs = Dialogs()
        let files = InMemoryRecentROMs()
        let documents = CalculatorDocumentCoordinator(controller: controller, recent: RecentCalculatorMenu(files: files),
                                                      dialogs: dialogs, defaults: defaults, applicationSupport: root)
        try documents.create(from: path)
        if rom == nil { controller.session.stop() }
        let current = try XCTUnwrap(documents.current)
        var bytes = try controller.session.captureDocumentSnapshot()
        // A distinct RAM byte identifies the incoming machine, independent of host clock seeding.
        bytes[bytes.count - 1] ^= 0x5a
        let transfer = CalculatorDocument(id: UUID(), model: current.model, rom: current.rom, snapshot: bytes)
        let fixture = Fixture(root: root, controller: controller, documents: documents, dialogs: dialogs,
                              files: files, transfer: transfer)
        dialogs.target = fixture.target
        try await body(fixture)
    }

    func testCancelledPanelAndExistingOrLinkedDestinationsDoNotConsumeTheSandbox() async throws {
        try await isolated { f in
            try f.documents.save(to: f.source)
            let before = try Data(contentsOf: f.source)
            let file = f.root.appendingPathComponent("other.mac50g")
            try before.write(to: file)
            let link = f.root.appendingPathComponent("link.mac50g")
            try FileManager.default.createSymbolicLink(at: link, withDestinationURL: f.target)
            let missing = f.root.appendingPathComponent("missing/result.mac50g")
            for url in [nil, f.source, file, link, missing, f.root.appendingPathComponent("wrong.txt")] {
                f.dialogs.target = url
                let opened = await f.documents.openSandbox {
                    XCTFail("A rejected destination must not consume the helper.")
                    return f.transfer
                }
                XCTAssertFalse(opened)
                XCTAssertFalse(f.documents.busy)
            }
            XCTAssertEqual(f.dialogs.prompts, 0)
            XCTAssertEqual(f.dialogs.errors.count, 5)
            XCTAssertEqual(try Data(contentsOf: f.source), before)
            XCTAssertEqual(try Data(contentsOf: file), before)
            XCTAssertFalse(FileManager.default.fileExists(atPath: f.target.path))
            XCTAssertEqual(f.files.recentDocumentURLs, [f.source])
        }
    }

    func testCaptureFailuresCancellationAndCompetingFileCreationPreserveUntitledWork() async throws {
        try await isolated { f in
            let original = f.controller.session
            let current = try XCTUnwrap(f.documents.current)
            let saved = try original.captureDocumentSnapshot()
            let failed = await f.documents.openSandbox { throw SandboxError.wrongSession }
            XCTAssertFalse(failed)
            let duplicate = await f.documents.openSandbox {
                try current.capture(in: original, id: current.id)
            }
            XCTAssertFalse(duplicate)
            let cancelled = await Task { @MainActor in
                await f.documents.openSandbox {
                    withUnsafeCurrentTask { $0?.cancel() }
                    return f.transfer
                }
            }.value
            XCTAssertFalse(cancelled)
            XCTAssertFalse(FileManager.default.fileExists(atPath: f.target.path))
            let other = Data("created while the helper was stopping".utf8)
            let raced = await f.documents.openSandbox {
                XCTAssertTrue(f.documents.busy)
                XCTAssertFalse(f.documents.prepareToTerminate())
                try other.write(to: f.target, options: .withoutOverwriting)
                return f.transfer
            }
            XCTAssertFalse(raced)
            XCTAssertEqual(try Data(contentsOf: f.target), other)
            XCTAssertFalse(try FileManager.default.contentsOfDirectory(atPath: f.root.path).contains { $0.hasSuffix(".tmp") })
            XCTAssertEqual(f.dialogs.errors.count, 3)
            XCTAssertEqual(f.dialogs.prompts, 0)
            XCTAssertTrue(f.controller.session === original)
            XCTAssertEqual(try original.captureDocumentSnapshot(), saved)
            XCTAssertEqual(f.documents.current?.id, current.id)
            XCTAssertNil(f.documents.current?.url)
        }
    }

    func testOldSavePanelCannotOverwriteTheVerifiedDocumentThroughAnyAlias() async throws {
        try await isolated { f in
            let original = f.controller.session
            let bytes = try original.captureDocumentSnapshot()
            f.dialogs.decision = .save
            for kind in ["same", "symbolic", "hard"] {
                let output = f.root.appendingPathComponent(kind + ".mac50g")
                let alias = f.root.appendingPathComponent(kind + "-alias.mac50g")
                f.dialogs.target = output
                f.dialogs.original = kind == "same" ? output : alias
                f.dialogs.onLeave = {
                    // The file must already be complete and independently readable before the old save prompt.
                    do {
                        XCTAssertEqual(try CalculatorDocument.read(from: output), f.transfer)
                        if kind == "symbolic" { try FileManager.default.createSymbolicLink(at: alias, withDestinationURL: output) }
                        if kind == "hard" { try FileManager.default.linkItem(at: output, to: alias) }
                    } catch { XCTFail(error.localizedDescription) }
                }
                let opened = await f.documents.openSandbox { f.transfer }
                XCTAssertFalse(opened)
                XCTAssertEqual(try CalculatorDocument.read(from: output), f.transfer)
            }
            f.dialogs.onLeave = nil
            XCTAssertEqual(f.dialogs.errors.count, 3)
            XCTAssertEqual(f.dialogs.prompts, 3)
            XCTAssertTrue(f.controller.session === original)
            XCTAssertEqual(try original.captureDocumentSnapshot().last, bytes.last)
            XCTAssertNil(f.documents.current?.url)
            XCTAssertTrue(f.files.recentDocumentURLs.isEmpty)
        }
    }

    func testLaterCancellationOrReplacementKeepsTheCurrentSessionAndItsRecoveryCopy() async throws {
        try await isolated { f in
            let original = f.controller.session
            let current = try XCTUnwrap(f.documents.current)
            try f.documents.checkpoint()
            let recovery = f.root.appendingPathComponent("Mac50g/Recovery")
            let file = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: recovery, includingPropertiesForKeys: nil).first)
            let saved = try Data(contentsOf: file)
            let declined = await f.documents.openSandbox { f.transfer }
            XCTAssertFalse(declined)
            XCTAssertEqual(try CalculatorDocument.read(from: f.target), f.transfer)
            f.dialogs.target = f.root.appendingPathComponent("cancel.mac50g")
            f.dialogs.decision = .discard
            f.dialogs.onLeave = { withUnsafeCurrentTask { $0?.cancel() } }
            let cancelled = await Task { @MainActor in await f.documents.openSandbox { f.transfer } }.value
            XCTAssertFalse(cancelled)
            XCTAssertTrue(f.dialogs.errors.isEmpty)
            let replaced = f.root.appendingPathComponent("replaced.mac50g")
            f.dialogs.target = replaced
            f.dialogs.onLeave = { try? Data("replacement".utf8).write(to: replaced, options: .atomic) }
            let switched = await f.documents.openSandbox { f.transfer }
            XCTAssertFalse(switched)
            XCTAssertEqual(f.dialogs.errors.count, 1)
            XCTAssertEqual(f.dialogs.prompts, 3)
            XCTAssertTrue(f.controller.session === original)
            XCTAssertEqual(f.documents.current?.id, current.id)
            XCTAssertNil(f.documents.current?.url)
            XCTAssertEqual(try Data(contentsOf: file), saved)
        }
    }

    func testCoreRejectionRollsBackToTheOriginalUnsavedCalculator() async throws {
        try await isolated { f in
            let original = f.controller.session
            let bytes = try original.captureDocumentSnapshot()
            let id = f.documents.current?.id
            f.dialogs.decision = .discard
            var invalid = f.transfer.snapshot
            // The v3 CORE payload starts with the PC. An out-of-range address fails only at core restoration.
            invalid[60..<64] = Data(repeating: 0xff, count: 4)
            let opened = await f.documents.openSandbox {
                CalculatorDocument(id: UUID(), model: f.transfer.model, rom: f.transfer.rom, snapshot: invalid)
            }
            XCTAssertFalse(opened)
            guard case EmulatorSession.ReplacementError.invalidSavedState = try XCTUnwrap(f.dialogs.errors.first)
            else { return XCTFail("Expected the replacement core to reject the invalid PC.") }
            XCTAssertTrue(f.controller.session === original)
            XCTAssertEqual(f.documents.current?.id, id)
            XCTAssertNil(f.documents.current?.url)
            XCTAssertEqual(try original.captureDocumentSnapshot().last, bytes.last)
            XCTAssertTrue(f.files.recentDocumentURLs.isEmpty)
        }
    }

    func testFailedAutosaveKeepsExternallyChangedFileAndActiveMachine() async throws {
        try await isolated { f in
            try f.documents.save(to: f.source)
            let original = f.controller.session
            let before = try original.captureDocumentSnapshot()
            let external = Data("external edit".utf8)
            try external.write(to: f.source, options: .atomic)
            f.dialogs.autoSave = true
            let opened = await f.documents.openSandbox { f.transfer }
            XCTAssertFalse(opened)
            XCTAssertEqual(f.dialogs.prompts, 0)
            XCTAssertEqual(f.dialogs.errors.count, 1)
            XCTAssertTrue(f.controller.session === original)
            XCTAssertEqual(f.documents.current?.url, f.source)
            XCTAssertEqual(try original.captureDocumentSnapshot().last, before.last)
            XCTAssertEqual(try Data(contentsOf: f.source), external)
            XCTAssertEqual(try CalculatorDocument.read(from: f.target), f.transfer)
        }
    }

    func testAutosaveRejectsRedirectedOriginalAndAllowsExplicitSaveAs() async throws {
        try await isolated { f in
            try f.documents.save(to: f.source)
            let session = f.controller.session
            let original = try CalculatorDocument.read(from: f.source)
            let moved = f.root.appendingPathComponent("Moved.mac50g")
            let other = f.root.appendingPathComponent("Unrelated.mac50g")
            let untouched = Data("another file".utf8)
            try untouched.write(to: other)
            f.dialogs.autoSave = true
            let opened = await f.documents.openSandbox {
                // The old document's name can change while the helper is freezing its machine.
                try FileManager.default.moveItem(at: f.source, to: moved)
                try FileManager.default.createSymbolicLink(at: f.source, withDestinationURL: other)
                return f.transfer
            }
            XCTAssertFalse(opened)
            XCTAssertEqual(try Data(contentsOf: other), untouched)
            XCTAssertEqual(try CalculatorDocument.read(from: moved), original)
            XCTAssertEqual(try CalculatorDocument.read(from: f.target), f.transfer)
            XCTAssertTrue(f.controller.session === session)
            XCTAssertEqual(f.documents.current?.id, original.id)
            XCTAssertEqual(f.documents.current?.url, f.source)
            guard case CalculatorDocumentCoordinator.DocumentIssue.fileChanged = try XCTUnwrap(f.dialogs.errors.first)
            else { return XCTFail("Expected a redirected original to block autosave.") }

            let copy = f.root.appendingPathComponent("Copy.mac50g")
            f.dialogs.original = copy
            f.documents.save(as: true)
            XCTAssertEqual(f.dialogs.errors.count, 1)
            XCTAssertEqual(f.documents.current?.url, copy)
            let saved = try CalculatorDocument.read(from: copy)
            XCTAssertNotEqual(saved.id, original.id)
            XCTAssertEqual(saved.snapshot, original.snapshot)
            XCTAssertEqual(try Data(contentsOf: other), untouched)
        }
    }

    func testSavingOriginalThenSwitchingAndReopeningKeepsDistinctIdentitiesAndRAM() async throws {
        try await isolated { f in
            let original = f.controller.session
            let id = f.documents.current?.id
            let old = try original.captureDocumentSnapshot().last
            f.dialogs.decision = .save
            f.dialogs.original = f.source
            let opened = await f.documents.openSandbox { f.transfer }
            XCTAssertTrue(opened)
            XCTAssertTrue(f.dialogs.errors.isEmpty)
            XCTAssertFalse(f.controller.session === original)
            XCTAssertNotEqual(f.documents.current?.id, id)
            XCTAssertEqual(f.documents.current?.id, f.transfer.id)
            XCTAssertEqual(f.files.recentDocumentURLs, [f.target, f.source])
            XCTAssertEqual(try CalculatorDocument.read(from: f.source).id, id)
            XCTAssertEqual(try CalculatorDocument.read(from: f.target), f.transfer)
            XCTAssertEqual(try f.controller.session.captureDocumentSnapshot().last, f.transfer.snapshot.last)
            let mode = try FileManager.default.attributesOfItem(atPath: f.target.path)[.posixPermissions] as? NSNumber
            XCTAssertEqual(mode?.intValue, 0o600)
            f.dialogs.decision = .discard
            try f.documents.openDocument(at: f.source)
            XCTAssertEqual(try f.controller.session.captureDocumentSnapshot().last, old)
            try f.documents.openDocument(at: f.target)
            XCTAssertEqual(try f.controller.session.captureDocumentSnapshot().last, f.transfer.snapshot.last)
        }
    }

    #if DEBUG
    func testTransferredROMOpensThroughTheWindowAndReopensWithoutTheHelperOrItsPaper() async throws {
        guard let path = ProcessInfo.processInfo.environment["HP50G_ROM"] else {
            throw XCTSkip("Set HP50G_ROM for the HP 50g ROM 2.15 document handoff.")
        }
        try await isolated(rom: URL(fileURLWithPath: path)) { f in
            let products = Bundle(for: Self.self).bundleURL.deletingLastPathComponent()
            let sandbox = CalculatorSandbox(executableURL: products.appendingPathComponent("Mac50g"))
            defer { sandbox.stop() }
            let original = f.controller.session
            let originalID = try XCTUnwrap(f.documents.current?.id)
            let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
            let route = try await sandbox.start(for: owner, from: original, access: .readWrite)
            let boot = try await sandbox.readScreen(on: route, timeout: .seconds(15), coldBoot: true)
            XCTAssertTrue(boot.display.text.contains("Try To Recover Memory?"), boot.display.text)
            let result = try await sandbox.run([
                .keys([.soft6], expecting: .init(kind: .prompt, label: "NO")),
                .keys([.soft6], expecting: .init(kind: .prompt, label: "OK")),
                .keys([.mode, .soft2, .down, .soft6, .soft6, .alpha, .alpha, .soft4, .soft5, .soft3, .enter,
                       .seven, .three, .enter, .alpha, .symbolic, .alpha, .squareRoot, .one, .enter])
            ], on: route)
            XCTAssertEqual(result.outcome, .completed)
            let frame = try XCTUnwrap(result.screen)
            XCTAssertTrue(frame.display.text.contains("1: 73"), frame.display.text)
            XCTAssertEqual(frame.capturedPaper?.data, Data("73\r\n".utf8))
            let front = try XCTUnwrap(original.copyLCDPixels())
            XCTAssertTrue(HP50gLCDRecognition.recognize(pixels: front).text.contains("Try To Recover Memory?"))
            f.dialogs.target = nil
            let cancelled = await f.documents.openSandbox {
                try await sandbox.takeDocument(on: route, expectedSequence: frame.sequence)
            }
            XCTAssertFalse(cancelled)
            XCTAssertNotNil(sandbox.processIdentifier)
            XCTAssertTrue(original === f.controller.session)
            XCTAssertEqual(original.copyLCDPixels(), front)
            f.dialogs.target = f.target
            f.dialogs.decision = .save
            f.dialogs.original = f.source
            let opened = await f.documents.openSandbox {
                try await sandbox.takeDocument(on: route, expectedSequence: frame.sequence)
            }
            XCTAssertTrue(opened, "\(f.dialogs.errors)")
            XCTAssertNil(sandbox.processIdentifier)
            XCTAssertNotEqual(f.documents.current?.id, originalID)
            XCTAssertEqual(try CalculatorDocument.read(from: f.source).id, originalID)
            let transferred = try CalculatorDocument.read(from: f.target)
            XCTAssertEqual(transferred.id, f.documents.current?.id)
            XCTAssertEqual(transferred.rom, f.controller.session.sandboxROM)
            f.dialogs.decision = .discard
            for stage in ["opened", "reopened"] {
                if stage == "reopened" {
                    try f.documents.openDocument(at: f.source)
                    XCTAssertEqual(f.documents.current?.id, originalID)
                    XCTAssertEqual(f.controller.session.copyLCDPixels(), front)
                    try f.documents.openDocument(at: f.target)
                }
                let sample = f.controller.session.copyCalculatorReadback()
                XCTAssertEqual(sample.stack, .captured(try XCTUnwrap(frame.stack)))
                let pixels = try XCTUnwrap(sample.pixels)
                let lcd = HP50gLCDRecognition.recognize(pixels: pixels)
                XCTAssertTrue(lcd.text.contains("1: 73"), lcd.text)
                XCTAssertEqual(lcd.elements.compactMap(\.key), (1...6).map { "soft\($0)" })
                guard case .captured(_, let paper) = sample.paper else { return XCTFail("Missing foreground tape.") }
                XCTAssertTrue(paper.isEmpty)
                if let folder = ProcessInfo.processInfo.environment["MAC50G_SANDBOX_DUMPS"], folder.hasPrefix("/") {
                    let directory = URL(fileURLWithPath: folder, isDirectory: true)
                    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                    try LCDImageRenderer.pngData(pixels: pixels, width: 131, height: 80, scale: 4)
                        .write(to: directory.appendingPathComponent("s6-document-" + stage + ".png"), options: .atomic)
                }
            }
        }
    }
    #endif
}
