import AppKit
import Emu48LegacyCore
@testable import Mac50gHost
import XCTest
@testable import Mac50g

final class GXEmulatorSessionTests: XCTestCase {
    @MainActor
    func testGXImportNormalizesPackingBeforePatchesAndRejectsBrokenInputs() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        let rom = dir.appendingPathComponent("rom.48g")
        let patch = dir.appendingPathComponent("patch")
        let session = EmulatorSession(audioEnabled: false, model: HPEmu48LegacyModel48GX, applicationSupport: dir)
        defer { session.stop() }
        let packed = Data(repeating: 3, count: 524_288)
        try packed.write(to: rom)
        XCTAssertEqual(try session.loadROM(at: rom).memory, .fresh)
        var unpacked = Data(repeating: 0, count: 1_048_576)
        for i in stride(from: 0, to: unpacked.count, by: 2) { unpacked[i] = 3 }
        try unpacked.write(to: rom)
        XCTAssertEqual(try session.loadROM(at: rom).memory, .restored)
        XCTAssertThrowsError(try session.loadROM(at: rom, patches: [patch]))
        try Data("00000:9A\n".utf8).write(to: patch)
        XCTAssertEqual(try session.loadROM(at: rom, patches: [patch]).memory, .fresh)
        XCTAssertEqual(session.peekMemory(at: 0), 9)
        XCTAssertEqual(session.peekMemory(at: 1), 10)
        unpacked[12] = 0x10
        try unpacked.write(to: rom)
        XCTAssertThrowsError(try session.loadROM(at: rom))
        XCTAssertEqual(session.peekMemory(at: 0), 9)
    }

    @MainActor
    func testLocal50gGXRoundTripRestoresSeparateCalculations() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let gx = env["HP48GX_ROM"], let q = env["HP50G_ROM"] else {
            throw XCTSkip("Set HP48GX_ROM and HP50G_ROM to verify local documents for both models.")
        }
        let support = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: support) }

        // Use one session at a time. Drive the paused core by C ABI cycles and use real session I/O in temporary storage.
        func run(_ model: HPEmu48LegacyModel, restoring: Bool) throws -> String {
            let isGX = model == HPEmu48LegacyModel48GX
            let session = EmulatorSession(audioEnabled: false, model: model, applicationSupport: support)
            let result = try session.loadROM(at: URL(fileURLWithPath: isGX ? gx : q))
            defer { session.stop() }
            XCTAssertEqual(result.memory, restoring ? .restored : .fresh)
            let profile = try XCTUnwrap(hpemu48_legacy_current_model_info()).pointee
            XCTAssertEqual(profile.model, model)
            XCTAssertEqual(profile.cyclesPerSample, isGX ? 123 : 369)
            if !restoring {
                var machine = ModelDebugMachine(sampleCycles: UInt64(profile.cyclesPerSample),
                                                deadline: .now + .seconds(30))
                if isGX {
                    try machine.advance(milliseconds: 500)
                    for key: HP48GXKey in [.soft6, .two, .enter, .three, .add] {
                        let target = KeyboardMatrixKey.targets(output: Int(key.row), input: Int(key.inputMask))
                        try machine.tap(XCTUnwrap(target.first), releaseMilliseconds: key == .soft6 ? 2_000 : 175)
                    }
                } else {
                    try machine.advance(milliseconds: 3_500)
                    for _ in 0..<2 {
                        try machine.tap(XCTUnwrap(KeyboardMatrixKey.targets(for: .soft6).first),
                                        releaseMilliseconds: 3_800)
                    }
                    // Cold-boot 2.15 in RPN, select decimal mode, then calculate 4 + 3.
                    let keys: [HP50gKey] = [.mode, .soft2, .down, .soft6, .soft6,
                                           .alpha, .alpha, .soft4, .soft5, .soft3, .enter,
                                           .four, .enter, .three, .add]
                    for key in keys {
                        try machine.tap(XCTUnwrap(KeyboardMatrixKey.targets(for: key).first),
                                        releaseMilliseconds: 300)
                    }
                }
                try machine.advance(milliseconds: 1_000)
            }
            let pixels = try XCTUnwrap(session.copyLCDPixels())
            let bitmap = try LCDFrameDump.textBitmap(pixels: pixels, width: 131, height: isGX ? 64 : 80)
            if let output = env["HP48GX_CAPTURE_DIR"] {
                let file = (isGX ? "gx" : "50g") + (restoring ? "-restored.txt" : "-fresh.txt")
                let url = URL(fileURLWithPath: output, isDirectory: true).appendingPathComponent(file)
                try bitmap.write(to: url, atomically: true, encoding: .utf8)
            }
            XCTAssertEqual(session.readStackDepth().1, 1, bitmap)
            let (status, object) = session.readStackLevel(1, capacity: 64)
            XCTAssertEqual(status, HPEmu48LegacyStatusOK)
            var text = [CChar](repeating: 0, count: 32)
            var type = HPEmu48LegacyRPLObjectTypeUnsupported
            XCTAssertEqual(hpemu48_legacy_rpl_decode_object(object, object.count, &text, text.count, &type),
                           HPEmu48LegacyStatusOK)
            XCTAssertEqual(text.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }, isGX ? "5" : "7")
            return bitmap
        }
        let qFrame = try run(HPEmu48LegacyModel50g, restoring: false)
        let gxFrame = try run(HPEmu48LegacyModel48GX, restoring: false)
        XCTAssertEqual(try run(HPEmu48LegacyModel50g, restoring: true), qFrame)
        XCTAssertEqual(try run(HPEmu48LegacyModel48GX, restoring: true), gxFrame)

        // In one window, import legacy autosaves, save standalone documents with ROMs, then restore via Open Recent.
        _ = NSApplication.shared
        let controller = CalculatorWindowController(
            session: EmulatorSession(audioEnabled: false, applicationSupport: support, documentMode: true),
            restoreLayout: false
        )
        let window = try XCTUnwrap(controller.window)
        defer { controller.session.stop(); window.close() }
        let files = InMemoryRecentROMs()
        let recent = RecentCalculatorMenu(files: files)
        let menu = recent.makeMenu()
        let dialogs = TestDocumentDialogs()
        dialogs.migration = .restore
        dialogs.autoSave = true
        let domain = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let documents = CalculatorDocumentCoordinator(controller: controller, recent: recent, dialogs: dialogs,
                                                       defaults: defaults, applicationSupport: support)
        let qURL = support.appendingPathComponent("50g.mac50g").standardizedFileURL
        let gxURL = support.appendingPathComponent("48GX.mac50g").standardizedFileURL
        for (step, url) in [qURL, gxURL, qURL, gxURL].enumerated() {
            let started = ProcessInfo.processInfo.systemUptime
            if step < 2 {
                try documents.create(from: URL(fileURLWithPath: step == 0 ? q : gx))
                XCTAssertNil(documents.current?.url)
                try documents.save(to: url)
            } else {
                recent.menuNeedsUpdate(menu)
                XCTAssertEqual(menu.items[1].representedObject as? URL, url)
                menu.performActionForItem(at: 1)
            }
            let isGX = url == gxURL
            XCTAssertTrue(dialogs.errors.isEmpty)
            XCTAssertEqual(documents.current?.url, url)
            XCTAssertTrue(controller.window === window)
            XCTAssertEqual(controller.session.model, isGX ? HPEmu48LegacyModel48GX : HPEmu48LegacyModel50g)
            XCTAssertEqual(files.recentDocumentURLs.first, url)
            XCTAssertEqual(files.recentDocumentURLs.count, min(2, step + 1))
            XCTAssertTrue(isGX ? window.firstResponder is HP48GXKeyboardPanel
                                : window.firstResponder is CalculatorKeyboardView)
            try await controller.waitForLCDFrame(receivedAfter: started, timeoutAt: started + 4)
            let dump = support.appendingPathComponent("window-\(step).txt")
            try controller.writeLCDDump(to: dump)
            let text = try String(contentsOf: dump, encoding: .utf8)
            XCTAssertTrue(text.contains(isGX ? "height=64\n" : "height=80\n"))
            let bitmap = text.split(separator: "\n").dropFirst(8).joined(separator: "\n") + "\n"
            XCTAssertEqual(bitmap, isGX ? gxFrame : qFrame)
            XCTAssertEqual(controller.session.readStackDepth().1, 1)
        }
        let before = controller.session
        XCTAssertThrowsError(try documents.openDocument(at: support.appendingPathComponent("missing.mac50g")))
        XCTAssertTrue(controller.session === before)
        XCTAssertEqual(files.recentDocumentURLs, [gxURL, qURL])
    }

    @MainActor
    func testSeparateStateAndPrinterDirectories() throws {
        let support = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: support) }
        let q = try EmulatorSession.stateStores(for: HPEmu48LegacyModel50g, applicationSupport: support)
        let gx = try EmulatorSession.stateStores(for: HPEmu48LegacyModel48GX, applicationSupport: support)
        let rom = Data([1, 2, 3])
        let original = Data([0x51])
        XCTAssertEqual(q.machine.stateURL(forROM: rom).deletingLastPathComponent().path,
                       support.appendingPathComponent("Mac50g/States").path)
        XCTAssertEqual(q.printer.activeRollURL.path,
                       support.appendingPathComponent("Mac50g/Printer/ActiveRoll.bin").path)
        try q.machine.save(payload: original, forROM: rom)
        try q.printer.save(rawData: original)
        XCTAssertNil(try gx.machine.loadPayload(forROM: rom))
        XCTAssertNil(try gx.printer.loadRawData())
        try gx.machine.save(payload: Data([0x47]), forROM: rom)
        try gx.printer.save(rawData: Data([0x47]))
        try gx.machine.removePayload(forROM: rom)
        XCTAssertNil(try gx.machine.loadPayload(forROM: rom))
        XCTAssertEqual(try q.machine.loadPayload(forROM: rom), original)
        XCTAssertEqual(try q.printer.loadRawData(), original)
        let unknown = HPEmu48LegacyModel(rawValue: 0)
        XCTAssertThrowsError(try EmulatorSession.stateStores(for: unknown, applicationSupport: support))
    }

    @MainActor
    func testModelPreflightProtectsRunningWorkerAndResetKeepsGX() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let gxROM = directory.appendingPathComponent("gx")
        let qROM = directory.appendingPathComponent("q")
        // A GOTO loop lets us check worker progress without a user ROM.
        var bytes = Data(repeating: 0xFF, count: 524_288)
        bytes[0] = 0xF6
        try bytes.write(to: gxROM)
        try Data(repeating: 0, count: 2_097_152).write(to: qROM)

        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                      model: HPEmu48LegacyModel48GX)
        defer { session.stop() }
        XCTAssertEqual(session.model, HPEmu48LegacyModel48GX)
        XCTAssertEqual(try session.loadROM(at: gxROM).memory, .fresh)
        XCTAssertEqual(session.copyLCDPixels()?.count, 131 * 64)
        let rejected = session.enqueueKeyTap(.enter, holdMilliseconds: 60)
        XCTAssertEqual(session.takeKeyTapResult(rejected), false)
        session.start { _ in }
        XCTAssertThrowsError(try session.loadROM(at: qROM)) { error in
            XCTAssertEqual((error as? EmulatorSession.ROMSizeError)?.expectedBytes, 524_288)
        }
        let before = session.copyControlState().state.cycles
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertGreaterThan(session.copyControlState().state.cycles, before)
        XCTAssertEqual(try session.resetMachineMemory().memory, .reset)
        XCTAssertEqual(hpemu48_legacy_current_model_info()?.pointee.model, HPEmu48LegacyModel48GX)
        XCTAssertEqual(session.copyLCDPixels()?.count, 131 * 64)
    }

    @MainActor
    func testDefaultSessionRejectsGXAndStillLoads50g() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false)
        XCTAssertEqual(session.model, HPEmu48LegacyModel50g)
        try Data(repeating: 0, count: 524_288).write(to: file)
        XCTAssertThrowsError(try session.loadROM(at: file)) { error in
            XCTAssertEqual((error as? EmulatorSession.ROMSizeError)?.expectedBytes, 2_097_152)
        }
        XCTAssertFalse(session.hasLoadedROM)
        try Data(repeating: 0, count: 2_097_152).write(to: file)
        XCTAssertEqual(try session.loadROM(at: file).memory, .fresh)
        XCTAssertEqual(session.copyLCDPixels()?.count, 131 * 80)
    }

    @MainActor
    func testLocalGXWorkerMatrixAndLCD() async throws {
        guard let path = ProcessInfo.processInfo.environment["HP48GX_ROM"] else {
            throw XCTSkip("Set HP48GX_ROM to sample the live 48GX worker.")
        }
        let session = EmulatorSession(persistenceEnabled: false, audioEnabled: false,
                                      model: HPEmu48LegacyModel48GX)
        defer { session.stop() }
        _ = try session.loadROM(at: URL(fileURLWithPath: path))
        session.start { _ in }
        func tap(_ key: HP48GXKey, wait: Duration = .milliseconds(175)) async throws {
            session.setMatrixKey(output: Int(key.row), input: Int(key.inputMask), pressed: true)
            try await Task.sleep(for: .milliseconds(60))
            session.setMatrixKey(output: Int(key.row), input: Int(key.inputMask), pressed: false)
            try await Task.sleep(for: wait)
        }
        try await Task.sleep(for: .milliseconds(500))
        let prompt = try XCTUnwrap(session.copyLCDPixels())
        try await tap(.soft6, wait: .seconds(2))
        for key: HP48GXKey in [.two, .enter, .three, .add] { try await tap(key) }
        try await Task.sleep(for: .milliseconds(500))
        let result = try XCTUnwrap(session.copyLCDPixels())
        XCTAssertEqual(result.count, 131 * 64)
        XCTAssertTrue(result != prompt)
        let bitmap = try LCDFrameDump.textBitmap(pixels: result, width: 131, height: 64)
        XCTAssertEqual(session.readStackDepth().1, 1, bitmap)
        let (status, object) = session.readStackLevel(1, capacity: 64)
        XCTAssertEqual(status, HPEmu48LegacyStatusOK, bitmap)
        var text = [CChar](repeating: 0, count: 32)
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        XCTAssertEqual(hpemu48_legacy_rpl_decode_object(object, object.count, &text, text.count, &type),
                       HPEmu48LegacyStatusOK)
        XCTAssertEqual(type, HPEmu48LegacyRPLObjectTypeReal)
        XCTAssertEqual(text.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }, "5", bitmap)
    }
}
