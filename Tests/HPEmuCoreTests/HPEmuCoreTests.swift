import Foundation
import HPEmuCore
import XCTest

final class HPEmuCoreTests: XCTestCase {
    func testHP50gProfileMatchesEmu48PlusQModel() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g()).pointee

        XCTAssertEqual(profile.modelCode, UInt8(ascii: "Q"))
        XCTAssertEqual(profile.calculatorClass, 50)
        XCTAssertEqual(profile.lcdWidth, 131)
        XCTAssertEqual(profile.lcdHeight, 80)
        XCTAssertEqual(profile.initialHeaderLines, 16)
        XCTAssertEqual(profile.port0SizeKB, 256)
        XCTAssertEqual(profile.port1SizeKB, 128)
        XCTAssertEqual(profile.port2SizeKB, 128)
    }

    func testPackedROMExpandsLowNibbleBeforeHighNibble() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let packed: [UInt8] = [0xE6, 0x01, 0x80]
        let status = packed.withUnsafeBufferPointer { buffer in
            hpemu_machine_load_packed_rom(machine, buffer.baseAddress, buffer.count)
        }

        XCTAssertEqual(status, HPEmuStatusOK)
        XCTAssertEqual(hpemu_machine_rom_nibble_count(machine), 6)

        let expected: [UInt8] = [0x6, 0xE, 0x1, 0x0, 0x0, 0x8]
        for (index, expectedNibble) in expected.enumerated() {
            var actual: UInt8 = 0xFF
            XCTAssertEqual(
                hpemu_machine_rom_nibble_at(machine, index, &actual),
                HPEmuStatusOK
            )
            XCTAssertEqual(actual, expectedNibble)
        }
    }

    func testResetRequiresROM() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        XCTAssertEqual(hpemu_machine_reset(machine), HPEmuStatusROMNotLoaded)
    }

    func testRepositoryHP50gROMCanBeLoaded() throws {
        let repositoryRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        let romURL = repositoryRoot
            .appendingPathComponent("emu48")
            .appendingPathComponent("hp4950emurom")
            .appendingPathComponent("rom.49g")
        guard FileManager.default.fileExists(atPath: romURL.path) else {
            throw XCTSkip("A local HP 50g ROM is required for this integration test")
        }
        let packedROM = try Data(contentsOf: romURL, options: [.mappedIfSafe])

        XCTAssertEqual(packedROM.count, 2_097_152)

        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let status = packedROM.withUnsafeBytes { rawBuffer in
            hpemu_machine_load_packed_rom(
                machine,
                rawBuffer.bindMemory(to: UInt8.self).baseAddress,
                rawBuffer.count
            )
        }

        XCTAssertEqual(status, HPEmuStatusOK)
        XCTAssertTrue(hpemu_machine_has_rom(machine))
        XCTAssertEqual(
            hpemu_machine_rom_nibble_count(machine),
            packedROM.count * 2
        )

        let expectedFirstNibbles: [UInt8] = [0x6, 0xE, 0x1, 0x0]
        for (index, expectedNibble) in expectedFirstNibbles.enumerated() {
            var actual: UInt8 = 0xFF
            XCTAssertEqual(
                hpemu_machine_rom_nibble_at(machine, index, &actual),
                HPEmuStatusOK
            )
            XCTAssertEqual(actual, expectedNibble)
        }
    }
}
