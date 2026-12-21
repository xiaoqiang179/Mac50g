import AppKit
import Emu48LegacyCore
import Mac50gHost
import XCTest
@testable import Mac50g

final class ROMOpeningTests: XCTestCase {
    @MainActor
    func testSharedROMUsesOnlyMatching50gHistoryAndKMLStaysOutOfRecent() throws {
        guard let path = ProcessInfo.processInfo.environment["HP50G_KML"] else {
            throw XCTSkip("设置 HP50G_KML 为使用 2.10 的本地 Calypso 主文件")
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
