import AppKit
import Emu48LegacyCore
import Mac50gHost
import XCTest
@testable import Mac50g

@MainActor
final class TestDocumentDialogs: CalculatorDocumentDialogs {
    var autoSave = false
    var leave: Leave = .cancel
    var migration: Migration = .cancel
    var recover: Recovery = .later
    var selectedROM: URL?
    var selectedDocument: URL?
    var destination: URL?
    var allowShared = false
    var leaveCount = 0
    var importCount = 0
    var sharedCount = 0
    var recoveryCount = 0
    var errors: [Error] = []

    override var automaticallySave: Bool { autoSave }
    override func beforeLeaving(name: String) -> Leave { leaveCount += 1; return leave }
    override func importLegacy() -> Migration { importCount += 1; return migration }
    override func recoveryChoice(modified: Date) -> Recovery { recoveryCount += 1; return recover }
    override func confirmShared50g() -> Bool { sharedCount += 1; return allowShared }
    override func ignoreDamagedLegacy() -> Bool { false }
    override func saveDestination(name: String, previous: URL?) -> URL? { destination }
    override func chooseROM() -> URL? { selectedROM }
    override func chooseDocument() -> URL? { selectedDocument }
    override func report(_ error: Error) { errors.append(error) }
}

final class CalculatorDocumentCoordinatorTests: XCTestCase {
    @MainActor private final class Fixture {
        let controller: CalculatorWindowController
        let files = InMemoryRecentROMs()
        let recent: RecentCalculatorMenu
        let dialogs = TestDocumentDialogs()
        let documents: CalculatorDocumentCoordinator
        let rom: URL
        let first: URL
        let second: URL

        init(root: URL, defaults: UserDefaults) {
            _ = NSApplication.shared
            rom = root.appendingPathComponent("gxrom")
            first = root.appendingPathComponent("A.mac50g")
            second = root.appendingPathComponent("B.mac50g")
            controller = CalculatorWindowController(
                session: EmulatorSession(audioEnabled: false, applicationSupport: root, documentMode: true),
                restoreLayout: false)
            recent = RecentCalculatorMenu(files: files)
            documents = CalculatorDocumentCoordinator(controller: controller, recent: recent,
                                                      dialogs: dialogs, defaults: defaults, applicationSupport: root)
        }

        func finish() {
            controller.session.stop()
            controller.close()
        }
    }

    @MainActor
    private func isolated(_ body: (URL, UserDefaults) throws -> Void) throws {
        let domain = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent(domain, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer {
            defaults.removePersistentDomain(forName: domain)
            try? FileManager.default.removeItem(at: root)
        }
        var rom = Data(repeating: 0xff, count: 512 * 1024)
        rom[0..<5] = Data([0x32, 0x96, 0x1B, 0x80, 0xF6])
        for (i, byte) in "Version HP48-R".utf8.enumerated() {
            let offset = 0x7FFAF / 2 + i
            rom[offset] = (rom[offset] & 0x0F) | (byte << 4)
            rom[offset + 1] = byte >> 4
        }
        try rom.write(to: root.appendingPathComponent("gxrom"))
        try body(root, defaults)
    }

    @MainActor
    func testNewSaveAsSameROMAndLastDocumentAfterRemovingOriginal() throws {
        try isolated { root, defaults in
            let lastID: UUID
            do {
                let f = Fixture(root: root, defaults: defaults)
                defer { f.finish() }
                f.documents.launch(document: nil, rom: nil)
                XCTAssertTrue(f.controller.workspace.controls.isHidden)
                f.dialogs.selectedROM = f.rom
                f.documents.newCalculator()
                XCTAssertFalse(f.controller.workspace.controls.isHidden)
                XCTAssertTrue(f.files.recentDocumentURLs.isEmpty)
                let originalID = try XCTUnwrap(f.documents.current?.id)
                f.dialogs.destination = f.first
                f.documents.save()
                XCTAssertEqual(try CalculatorDocument.read(from: f.first).id, originalID)
                let initial = try Data(contentsOf: f.first)
                f.dialogs.destination = f.second
                f.documents.save(as: true)
                let secondID = try XCTUnwrap(f.documents.current?.id)
                XCTAssertNotEqual(secondID, originalID)
                XCTAssertEqual(try Data(contentsOf: f.first), initial)
                XCTAssertEqual(f.files.recentDocumentURLs, [f.second, f.first])
                let old = f.controller.session
                f.dialogs.leave = .discard
                f.documents.newCalculator()
                XCTAssertFalse(f.controller.session === old)
                XCTAssertNil(f.documents.current?.url)
                XCTAssertNotEqual(f.documents.current?.id, secondID)
                f.dialogs.selectedDocument = f.first
                f.documents.open()
                XCTAssertEqual(f.documents.current?.id, originalID)
                XCTAssertEqual(f.controller.window?.representedURL, f.first)
                XCTAssertTrue(f.controller.window?.title.contains("48GX") == true)
                try FileManager.default.removeItem(at: f.rom)
                lastID = originalID
                f.dialogs.autoSave = true
                XCTAssertTrue(f.documents.prepareToTerminate())
                XCTAssertTrue(f.dialogs.errors.isEmpty)
            }
            let f = Fixture(root: root, defaults: defaults)
            defer { f.finish() }
            f.documents.launch(document: nil, rom: nil)
            XCTAssertEqual(f.documents.current?.id, lastID)
            XCTAssertEqual(f.files.recentDocumentURLs, [f.first])
            XCTAssertEqual(f.controller.session.model, HPEmu48LegacyModel48GX)
            XCTAssertTrue(f.dialogs.errors.isEmpty)
        }
    }

    @MainActor
    func testCancelledAndFailedSavesBlockClosingOrReplacingAndDiscardPreservesDisk() throws {
        try isolated { root, defaults in
            let f = Fixture(root: root, defaults: defaults)
            defer { f.finish() }
            f.dialogs.autoSave = true
            try f.documents.create(from: f.rom)
            let original = f.controller.session
            XCTAssertFalse(f.documents.prepareToTerminate())
            f.dialogs.leave = .save
            XCTAssertFalse(f.documents.prepareToTerminate()) // Cancel the Save As panel.
            f.dialogs.destination = root.appendingPathComponent("missing/target.mac50g")
            f.dialogs.selectedROM = f.rom
            f.documents.newCalculator()
            XCTAssertEqual(f.dialogs.errors.count, 1)
            XCTAssertTrue(f.controller.session === original)
            XCTAssertTrue(f.files.recentDocumentURLs.isEmpty)
            XCTAssertNil(f.documents.current?.url)
            f.dialogs.destination = f.first
            f.documents.save()
            let id = f.documents.current?.id
            let prompts = f.dialogs.leaveCount
            try Data("bad".utf8).write(to: f.second)
            f.documents.open(url: f.second)
            XCTAssertEqual(f.dialogs.leaveCount, prompts)
            XCTAssertTrue(f.controller.session === original)
            XCTAssertEqual(f.documents.current?.id, id)
            XCTAssertEqual(f.files.recentDocumentURLs, [f.first])
            let external = Data("externally replaced".utf8)
            try external.write(to: f.first, options: .atomic)
            XCTAssertFalse(f.documents.prepareToTerminate())
            XCTAssertEqual(try Data(contentsOf: f.first), external)
            XCTAssertTrue(f.controller.session.hasLoadedROM)
            f.dialogs.autoSave = false
            f.dialogs.leave = .discard
            XCTAssertTrue(f.documents.prepareToTerminate())
            XCTAssertEqual(try Data(contentsOf: f.first), external)
        }
    }

    @MainActor
    func testPeriodicCopyDoesNotChangeUserDocumentAndRecoversAsUntitled() throws {
        try isolated { root, defaults in
            let saved: Data
            do {
                let f = Fixture(root: root, defaults: defaults)
                defer { f.finish() }
                try f.documents.create(from: f.rom)
                try f.documents.save(to: f.first)
                saved = try Data(contentsOf: f.first)
                try f.documents.checkpoint()
                XCTAssertEqual(try Data(contentsOf: f.first), saved)
                // Simulate a crash by skipping prepareToTerminate.
            }
            do {
                let f = Fixture(root: root, defaults: defaults)
                defer { f.finish() }
                f.documents.launch(document: f.first, rom: nil)
                XCTAssertEqual(f.dialogs.recoveryCount, 0)
                XCTAssertEqual(f.documents.current?.url, f.first)
            }
            let f = Fixture(root: root, defaults: defaults)
            defer { f.finish() }
            f.dialogs.recover = .restore
            f.documents.launch(document: nil, rom: nil)
            XCTAssertEqual(f.dialogs.recoveryCount, 1)
            XCTAssertNotNil(f.documents.current)
            XCTAssertNil(f.documents.current?.url)
            XCTAssertTrue(f.files.recentDocumentURLs.isEmpty)
            XCTAssertFalse(f.documents.prepareToTerminate())
            f.dialogs.leave = .save
            f.dialogs.destination = f.second
            XCTAssertTrue(f.documents.prepareToTerminate())
            XCTAssertEqual(try Data(contentsOf: f.first), saved)
            XCTAssertNotEqual(try CalculatorDocument.read(from: f.first).id,
                              try CalculatorDocument.read(from: f.second).id)
            let dir = root.appendingPathComponent("Mac50g/Recovery")
            XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath: dir.path).isEmpty)
        }
    }

    @MainActor
    func testWelcomeDoesNotWritePrinterAndClearRecentSurvivesAutoSaveOnExit() throws {
        try isolated { root, defaults in
            let empty = Fixture(root: root, defaults: defaults)
            empty.documents.launch(document: nil, rom: nil)
            XCTAssertTrue(empty.documents.prepareToTerminate())
            empty.finish()
            let printer = try EmulatorSession.stateStores(for: HPEmu48LegacyModel50g, applicationSupport: root).printer
            XCTAssertFalse(FileManager.default.fileExists(atPath: printer.activeRollURL.path))
            do {
                let f = Fixture(root: root, defaults: defaults)
                defer { f.finish() }
                try f.documents.create(from: f.rom)
                XCTAssertFalse(FileManager.default.fileExists(atPath: printer.activeRollURL.path))
                try f.documents.save(to: f.first)
                let menu = f.recent.makeMenu()
                f.recent.menuNeedsUpdate(menu)
                menu.performActionForItem(at: menu.items.count - 1)
                f.dialogs.autoSave = true
                XCTAssertTrue(f.documents.prepareToTerminate())
                XCTAssertTrue(f.files.recentDocumentURLs.isEmpty)
                XCTAssertEqual(try CalculatorDocument.read(from: f.first).id, f.documents.current?.id)
            }
            let next = Fixture(root: root, defaults: defaults)
            defer { next.finish() }
            next.documents.launch(document: nil, rom: nil)
            XCTAssertNil(next.documents.current)
        }
    }

    @MainActor
    func testAppKitMenuKeyboardFinderAndQuitUseOneDocument() throws {
        try isolated { root, defaults in
            let f = Fixture(root: root, defaults: defaults)
            let app = NSApplication.shared
            let menu = app.mainMenu
            let windows = app.windowsMenu
            let delegate = AppDelegate()
            defer {
                NotificationCenter.default.removeObserver(delegate)
                app.mainMenu = menu
                app.windowsMenu = windows
                f.controller.window?.delegate = nil
                f.finish()
            }
            delegate.bindCalculator(f.controller, documents: f.documents)
            delegate.configureMenus()
            f.documents.launch(document: nil, rom: nil)
            let window = try XCTUnwrap(f.controller.window)
            let main = try XCTUnwrap(app.mainMenu)
            let items = main.items.compactMap(\.submenu).flatMap(\.items)
            let save = try XCTUnwrap(items.first { $0.action == NSSelectorFromString("saveCalculator:") })
            let number = window.windowNumber
            func command(_ key: String, _ code: UInt16, shift: Bool = false) throws {
                let event = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
                    modifierFlags: shift ? [.command, .shift] : .command,
                    timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: number,
                    context: nil, characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: code))
                XCTAssertTrue(main.performKeyEquivalent(with: event), "⌘\(key)")
            }
            XCTAssertFalse(delegate.validateMenuItem(save))
            f.dialogs.selectedROM = f.rom
            try command("n", 45)
            XCTAssertEqual(f.controller.session.model, HPEmu48LegacyModel48GX)
            XCTAssertTrue(delegate.validateMenuItem(save))
            XCTAssertEqual(delegate.applicationShouldTerminate(app), .terminateCancel)
            f.dialogs.destination = f.first
            try command("s", 1)
            XCTAssertEqual(f.documents.current?.url, f.first)
            f.dialogs.destination = f.second
            try command("S", 1, shift: true)
            XCTAssertEqual(f.documents.current?.url, f.second)
            f.dialogs.leave = .discard
            f.dialogs.selectedDocument = f.first
            try command("o", 31)
            XCTAssertEqual(f.documents.current?.url, f.first)
            delegate.application(app, open: [f.second])
            XCTAssertEqual(f.documents.current?.url, f.second)
            XCTAssertTrue(window === f.controller.window)
            XCTAssertEqual(delegate.applicationShouldTerminate(app), .terminateNow)
            XCTAssertTrue(f.dialogs.errors.isEmpty)
        }
    }

    @MainActor
    func testSharedImageOnlyRequiresConfirmationForNewCalculator() throws {
        try isolated { root, defaults in
            let f = Fixture(root: root, defaults: defaults)
            defer { f.finish() }
            let shared = URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("emu48/roms/HP49G-2.10/rom.49g")
            guard FileManager.default.fileExists(atPath: shared.path) else { throw XCTSkip("Missing shared 2.10 image.") }
            try f.documents.create(from: f.rom)
            let old = f.controller.session
            try f.documents.create(from: shared)
            XCTAssertTrue(f.controller.session === old)
            XCTAssertEqual(f.dialogs.leaveCount, 0)
            f.dialogs.allowShared = true
            f.dialogs.leave = .discard
            try f.documents.create(from: shared)
            try f.documents.save(to: f.first)
            try f.documents.create(from: f.rom)
            f.dialogs.allowShared = false
            try f.documents.openDocument(at: f.first)
            XCTAssertEqual(f.dialogs.sharedCount, 2)
            XCTAssertEqual(f.controller.session.model, HPEmu48LegacyModel50g)
        }
    }

    @MainActor
    func testLegacyImportIsReadOnlyAndOfferedOnceAfterSaving() throws {
        try isolated { root, defaults in
            let f = Fixture(root: root, defaults: defaults)
            defer { f.finish() }
            let rom = try Data(contentsOf: f.rom)
            try f.documents.create(from: f.rom)
            let old = try EmulatorSession.stateStores(for: HPEmu48LegacyModel48GX, applicationSupport: root).machine
            try old.save(payload: f.controller.session.captureDocumentSnapshot(), forROM: rom)
            let before = try Data(contentsOf: old.stateURL(forROM: rom))
            f.dialogs.leave = .discard
            f.dialogs.migration = .restore
            try f.documents.create(from: f.rom)
            XCTAssertEqual(f.dialogs.importCount, 1)
            try f.documents.save(to: f.first)
            try f.documents.create(from: f.rom)
            XCTAssertEqual(f.dialogs.importCount, 1)
            XCTAssertNil(f.documents.current?.url)
            XCTAssertEqual(try Data(contentsOf: old.stateURL(forROM: rom)), before)
        }
    }
}
