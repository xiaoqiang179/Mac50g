import Emu48LegacyCore
import Foundation
import XCTest

final class Emu48LegacyCoreTests: XCTestCase {
    private func execute(_ nibbles: [UInt8]) -> HPEmu48LegacyProbeState {
        precondition(nibbles.count <= 21)
        var window = nibbles + [UInt8](repeating: 0, count: 21 - nibbles.count)
        window.withUnsafeMutableBufferPointer {
            hpemu48_legacy_eval_opcode($0.baseAddress)
        }
        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        return state
    }

    override func setUp() {
        super.setUp()
        hpemu48_legacy_probe_reset()
    }

    func testRealROMExecutionAPIsValidateArgumentsAndState() {
        hpemu48_legacy_unload_rom()
        var result = HPEmu48LegacyStepResult()
        XCTAssertEqual(
            hpemu48_legacy_step(&result),
            HPEmu48LegacyStatusROMNotLoaded
        )
        XCTAssertEqual(
            hpemu48_legacy_step(nil),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(nil, 0),
            HPEmu48LegacyStatusInvalidArgument
        )
        let nonPowerOfTwoROM: [UInt8] = [0, 0, 0]
        XCTAssertEqual(
            nonPowerOfTwoROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom(nil, $0.count)
            },
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            nonPowerOfTwoROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testOriginalDispatcherExecutesBootControlFlowInstructions() {
        var state = execute([6, 0xE, 1, 0])
        XCTAssertEqual(state.programCounter, 0x1F)
        XCTAssertEqual(state.cycles, 11)

        state = execute([8, 0xE, 0xA, 2, 1, 0])
        XCTAssertEqual(state.programCounter, 0x14F)
        XCTAssertEqual(state.cycles, 25)
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 0x25)

        state = execute([8, 0, 0xA])
        XCTAssertEqual(state.programCounter, 0x152)
        XCTAssertEqual(state.cycles, 31)
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 0x25)
    }

    func testOriginalDispatcherExecutesLCHEXWithoutNewHandler() {
        _ = execute([2, 0])
        let state = execute([3, 4, 0, 0, 1, 0, 0])

        XCTAssertEqual(state.programCounter, 9)
        XCTAssertEqual(state.cycles, 9)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.registerC.0, 0)
        XCTAssertEqual(state.registerC.1, 0)
        XCTAssertEqual(state.registerC.2, 1)
        XCTAssertEqual(state.registerC.3, 0)
        XCTAssertEqual(state.registerC.4, 0)
    }

    func testRepositoryROMExecutesThroughInitialMemoryConfiguration() throws {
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
        XCTAssertEqual(
            packedROM.withUnsafeBytes {
                hpemu48_legacy_load_packed_rom(
                    $0.bindMemory(to: UInt8.self).baseAddress,
                    $0.count
                )
            },
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }

        let expected: [(UInt32, UInt32, UInt8, UInt64)] = [
            (0x000, 0x01F, 6, 11),
            (0x01F, 0x14F, 8, 14),
            (0x14F, 0x152, 8, 6),
            (0x152, 0x154, 2, 2),
            (0x154, 0x15B, 3, 7),
            (0x15B, 0x15E, 8, 11),
            (0x15E, 0x165, 3, 7),
            (0x165, 0x168, 8, 11),
            (0x168, 0x16B, 8, 11),
            (0x16B, 0x025, 0, 9)
        ]
        for (pc, nextPC, prefix, cycles) in expected {
            var result = HPEmu48LegacyStepResult()
            XCTAssertEqual(
                hpemu48_legacy_step(&result),
                HPEmu48LegacyStatusOK
            )
            XCTAssertEqual(result.programCounter, pc)
            XCTAssertEqual(result.nextProgramCounter, nextPC)
            XCTAssertEqual(result.opcodePrefix, prefix)
            XCTAssertEqual(result.cycleDelta, cycles)
            XCTAssertEqual(result.shutdown, 0)
        }

        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(state.programCounter, 0x25)
        XCTAssertEqual(state.cycles, 89)
        XCTAssertEqual(state.returnStackPointer, 0)
        XCTAssertEqual(state.ioConfigured, 1)
        XCTAssertEqual(state.ioBase, 0x100)
        XCTAssertEqual(state.port0SizeConfigured, 1)
        XCTAssertEqual(state.port0AddressConfigured, 1)
        XCTAssertEqual(state.port0BasePage, 0x80)
        XCTAssertEqual(state.port0SizeMask, 0x7F)
        XCTAssertEqual(state.port0EndPage, 0xFF)
    }

    func testRepositoryROMSustainsExecutionAfterInitialConfiguration() throws {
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
        XCTAssertEqual(
            packedROM.withUnsafeBytes {
                hpemu48_legacy_load_packed_rom(
                    $0.bindMemory(to: UInt8.self).baseAddress,
                    $0.count
                )
            },
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }

        var executedSteps = 0
        for _ in 0..<100_000 {
            var result = HPEmu48LegacyStepResult()
            XCTAssertEqual(
                hpemu48_legacy_step(&result),
                HPEmu48LegacyStatusOK
            )
            XCTAssertFalse(
                result.nextProgramCounter == result.programCounter &&
                    result.cycleDelta == 0,
                "Legacy host bridge stalled at PC 0x\(String(result.programCounter, radix: 16))"
            )
            executedSteps += 1
            if result.shutdown != 0 {
                break
            }
        }

        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertGreaterThan(executedSteps, 10)
        XCTAssertGreaterThan(state.cycles, 89)
    }
}
