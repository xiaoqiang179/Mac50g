import AppKit
import Emu48LegacyCore
import Mac50gHost
import Mac50gL10n
import XCTest
@testable import Mac50g

final class HP48GXWindowTests: XCTestCase {
    @MainActor
    func testGXKMLScancodesOnRevisionR() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let path = env["HP48GX_ROM"], let kml = env["HP48GX_KML"] else {
            throw XCTSkip("Set HP48GX_ROM and HP48GX_KML to exercise a Real 48GX skin")
        }
        _ = NSApplication.shared
        let url = URL(fileURLWithPath: kml)
        let skin = try Emu48KMLParser().parse(url: url)
        XCTAssertEqual(skin.calculatorModel, HPEmu48LegacyModel48GX)
        for (row, keys) in HP48GXKey.layout.enumerated() {
            for (col, key) in keys.enumerated() {
                let id = (row + 1) * 10 + col + 1
                let button = try XCTUnwrap(skin.buttons.first { $0.id == id })
                XCTAssertEqual(button.output, Int(key.row))
                XCTAssertEqual(button.input, Int(key.inputMask))
            }
        }
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                      model: HPEmu48LegacyModel48GX)
        let controller = CalculatorWindowController(session: session, restoreLayout: false)
        let window = try XCTUnwrap(controller.window)
        defer { session.stop(); window.close() }
        controller.loadKML(at: url, romOverride: URL(fileURLWithPath: path))
        let view = try XCTUnwrap(window.firstResponder as? Emu48KMLSkinView)
        window.contentView?.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .milliseconds(500))
        let keys: [(UInt16, String, Int)] = [(97, "", 16), (19, "2", 83), (36, "\r", 51),
                                             (20, "3", 84), (69, "+", 95)]
        for (code, text, id) in keys {
            let index = try XCTUnwrap(skin.buttons.firstIndex { $0.id == id })
            for type: NSEvent.EventType in [.keyDown, .keyUp] {
                let event = try XCTUnwrap(NSEvent.keyEvent(
                    with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                    windowNumber: window.windowNumber, context: nil, characters: text,
                    charactersIgnoringModifiers: text, isARepeat: false, keyCode: code))
                window.sendEvent(event)
                XCTAssertEqual(view.runtime.isButtonPressed(at: index), type == .keyDown, "Button \(id)")
                if type == .keyDown { try await Task.sleep(for: .milliseconds(70)) }
            }
            try await Task.sleep(for: .milliseconds(id == 16 ? 2_000 : 220))
        }
        try await Task.sleep(for: .milliseconds(500))
        try assertResult(session: session, view: view, name: "gx-kml")
    }

    @MainActor
    func testNativeGXWindowRoutesMouseAndKeyboardToRevisionR() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let path = env["HP48GX_ROM"] else {
            throw XCTSkip("Set HP48GX_ROM to exercise the native window with revision R")
        }
        _ = NSApplication.shared
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                      model: HPEmu48LegacyModel48GX)
        let controller = CalculatorWindowController(session: session, restoreLayout: false)
        let window = try XCTUnwrap(controller.window)
        defer { session.stop(); window.close() }
        controller.workspace.assistantAvailable = false
        window.setContentSize(NSSize(width: 520, height: 916))
        let split = try XCTUnwrap(window.contentView as? NSSplitView)
        split.superview?.layoutSubtreeIfNeeded()
        let root = try XCTUnwrap(split.arrangedSubviews.first)
        XCTAssertFalse(root is CalculatorKeyboardView)
        let face = try XCTUnwrap(root.subviews.compactMap { $0 as? CalculatorFaceView }.first)
        let panel = try XCTUnwrap(face.subviews.compactMap { $0 as? HP48GXKeyboardPanel }.first)
        let lcd = try XCTUnwrap(face.subviews.compactMap { $0 as? LCDView }.first)
        XCTAssertEqual(lcd.geometry.pixelHeight, 64)
        XCTAssertEqual(lcd.geometry.pixelWidth, 131)
        XCTAssertTrue(window.title.contains("48GX"))
        XCTAssertTrue(window.makeFirstResponder(panel))
        XCTAssertEqual(try Data(contentsOf: URL(fileURLWithPath: path)).count, 524_288)
        controller.loadROM(at: URL(fileURLWithPath: path))
        XCTAssertTrue(controller.canResetCalculatorMemory)

        // Only device timers advance in SHUTDN. Wait the minimum interval at 1× before querying the idle worker.
        func wait(_ ms: UInt64, idle: Bool = false) async throws {
            try await Task.sleep(for: .milliseconds(ms))
            let deadline = ContinuousClock.now + .seconds(3)
            while ContinuousClock.now < deadline {
                let (state, pending) = session.copyControlState()
                if !pending && (!idle || state.shutdown != 0) { return }
                try await Task.sleep(for: .milliseconds(16))
            }
            throw WindowTestError.workerStalled
        }

        func click(_ key: HP48GXKey) async throws {
            let button = try XCTUnwrap(panel.subviews.first { $0.identifier?.rawValue == key.rawValue })
            let frame = button.convert(button.bounds, to: nil)
            let point = NSPoint(x: frame.midX, y: frame.midY)
            let frameView = try XCTUnwrap(split.superview)
            let hit = try XCTUnwrap(split.hitTest(frameView.convert(point, from: nil)))
            XCTAssertTrue(hit === button)
            for type: NSEvent.EventType in [.leftMouseDown, .leftMouseUp] {
                let event = try XCTUnwrap(NSEvent.mouseEvent(
                    with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                    windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
                // XCTest’s offscreen window cannot become key. Dispatch hit-test results to the real NSControl.
                if type == .leftMouseDown {
                    hit.mouseDown(with: event)
                    XCTAssertEqual(button.accessibilityValue() as? String, L10n.calculator("key.pressed"))
                    try await wait(75)
                } else {
                    hit.mouseUp(with: event)
                    XCTAssertEqual(button.accessibilityValue() as? String, L10n.calculator("key.released"))
                }
            }
        }
        func typeKey(_ code: UInt16, _ text: String, _ key: HP48GXKey) async throws {
            XCTAssertTrue(window.firstResponder === panel)
            let button = try XCTUnwrap(panel.subviews.first { $0.identifier?.rawValue == key.rawValue })
            for type: NSEvent.EventType in [.keyDown, .keyUp] {
                let event = try XCTUnwrap(NSEvent.keyEvent(
                    with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                    windowNumber: window.windowNumber, context: nil, characters: text,
                    charactersIgnoringModifiers: text, isARepeat: false, keyCode: code))
                window.sendEvent(event)
                XCTAssertEqual(button.accessibilityValue() as? String,
                               L10n.calculator(type == .keyDown ? "key.pressed" : "key.released"))
                if type == .keyDown { try await wait(75) }
            }
        }

        try await wait(500, idle: true)
        try await click(.soft6)
        try await wait(2_000, idle: true)
        try await typeKey(19, "2", .two)
        try await wait(220)
        try await click(.enter)
        try await wait(220)
        try await typeKey(20, "3", .three)
        try await wait(220)
        try await typeKey(69, "+", .add)
        try await wait(650, idle: true)
        try assertResult(session: session, view: face, name: "gx")
    }

    @MainActor
    private func assertResult(session: EmulatorSession, view: NSView, name: String) throws {
        let pixels = try XCTUnwrap(session.copyLCDPixels())
        let bitmap = try LCDFrameDump.textBitmap(pixels: pixels, width: 131, height: 64)
        if let output = ProcessInfo.processInfo.environment["HP48GX_CAPTURE_DIR"] {
            let directory = URL(fileURLWithPath: output, isDirectory: true)
            try bitmap.write(to: directory.appendingPathComponent(name + ".txt"), atomically: true, encoding: .utf8)
            let image = try XCTUnwrap(view.bitmapImageRepForCachingDisplay(in: view.bounds))
            view.cacheDisplay(in: view.bounds, to: image)
            let data = try XCTUnwrap(image.representation(using: .png, properties: [:]))
            try data.write(to: directory.appendingPathComponent(name + ".png"), options: .atomic)
        }
        XCTAssertEqual(session.readStackDepth().1, 1, bitmap)
        let (status, object) = session.readStackLevel(1, capacity: 64)
        XCTAssertEqual(status, HPEmu48LegacyStatusOK)
        var number = [CChar](repeating: 0, count: 32)
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        XCTAssertEqual(hpemu48_legacy_rpl_decode_object(object, object.count, &number, number.count, &type),
                       HPEmu48LegacyStatusOK)
        XCTAssertEqual(number.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }, "5")
    }

    private enum WindowTestError: Error { case workerStalled }
}
