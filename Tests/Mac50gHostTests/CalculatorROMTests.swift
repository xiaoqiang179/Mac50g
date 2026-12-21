import Emu48LegacyCore
import Mac50gHost
import XCTest

final class CalculatorROMTests: XCTestCase {
    private typealias Failure = CalculatorROM.DetectionError

    func testDetectsRenamedAndCustomized50gWithoutVersionWhitelist() throws {
        let file = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
            .appendingPathComponent("gxrom-r")
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(),
                                                withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }

        var rom = familyImage()
        rom[rom.count - 1] = 0xA5
        try rom.write(to: file)
        XCTAssertEqual(try CalculatorROM.detectModel(at: file), HPEmu48LegacyModel50g)
        XCTAssertEqual(try CalculatorROM.detectModel(in: rom, declaredModel: HPEmu48LegacyModel50g),
                       HPEmu48LegacyModel50g)
        XCTAssertThrowsError(try CalculatorROM.detectModel(at: file, declaredModel: HPEmu48LegacyModel48GX)) {
            XCTAssertEqual($0 as? Failure, .modelMismatch)
        }
        XCTAssertEqual(try Data(contentsOf: file), rom)
    }

    func testClassicBootNeedsAnExplicitCompatibleKML() throws {
        var rom = familyImage()
        rom[0...1] = Data([0x26, 0x49])
        rom[15...18] = Data(repeating: 0, count: 4)
        XCTAssertThrowsError(try CalculatorROM.detectModel(in: rom)) {
            XCTAssertEqual($0 as? Failure, .ambiguous)
        }
        XCTAssertEqual(try CalculatorROM.detectModel(in: rom, declaredModel: HPEmu48LegacyModel50g),
                       HPEmu48LegacyModel50g)
        for wrong in [HPEmu48LegacyModel49G, HPEmu48LegacyModel48SX, HPEmu48LegacyModel48GX] {
            XCTAssertThrowsError(try CalculatorROM.detectModel(in: rom, declaredModel: wrong)) {
                XCTAssertEqual($0 as? Failure, .modelMismatch)
            }
        }
    }

    func testGXRequiresMatchingHeaderAndOddNibbleVersionField() throws {
        var gx = Data(count: 1_048_576)
        gx[0..<8] = Data([2, 3, 6, 9, 11, 1, 0, 8])
        XCTAssertThrowsError(try CalculatorROM.detectModel(in: gx))
        let version = expanded(Data("Version HP48-R".utf8))
        gx.replaceSubrange(0x7FFAF..<(0x7FFAF + version.count), with: version)
        XCTAssertEqual(try CalculatorROM.detectModel(in: gx), HPEmu48LegacyModel48GX)
        XCTAssertThrowsError(try CalculatorROM.detectModel(in: gx, declaredModel: HPEmu48LegacyModel50g)) {
            XCTAssertEqual($0 as? Failure, .modelMismatch)
        }
        gx[gx.count - 1] = 16
        XCTAssertThrowsError(try CalculatorROM.detectModel(in: gx)) {
            XCTAssertEqual($0 as? Failure, .unrecognized)
        }
    }

    func testRejectsInvalidFilesEvenWithDeclaredModel() {
        for size in [0, 1, 262_144, 524_288, 1_048_576, 2_097_152, 4_194_304] {
            let data = Data(repeating: 0, count: size)
            XCTAssertThrowsError(try CalculatorROM.detectModel(in: data, declaredModel: HPEmu48LegacyModel50g)) {
                XCTAssertEqual($0 as? Failure, .unrecognized)
            }
        }
        var data = familyImage()
        data[2] ^= 0xFF
        XCTAssertThrowsError(try CalculatorROM.detectModel(in: data, declaredModel: HPEmu48LegacyModel50g))
        XCTAssertThrowsError(try CalculatorROM.detectModel(at: FileManager.default.temporaryDirectory))
    }

    func testLocalPackedAndExpandedSupportedImages() throws {
        for (path, model) in [
            ("HP48gII-49g+-50g-2.15/rom.49g", HPEmu48LegacyModel50g),
            ("HP48GX-R/gxrom-r", HPEmu48LegacyModel48GX)
        ] {
            let url = try localROM(path)
            XCTAssertEqual(try CalculatorROM.detectModel(at: url), model)
            let unpacked = expanded(try Data(contentsOf: url))
            XCTAssertEqual(try CalculatorROM.detectModel(in: unpacked), model)
        }
    }

    func testLocalSXAndClassicBootImagesDoNotSelectOtherModelsBySize() throws {
        let sx = try Data(contentsOf: localROM("HP48SX-J/sxrom-j"))
        for data in [sx, expanded(sx)] {
            XCTAssertThrowsError(try CalculatorROM.detectModel(in: data, declaredModel: HPEmu48LegacyModel48GX))
        }
        let classic = try Data(contentsOf: localROM("HP49G-2.10/rom.49g"))
        for data in [classic, expanded(classic)] {
            XCTAssertThrowsError(try CalculatorROM.detectModel(in: data)) {
                XCTAssertEqual($0 as? Failure, .ambiguous)
            }
            XCTAssertEqual(try CalculatorROM.detectModel(in: data, declaredModel: HPEmu48LegacyModel50g),
                           HPEmu48LegacyModel50g)
        }
    }

    private func familyImage() -> Data {
        var rom = Data(count: 2_097_152)
        rom[0..<8] = Data([0xE6, 0x01, 0x80, 0x10, 0x08, 0x03, 0x01, 0])
        rom[15...18] = Data([0x80, 0xAE, 0x12, 0])
        rom[0x3A069..<0x3A06F] = Data("HP49-C".utf8)
        rom[0x3A077..<0x3A085] = Data("Revision #9.99".utf8)
        return rom
    }

    private func expanded(_ data: Data) -> Data {
        var result = Data(count: data.count * 2)
        result.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
            for (index, byte) in data.enumerated() {
                bytes[2 * index] = byte & 0x0F
                bytes[2 * index + 1] = byte >> 4
            }
        }
        return result
    }

    private func localROM(_ name: String) throws -> URL {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("emu48/roms").appendingPathComponent(name)
        guard FileManager.default.fileExists(atPath: url.path) else {
            throw XCTSkip("Local ROM is not installed: \(name)")
        }
        return url
    }
}
