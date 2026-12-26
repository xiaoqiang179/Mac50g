import AppKit
import Emu48LegacyCore
import Mac50gHost
import XCTest
@testable import Mac50g

@MainActor
final class InMemoryRecentROMs: RecentCalculatorFiles {
    private(set) var recentDocumentURLs: [URL] = []

    func noteNewRecentDocumentURL(_ url: URL) {
        recentDocumentURLs.removeAll { $0 == url }
        recentDocumentURLs.insert(url, at: 0)
    }

    func clearRecentDocuments(_ sender: Any?) { recentDocumentURLs.removeAll() }
}

final class ROMOpeningTests: XCTestCase {
    @MainActor
    func testRecentMenuDistinguishesSameNamesAndClearsOnlyHistory() throws {
        _ = NSApplication.shared
        let files = InMemoryRecentROMs()
        let recent = RecentCalculatorMenu(files: files)
        let menu = recent.makeMenu()
        let a = URL(fileURLWithPath: "/Users/test/one/work.mac50g")
        let b = URL(fileURLWithPath: "/Users/test/two/work.mac50g")
        let rom = URL(fileURLWithPath: "/Users/test/rom.49g")
        recent.record(rom)
        XCTAssertTrue(files.recentDocumentURLs.isEmpty)
        files.noteNewRecentDocumentURL(rom) // Ignore legacy ROM entries in the document menu.
        var reopened: URL?
        recent.onOpen = { reopened = $0 }
        for url in [a, b, a] { recent.record(url) }
        recent.menuNeedsUpdate(menu)
        XCTAssertEqual(menu.items.count, 4)
        XCTAssertNotEqual(menu.items[0].title, menu.items[1].title)
        menu.performActionForItem(at: 1)
        XCTAssertEqual(reopened, b)
        menu.performActionForItem(at: 3)
        recent.menuNeedsUpdate(menu)
        XCTAssertTrue(files.recentDocumentURLs.isEmpty)
        XCTAssertEqual(menu.items.count, 1)
        XCTAssertFalse(menu.items[0].isEnabled)
    }

    @MainActor
    func testSharedROMUsesOnlyMatching50gHistoryAndKMLStaysOutOfRecent() throws {
        guard let path = ProcessInfo.processInfo.environment["HP50G_KML"] else {
            throw XCTSkip("Set HP50G_KML to the main file of a local Calypso skin using 2.10.")
        }
        _ = NSApplication.shared
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let kml = URL(fileURLWithPath: path)
        let rom = try XCTUnwrap(Emu48KMLParser().parse(url: kml).romURL)
        let states = try EmulatorSession.stateStores(for: HPEmu48LegacyModel50g, applicationSupport: dir).machine
        let controller = CalculatorWindowController(
            session: EmulatorSession(audioEnabled: false, applicationSupport: dir), restoreLayout: false
        )
        let window = try XCTUnwrap(controller.window)
        defer { controller.session.stop(); window.close() }
        var opened = [URL]()
        controller.didOpenROM = { opened.append($0) }
        XCTAssertThrowsError(try CalculatorFile(at: kml))
        XCTAssertThrowsError(try CalculatorFile(at: rom, existing50gStates: states)) {
            XCTAssertEqual($0 as? CalculatorROM.DetectionError, .ambiguous)
        }
        try controller.open(CalculatorFile(at: kml, asKML: true))
        XCTAssertTrue(window.firstResponder is Emu48KMLSkinView)
        XCTAssertTrue(opened.isEmpty)
        controller.session.stop()
        let originalSession = controller.session
        controller.loadROM(at: rom)
        XCTAssertTrue(window.firstResponder is CalculatorKeyboardView)
        XCTAssertTrue(controller.session === originalSession)
        XCTAssertEqual(opened, [rom])
        XCTAssertEqual(controller.session.model, HPEmu48LegacyModel50g)
    }
}
