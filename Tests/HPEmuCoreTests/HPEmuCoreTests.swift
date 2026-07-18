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

    func testResetClearsPerMachineCPUState() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let packed: [UInt8] = [0xE6]
        XCTAssertEqual(
            packed.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(
                    machine,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(hpemu_machine_reset(machine), HPEmuStatusOK)

        var state = HPEmuCPUState()
        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &state),
            HPEmuStatusOK
        )
        XCTAssertEqual(state.programCounter, 0)
        XCTAssertEqual(state.returnStackPointer, 0)
        XCTAssertEqual(state.cycles, 0)
        XCTAssertFalse(state.carry)
        XCTAssertFalse(state.decimalMode)
    }

    func testNibblePackingUsesLeastSignificantNibbleFirst() {
        let nibbles: [UInt8] = [0x6, 0xE, 0x1, 0x0]
        var value: UInt64 = 0

        XCTAssertEqual(
            nibbles.withUnsafeBufferPointer {
                hpemu_nibbles_pack64($0.baseAddress, $0.count, &value)
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(value, 0x01E6)

        var unpacked = [UInt8](repeating: 0, count: nibbles.count)
        XCTAssertEqual(
            unpacked.withUnsafeMutableBufferPointer {
                hpemu_nibbles_unpack64(value, $0.baseAddress, $0.count)
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(unpacked, nibbles)
    }

    func testHexAdditionPropagatesCarryAcrossField() {
        var destination: [UInt8] = [0xF, 0xF, 0xF]
        let source: [UInt8] = [0x1, 0x0, 0x0]
        var carry = false

        let status = destination.withUnsafeMutableBufferPointer { destinationBuffer in
            source.withUnsafeBufferPointer { sourceBuffer in
                hpemu_nibbles_add(
                    destinationBuffer.baseAddress,
                    sourceBuffer.baseAddress,
                    destinationBuffer.count,
                    false,
                    &carry
                )
            }
        }

        XCTAssertEqual(status, HPEmuStatusOK)
        XCTAssertEqual(destination, [0, 0, 0])
        XCTAssertTrue(carry)
    }

    func testDecimalAdditionAndSubtractionMatchSaturnFieldSemantics() {
        var destination: [UInt8] = [9, 9, 9]
        let one: [UInt8] = [1, 0, 0]
        var carry = false

        XCTAssertEqual(
            destination.withUnsafeMutableBufferPointer { destinationBuffer in
                one.withUnsafeBufferPointer { sourceBuffer in
                    hpemu_nibbles_add(
                        destinationBuffer.baseAddress,
                        sourceBuffer.baseAddress,
                        destinationBuffer.count,
                        true,
                        &carry
                    )
                }
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(destination, [0, 0, 0])
        XCTAssertTrue(carry)

        var borrow = false
        XCTAssertEqual(
            destination.withUnsafeMutableBufferPointer { destinationBuffer in
                one.withUnsafeBufferPointer { sourceBuffer in
                    hpemu_nibbles_subtract(
                        destinationBuffer.baseAddress,
                        sourceBuffer.baseAddress,
                        destinationBuffer.count,
                        true,
                        &borrow
                    )
                }
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(destination, [9, 9, 9])
        XCTAssertTrue(borrow)
    }

    func testDecimalSubtractionPreservesEmu48InvalidDigitRule() {
        var destination: [UInt8] = [0]
        let source: [UInt8] = [0xF]
        var borrow = false

        XCTAssertEqual(
            destination.withUnsafeMutableBufferPointer { destinationBuffer in
                source.withUnsafeBufferPointer { sourceBuffer in
                    hpemu_nibbles_subtract(
                        destinationBuffer.baseAddress,
                        sourceBuffer.baseAddress,
                        1,
                        true,
                        &borrow
                    )
                }
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(destination, [3])
        XCTAssertTrue(borrow)
    }
}
