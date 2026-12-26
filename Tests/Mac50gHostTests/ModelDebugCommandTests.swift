import Emu48LegacyCore
import XCTest
@testable import Mac50gHost

final class ModelDebugCommandTests: XCTestCase {
    private let arguments = ["--debug-model", "48gx", "--rom", "gxrom-r"]

    func testInteractiveModelIsFixedBeforeCreatingAWindow() throws {
        for argv in [[], ["--model", "50g"], ["--kml", "skin.kml"]] {
            XCTAssertEqual(try Mac50gDebugOptions.parse(arguments: argv).model, HPEmu48LegacyModel50g)
        }
        let gx = ["--model", "48GX"]
        let options = try Mac50gDebugOptions.parse(arguments: gx + ["--rom", "gxrom-r"])
        XCTAssertEqual(options.model, HPEmu48LegacyModel48GX)
        XCTAssertFalse(options.isEnabled)
        XCTAssertNil(options.isolatedROMPath)
        XCTAssertNoThrow(try Mac50gDebugOptions.parse(arguments: gx + ["--rom", "gxrom-r", "--kml", "gx.kml"]))
        for flags in [["--model"], ["--model", "48sx"], gx + gx, gx + ["--rom"],
                      gx + ["--kml"], gx + ["--rom", "r", "--rom", "s"],
                      gx + ["--debug-key", "on"], gx + arguments] {
            XCTAssertThrowsError(try Mac50gDebugOptions.parse(arguments: flags))
        }
    }

    func testGXNamesAndRawMatrixUseTheSameBindings() throws {
        let names = try ModelDebugCommand(arguments: arguments + [
            "--debug-key", "2", "--debug-key", "enter", "--debug-key", "3",
            "--debug-key", "+", "--debug-key", "F6", "--debug-key", "on"
        ])
        let raw = try ModelDebugCommand(arguments: arguments + [
            "--debug-key", "1:0x04", "--debug-key", "4:16", "--debug-key", "1:2",
            "--debug-key", "0:1", "--debug-key", "8:1", "--debug-key", "0:0x8000"
        ])
        XCTAssertEqual(names.keys, raw.keys)
        XCTAssertEqual(names.keys.count, 6)
        XCTAssertTrue(try XCTUnwrap(names.keys.last).isON)
    }

    func testIsolationRejectsUnexpectedAndStatefulOptions() {
        for extra in [
            ["--debug-reset-memory"], ["--debug-use-state"], ["--debug-clear-printer"],
            ["--debug-host-keyboard", "keys.json"], ["--debug-dump-printer", "paper.bin"],
            ["--kml", "skin.kml"], ["--speed", "2"], ["--rom", "second"],
            ["--debug-model", "48gx"], ["--debug-key"], ["--debug-wait-ms", "60001"],
            ["--debug-key", "F6", "--debug-wait-ms", "10", "--debug-wait-ms", "20"],
            ["--debug-dump-lcd", "frame.bin"], ["extra"]
        ] {
            XCTAssertThrowsError(try ModelDebugCommand(arguments: arguments + extra), "\(extra)")
        }
        for key in ["unknown", "9:1", "0:0", "0:3", "1:256", "2:", "2:1:2", "-1:1", "1:0x80Z", "1:0x8000"] {
            XCTAssertThrowsError(try ModelDebugCommand(arguments: arguments + ["--debug-key", key]), key)
        }
        XCTAssertThrowsError(try ModelDebugCommand(arguments: ["--debug-model", "48gx"]))
        XCTAssertThrowsError(try ModelDebugCommand(arguments: ["--debug-model", "49g", "--rom", "rom"]))
    }

    func testWaitsAreOrderedOnlyForIsolatedModelDebugging() throws {
        let sequence = [
            "--debug-wait-ms", "500", "--debug-key", "F6", "--debug-wait-ms", "2000",
            "--debug-key", "2", "--debug-key", "enter", "--debug-wait-ms", "600"
        ]
        let gx = try Mac50gDebugOptions.parse(arguments: arguments + sequence)
        XCTAssertEqual(gx.startupDelayMilliseconds, 500)
        XCTAssertEqual(gx.postKeyDelayMilliseconds, [0: 2_000, 2: 600])
        let normal = try Mac50gDebugOptions.parse(arguments: ["--rom", "rom.49g"] + sequence)
        XCTAssertNil(normal.isolatedROMPath)
        XCTAssertEqual(normal.startupDelayMilliseconds, 600)
        XCTAssertTrue(normal.postKeyDelayMilliseconds.isEmpty)
    }

    func testIsolatedRunDumps64RowsAndUnloadsAfterSuccessOrTimeout() throws {
        let directory = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let rom = directory.appendingPathComponent("gxrom-r")
        let text = directory.appendingPathComponent("frame.txt")
        let bitmap = directory.appendingPathComponent("frame.pbm")
        // ON wakes the core after SHUTDN, then GOTO loops. No user ROM or saved state is needed.
        var data = Data(repeating: 0xFF, count: 524_288)
        data[0] = 0x08
        data[1] = 0x67
        try data.write(to: rom)
        let run = [
            "--rom", rom.path, "--debug-model", "48gx", "--debug-wait-ms", "10",
            "--debug-key", "on", "--debug-key", "1:0x04", "--debug-settle-ms", "0",
            "--debug-dump-lcd", text.path, "--debug-dump-lcd", bitmap.path, "--debug-exit"
        ]
        XCTAssertThrowsError(try ModelDebugCommand(arguments: run + ["--debug-timeout-ms", "0"]).run())
        XCTAssertEqual(hpemu48_legacy_is_rom_loaded(), 0)
        XCTAssertFalse(FileManager.default.fileExists(atPath: text.path))
        try ModelDebugCommand(arguments: run).run()
        XCTAssertEqual(hpemu48_legacy_is_rom_loaded(), 0)
        let lines = try String(contentsOf: text, encoding: .utf8).split(separator: "\n")
        XCTAssertEqual(lines.count, 8 + 64)
        XCTAssertTrue(lines.contains("width=131"))
        XCTAssertTrue(lines.contains("height=64"))
        XCTAssertTrue(lines.suffix(64).allSatisfy { $0.count == 131 })
        let pbm = try String(contentsOf: bitmap, encoding: .utf8).split(separator: "\n")
        XCTAssertEqual(pbm.count, 3 + 64)
        XCTAssertTrue(pbm.contains("131 64"))
        XCTAssertEqual(try Data(contentsOf: rom), data)
    }

    func testRejectsWrongSizeAndDumpAliasesBeforeLoadingROM() throws {
        let directory = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let rom = directory.appendingPathComponent("rom.txt")
        let alias = directory.appendingPathComponent("alias.pbm")
        let link = directory.appendingPathComponent("link.txt")
        let run = ["--debug-model", "48gx", "--rom", rom.path, "--debug-dump-lcd"]
        try Data([0]).write(to: rom)
        XCTAssertThrowsError(try ModelDebugCommand(arguments: run + [alias.path]).run())
        let data = Data(repeating: 0, count: 524_288)
        try data.write(to: rom)
        try FileManager.default.linkItem(at: rom, to: alias)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: rom)
        for path in [rom, alias, link] {
            XCTAssertThrowsError(try ModelDebugCommand(arguments: run + [path.path]).run())
            XCTAssertEqual(try Data(contentsOf: path), data)
        }
        XCTAssertEqual(hpemu48_legacy_is_rom_loaded(), 0)
    }

    func testRefusesToReplaceAnExisting50gSession() throws {
        let directory = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let rom = directory.appendingPathComponent("gxrom-r")
        try Data(repeating: 0, count: 524_288).write(to: rom)
        var original: [UInt8] = [0xF6, 0xFF]
        XCTAssertEqual(hpemu48_legacy_load_packed_rom(&original, original.count), HPEmu48LegacyStatusOK)
        defer { hpemu48_legacy_unload_rom() }
        let command = try ModelDebugCommand(arguments: [
            "--debug-model", "48gx", "--rom", rom.path, "--debug-dump-lcd",
            directory.appendingPathComponent("unexpected.txt").path
        ])
        XCTAssertThrowsError(try command.run())
        XCTAssertEqual(hpemu48_legacy_current_model_info()?.pointee.model, HPEmu48LegacyModel50g)
    }

    private func temporaryDirectory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
        return url
    }
}
