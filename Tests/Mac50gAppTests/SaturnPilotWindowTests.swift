#if MAC50G_SATURNCORE
import AppKit
import Emu48LegacyCore
import Mac50gHost
import XCTest
@testable import Mac50g

@MainActor
final class SaturnPilotWindowTests: XCTestCase {
    private var visible: Bool { ProcessInfo.processInfo.environment["MAC50G_PILOT_VISIBLE"] == "1" }

    func testMenuSwitchInputAndReturnToOriginalDocument() async throws {
        guard let path = ProcessInfo.processInfo.environment["HP50G_ROM"] else {
            throw XCTSkip("Set HP50G_ROM to the packed 2.15 image.")
        }
        let domain = UUID().uuidString
        // Keep the Unix socket below the platform path limit and outside the app's real support directory.
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("m39-" + domain.prefix(12))
        let socket = directory.appendingPathComponent("control.sock").path
        try XCTSkipIf(socket.utf8.count >= MemoryLayout.size(ofValue: sockaddr_un().sun_path))
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        let app = NSApplication.shared
        let oldMenu = app.mainMenu
        let oldWindows = app.windowsMenu
        let delegate = AppDelegate(controlDirectory: directory)
        let controller = CalculatorWindowController(session: EmulatorSession(
            persistenceEnabled: false, audioEnabled: false, applicationSupport: directory, documentMode: true),
            restoreLayout: false)
        let window = try XCTUnwrap(controller.window)
        let dialogs = TestDocumentDialogs()
        let documents = CalculatorDocumentCoordinator(controller: controller,
            recent: RecentCalculatorMenu(files: InMemoryRecentROMs()), dialogs: dialogs,
            defaults: defaults, applicationSupport: directory)
        defer {
            controller.stopSaturnPilot()
            window.delegate = nil
            delegate.applicationWillTerminate(Notification(name: NSApplication.willTerminateNotification))
            controller.close()
            NotificationCenter.default.removeObserver(delegate)
            app.mainMenu = oldMenu
            app.windowsMenu = oldWindows
            defaults.removePersistentDomain(forName: domain)
            try? FileManager.default.removeItem(at: directory)
        }
        delegate.bindCalculator(controller, documents: documents)
        delegate.configureMenus()
        func item(_ action: Selector) throws -> NSMenuItem {
            try XCTUnwrap(app.mainMenu?.items.compactMap(\.submenu).flatMap(\.items)
                .first { $0.action == action })
        }
        let toggle = #selector(AppDelegate.toggleSaturnCore(_:))
        func switchCore() throws {
            let command = try item(toggle)
            XCTAssertTrue(delegate.validateMenuItem(command))
            XCTAssertTrue(app.sendAction(toggle, to: delegate, from: command))
        }
        XCTAssertFalse(delegate.validateMenuItem(try item(toggle)))
        dialogs.allowShared = true
        try documents.create(from: URL(fileURLWithPath: path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: socket))
        let legacy = controller.session
        // Pause at Memory Clear, a distinct checkpoint from a cold boot or a completed addition.
        func legacyScreen(_ digest: String) async throws {
            let end = ContinuousClock.now + .seconds(10)
            while ContinuousClock.now < end {
                let (state, pending) = legacy.copyControlState()
                if !pending, state.shutdown != 0, let pixels = legacy.copyLCDPixels(),
                   MachineStateStore.hexDigest(of: Data(pixels)) == digest { return }
                try await Task.sleep(for: .milliseconds(20))
            }
            XCTFail("Legacy worker did not reach the expected display")
            throw CancellationError()
        }
        func confirmLegacyPrompt() async throws {
            try await controller.performDebugKeyTap(.soft6, timeoutAt: ProcessInfo.processInfo.systemUptime + 5)
        }
        let recovery = "3463680fa0973d455f390f15eb77aabffef1f820ce5f51cb7c72fc5af8a45d69"
        let clear = "c48e5085eade4b6eb99f4019aaac65817eedfe2e81a8a2eed64fb6b9900487c9"
        controller.setSpeedMultiplier(2)
        try await legacyScreen(recovery)
        try await confirmLegacyPrompt()
        try await legacyScreen(clear)
        let original = directory.appendingPathComponent("Original.mac50g")
        try documents.save(to: original)
        let saved = try Data(contentsOf: original)
        let name = window.title
        let identity = documents.current?.id
        XCTAssertThrowsError(try controller.startSaturnPilot(rom: Data()))
        XCTAssertNil(controller.saturnPilot)
        XCTAssertEqual(try item(toggle).state, .off)
        if visible {
            app.setActivationPolicy(.regular)
            app.finishLaunching()
            controller.showWindow(nil)
            app.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
            // XCTest runs the main queue without NSApplication.run(). Pump only activation events here.
            let end = ContinuousClock.now + .seconds(3)
            while (!app.isActive || !window.isKeyWindow) && ContinuousClock.now < end {
                if let event = app.nextEvent(matching: [.appKitDefined, .systemDefined], until: .distantPast,
                                             inMode: .default, dequeue: true) {
                    app.sendEvent(event)
                } else {
                    try await Task.sleep(for: .milliseconds(10))
                }
            }
            print("Pilot routing. Active \(app.isActive), key \(window.isKeyWindow), visible \(window.isVisible).")
        }
        try switchCore()
        let paused = try legacy.captureDocumentSnapshot()
        let pilot = try XCTUnwrap(controller.saturnPilot)
        XCTAssertTrue(controller.window === window)
        XCTAssertNil(window.representedURL)
        XCTAssertTrue(documents.busy)
        XCTAssertFalse(FileManager.default.fileExists(atPath: socket))
        XCTAssertEqual(try item(toggle).state, .on)
        for action in ["saveCalculator:", "openCalculator:", "resetCalculatorMemory:", "showPrinter:",
                       "showAIAssistant:", "insertSDCard:", "showRegisters:"] {
            XCTAssertFalse(delegate.validateMenuItem(try item(NSSelectorFromString(action))), action)
        }
        XCTAssertTrue(controller.workspace.controls.isHidden)
        try documents.checkpoint()
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.appendingPathComponent("Mac50g/Recovery").path))
        documents.save()
        XCTAssertThrowsError(try documents.save(to: original))
        XCTAssertThrowsError(try controller.activateDocument(rom: Data(), model: HPEmu48LegacyModel50g, snapshot: nil)) {
            XCTAssertEqual($0 as? CalculatorDocumentCoordinator.DocumentIssue, .pilotActive)
        }
        XCTAssertEqual(try Data(contentsOf: original), saved)
        try await exercise(pilot, in: window, controller: controller)
        XCTAssertEqual(try legacy.captureDocumentSnapshot(), paused)
        try switchCore()
        XCTAssertNil(controller.saturnPilot)
        XCTAssertFalse(pilot.worker.hasLoadedROM)
        XCTAssertFalse(documents.busy)
        XCTAssertTrue(FileManager.default.fileExists(atPath: socket))
        XCTAssertFalse(controller.workspace.controls.isHidden)
        XCTAssertEqual(try item(toggle).state, .off)
        XCTAssertTrue(controller.session === legacy)
        XCTAssertEqual(documents.current?.id, identity)
        XCTAssertEqual(window.title, name)
        XCTAssertEqual(window.representedURL, original.standardizedFileURL.resolvingSymlinksInPath())
        XCTAssertEqual(try Data(contentsOf: original), saved)
        XCTAssertTrue(delegate.validateMenuItem(try item(NSSelectorFromString("saveCalculator:"))))
        controller.setSpeedMultiplier(2)
        try await legacyScreen(clear)
        try await confirmLegacyPrompt()
        try await legacyScreen("e88c12b28d798560fed4acbda262782c723d3397e4cae0dfc4ebc98ccdcdcb7d")
        try switchCore()
        let next = try XCTUnwrap(controller.saturnPilot)
        XCTAssertFalse(next === pilot)
        XCTAssertNil(next.lastFrame)
        XCTAssertFalse(delegate.windowShouldClose(window))
        XCTAssertNil(controller.saturnPilot)
        XCTAssertTrue(controller.session === legacy)
        try switchCore()
        XCTAssertEqual(delegate.applicationShouldTerminate(app), .terminateCancel)
        XCTAssertNil(controller.saturnPilot)
        XCTAssertTrue(controller.session === legacy)
        XCTAssertEqual(dialogs.leaveCount, 1)
        XCTAssertTrue(dialogs.errors.isEmpty)
    }

    private func exercise(_ pilot: SaturnPilotViewController, in window: NSWindow,
                          controller: CalculatorWindowController) async throws {
        let root = try XCTUnwrap(pilot.view as? CalculatorKeyboardView)
        if !visible {
            // Offscreen windows can own a first responder but cannot become key.
            pilot.keyboard.inputReady = { session, _ in session.hasLoadedROM }
        }
        pilot.keyboard.apply(.defaults())
        pilot.worker.configure(speed: 1, volume: 0, audioEnabled: false)
        window.contentView?.layoutSubtreeIfNeeded()
        let buttons = root.subviews.flatMap(\.subviews).flatMap(\.subviews).compactMap { $0 as? CalculatorKeyControl }
        func wait(_ reason: String, until ready: (SaturnMachine.Frame) -> Bool) async throws {
            let end = ContinuousClock.now + .seconds(10)
            while ContinuousClock.now < end {
                if let error = pilot.failure { throw error }
                if let frame = pilot.lastFrame, ready(frame) { return }
                try await Task.sleep(for: .milliseconds(10))
            }
            XCTFail("Timed out at \(reason), PC \(pilot.lastFrame?.pc ?? 0)")
            throw CancellationError()
        }
        func capture(_ name: String) throws {
            let frame = try XCTUnwrap(pilot.lastFrame)
            XCTAssertEqual(pilot.lcd.pixels, frame.pixels)
            guard let path = ProcessInfo.processInfo.environment["MAC50G_PILOT_DUMPS"] else { return }
            let url = URL(fileURLWithPath: path).appendingPathComponent("SaturnCore-AppKit-\(name)")
            try Data(pilot.lcd.pixels).write(to: url.appendingPathExtension("raw"))
            try controller.writeLCDDump(to: url.appendingPathExtension("txt"))
            if visible {
                let image = try XCTUnwrap(root.bitmapImageRepForCachingDisplay(in: root.bounds))
                root.cacheDisplay(in: root.bounds, to: image)
                try XCTUnwrap(image.representation(using: .png, properties: [:])).write(to: url.appendingPathExtension("png"))
            }
        }
        func tap(_ key: HP50gKey, code: UInt16? = nil) async throws {
            let before = try XCTUnwrap(pilot.lastFrame)
            if let code {
                for type in [NSEvent.EventType.keyDown, .keyUp] {
                    let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [],
                        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                        context: nil, characters: "", charactersIgnoringModifiers: "", isARepeat: false, keyCode: code))
                    window.sendEvent(event)
                    XCTAssertEqual(root.activeKeys.contains(key), type == .keyDown)
                }
            } else {
                let button = try XCTUnwrap(buttons.first { $0.calculatorKey == key })
                let center = NSPoint(x: button.bounds.midX, y: button.bounds.midY)
                let point = button.convert(center, to: nil)
                let container = try XCTUnwrap(root.superview)
                XCTAssertTrue(root.hitTest(container.convert(point, from: nil)) === button)
                for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                    let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: point, modifierFlags: [],
                        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                        context: nil, eventNumber: 1, clickCount: 1, pressure: 1))
                    if type == .leftMouseDown { button.mouseDown(with: event) } else { button.mouseUp(with: event) }
                    XCTAssertEqual(root.activeKeys.contains(key), type == .leftMouseDown)
                }
            }
            // A frame may already be in flight when AppKit sends a key. Every step here
            // changes the display or its annunciators, including each ALPHA toggle.
            try await wait(key.rawValue) {
                $0.sleeping && $0.released && ($0.pixels != before.pixels || $0.annunciators != before.annunciators)
            }
        }
        try await wait("boot") { $0.deviceCycles > 4_000_000 && $0.sleeping && $0.powered && $0.released }
        if visible { XCTAssertTrue(NSApp.isActive && window.isKeyWindow && window.isVisible) }
        XCTAssertTrue(window.firstResponder === root)
        try capture("recovery")
        XCTAssertEqual(MachineStateStore.hexDigest(of: Data(pilot.lcd.pixels)),
                       "3463680fa0973d455f390f15eb77aabffef1f820ce5f51cb7c72fc5af8a45d69")
        try await tap(.soft6, code: 97)
        try await tap(.soft6)
        try capture("home")
        XCTAssertEqual(MachineStateStore.hexDigest(of: Data(pilot.lcd.pixels)),
                       "e88c12b28d798560fed4acbda262782c723d3397e4cae0dfc4ebc98ccdcdcb7d")
        for key in [HP50gKey.mode, .negate, .soft6, .alpha, .soft4, .alpha, .soft5, .alpha, .soft3, .enter] {
            try await tap(key)
        }
        try await tap(.four, code: 21)
        try await tap(.enter, code: 36)
        try await tap(.three, code: 20)
        try await tap(.add, code: 69)
        try capture("seven")
        XCTAssertEqual(MachineStateStore.hexDigest(of: Data(pilot.lcd.pixels)),
                       "bb644da0afd4e4c143ffb7521d221a8840b47b7197f7d43f4dc3707c2fd63de9")
        func word(_ address: UInt32) throws -> UInt32 {
            try pilot.worker.read(at: address, count: 5).reversed().reduce(0) { $0 * 16 + UInt32($1) }
        }
        let top = try word(0x806F8)
        XCTAssertEqual(try word(0x806FD), top + 10)
        XCTAssertEqual(try word(top + 5), 0)
        let object = try word(top)
        XCTAssertEqual(try word(object), 0x02614)
        XCTAssertEqual(try word(object + 5), 7)
        XCTAssertEqual(try pilot.worker.read(at: object + 10, count: 2), [7, 0])

        root.setScreenKey(.alpha, pressed: true)
        root.setScreenKey(.leftShift, pressed: true)
        try await wait("held chord") { !$0.released }
        XCTAssertTrue(window.makeFirstResponder(nil))
        try await wait("cancel") { $0.released && $0.sleeping }
        XCTAssertTrue(root.activeKeys.isEmpty)
        XCTAssertTrue(window.makeFirstResponder(root))
        // Cancelling physical contacts leaves any firmware-latched modifier visible to the user.
        if try XCTUnwrap(pilot.lastFrame).annunciators & 7 != 0 { try await tap(.on, code: 53) }
        XCTAssertEqual(try XCTUnwrap(pilot.lastFrame).annunciators & 7, 0)
        try await tap(.four, code: 21)
        try capture("fresh-digit")
        XCTAssertEqual(MachineStateStore.hexDigest(of: Data(pilot.lcd.pixels)),
                       "245df7e9204c4439f39032992f73e8b014d2d8b714d3eac46fef102a7cf95355")
    }
}
#endif
