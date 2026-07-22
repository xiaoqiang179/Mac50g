import Emu48LegacyCore
import HPEmuCore
import XCTest

final class CoreDifferentialTests: XCTestCase {
    private func packROMNibbles(_ nibbles: [UInt8]) -> [UInt8] {
        precondition(!nibbles.isEmpty)
        precondition(nibbles.allSatisfy { $0 <= 0xF })

        var packed = stride(from: 0, to: nibbles.count, by: 2).map { index in
            let highNibble = index + 1 < nibbles.count ? nibbles[index + 1] : 0
            return nibbles[index] | (highNibble << 4)
        }
        while packed.count & (packed.count - 1) != 0 {
            packed.append(0)
        }
        return packed
    }

    private func words<T>(of value: T) -> [UInt32] {
        withUnsafeBytes(of: value) { bytes in
            Array(bytes.bindMemory(to: UInt32.self))
        }
    }

    func testROMFetchCPUAndResetConfigurationMatchLegacyCore() throws {
        let program: [UInt8] = [
            2, 0xF,
            0, 0xC,
            0, 5,
            6, 3, 0, 0,
            8, 0xE, 0, 0, 0, 0,
            0, 0xD,
            2, 7,
            0, 0xD,
            0, 4,
            8, 0, 0xA
        ]
        let packedROM = packROMNibbles(program)

        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(machine, $0.baseAddress, $0.count)
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(hpemu_machine_reset(machine), HPEmuStatusOK)

        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }

        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x80,
                0x0F
            ),
            HPEmu48LegacyStatusOK
        )
        var memoryConfiguration = HPEmuMemoryConfigurationState()
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &memoryConfiguration),
            HPEmuStatusOK
        )
        memoryConfiguration.port0.basePage = 0x80
        memoryConfiguration.port0.sizeMask = 0x0F
        memoryConfiguration.port0.endPage = 0x8F
        memoryConfiguration.port0.addressConfigured = true
        memoryConfiguration.port0.sizeConfigured = true
        XCTAssertEqual(
            hpemu_machine_restore_memory_configuration(machine, &memoryConfiguration),
            HPEmuStatusOK
        )

        var legacyConfigured = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&legacyConfigured)
        XCTAssertEqual(legacyConfigured.port0BasePage, 0x80)
        XCTAssertEqual(legacyConfigured.port0SizeMask, 0x0F)
        XCTAssertEqual(legacyConfigured.port0EndPage, 0x8F)
        XCTAssertEqual(legacyConfigured.port0AddressConfigured, 1)
        XCTAssertEqual(legacyConfigured.port0SizeConfigured, 1)
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &memoryConfiguration),
            HPEmuStatusOK
        )
        XCTAssertEqual(memoryConfiguration.port0.basePage, 0x80)
        XCTAssertEqual(memoryConfiguration.port0.sizeMask, 0x0F)
        XCTAssertEqual(memoryConfiguration.port0.endPage, 0x8F)
        XCTAssertTrue(memoryConfiguration.port0.addressConfigured)
        XCTAssertTrue(memoryConfiguration.port0.sizeConfigured)

        let expectedNextPC: [UInt32] = [2, 4, 6, 10, 16, 18, 20, 22, 24, 27]
        let expectedCycleDelta: [UInt64] = [2, 3, 3, 11, 14, 3, 2, 3, 3, 6]
        let expectedCycles: [UInt64] = [2, 5, 8, 19, 33, 36, 38, 41, 44, 50]
        let expectedInstructionLength: [UInt8] = [2, 2, 2, 4, 6, 2, 2, 2, 2, 3]
        let expectedOpcodePrefix: [UInt8] = [2, 0, 0, 6, 8, 0, 2, 0, 0, 8]
        let expectedNibblePointer: [UInt8] = [0xF, 0, 0, 0, 0, 0xF, 7, 6, 6, 6]
        let expectedCarry = [false, true, true, true, true, true, true, false, false, false]
        let expectedDecimal = [false, false, true, true, true, true, true, true, false, false]
        let expectedReturnStackPointer: [UInt32] = [0, 0, 0, 0, 1, 1, 1, 1, 1, 1]
        let expectedReturnStackTop: [UInt32] = [0, 0, 0, 0, 16, 16, 16, 16, 16, 16]

        for stepIndex in expectedNextPC.indices {
            var legacyBefore = HPEmu48LegacyProbeState()
            hpemu48_legacy_probe_copy_state(&legacyBefore)
            var migratedBefore = HPEmuCPUState()
            XCTAssertEqual(
                hpemu_machine_copy_cpu_state(machine, &migratedBefore),
                HPEmuStatusOK
            )
            let context = "step \(stepIndex), PC 0x\(String(legacyBefore.programCounter, radix: 16))"
            XCTAssertEqual(
                migratedBefore.programCounter,
                legacyBefore.programCounter,
                context
            )

            var legacyWindow = [UInt8](repeating: 0xFF, count: 21)
            XCTAssertEqual(
                legacyWindow.withUnsafeMutableBufferPointer {
                    hpemu48_legacy_probe_peek_memory(
                        legacyBefore.programCounter,
                        $0.baseAddress,
                        $0.count
                    )
                },
                HPEmu48LegacyStatusOK,
                context
            )
            var migratedWindow = [UInt8](repeating: 0xFF, count: 21)
            XCTAssertEqual(
                migratedWindow.withUnsafeMutableBufferPointer {
                    hpemu_machine_fetch_rom_nibbles(
                        machine,
                        migratedBefore.programCounter,
                        $0.baseAddress,
                        $0.count
                    )
                },
                HPEmuStatusOK,
                context
            )
            XCTAssertEqual(migratedWindow, legacyWindow, context)

            var legacyStep = HPEmu48LegacyStepResult()
            XCTAssertEqual(
                hpemu48_legacy_step(&legacyStep),
                HPEmu48LegacyStatusOK,
                context
            )
            var migratedStep = HPEmuStepResult()
            XCTAssertEqual(
                hpemu_machine_step(machine, &migratedStep),
                HPEmuStatusOK,
                context
            )

            var legacyAfter = HPEmu48LegacyProbeState()
            hpemu48_legacy_probe_copy_state(&legacyAfter)
            var migratedAfter = HPEmuCPUState()
            XCTAssertEqual(
                hpemu_machine_copy_cpu_state(machine, &migratedAfter),
                HPEmuStatusOK,
                context
            )

            XCTAssertEqual(migratedStep.programCounter, legacyStep.programCounter, context)
            XCTAssertEqual(migratedStep.opcodePrefix, legacyStep.opcodePrefix, context)
            XCTAssertEqual(legacyStep.opcodePrefix, expectedOpcodePrefix[stepIndex], context)
            XCTAssertEqual(migratedStep.cycleDelta, legacyStep.cycleDelta, context)
            XCTAssertEqual(
                migratedStep.instructionNibbleCount,
                expectedInstructionLength[stepIndex],
                context
            )
            XCTAssertEqual(legacyStep.nextProgramCounter, expectedNextPC[stepIndex], context)
            XCTAssertEqual(migratedAfter.programCounter, expectedNextPC[stepIndex], context)
            XCTAssertEqual(legacyStep.cycleDelta, expectedCycleDelta[stepIndex], context)
            XCTAssertEqual(legacyAfter.cycles, expectedCycles[stepIndex], context)
            XCTAssertEqual(migratedAfter.cycles, expectedCycles[stepIndex], context)
            XCTAssertEqual(legacyAfter.nibblePointer, expectedNibblePointer[stepIndex], context)
            XCTAssertEqual(migratedAfter.nibblePointer, expectedNibblePointer[stepIndex], context)
            XCTAssertEqual(legacyAfter.carry != 0, expectedCarry[stepIndex], context)
            XCTAssertEqual(migratedAfter.carry, expectedCarry[stepIndex], context)
            XCTAssertEqual(legacyAfter.decimalMode != 0, expectedDecimal[stepIndex], context)
            XCTAssertEqual(migratedAfter.decimalMode, expectedDecimal[stepIndex], context)
            XCTAssertEqual(
                migratedAfter.returnStackPointer,
                legacyAfter.returnStackPointer,
                context
            )
            XCTAssertEqual(
                legacyAfter.returnStackPointer,
                expectedReturnStackPointer[stepIndex],
                context
            )
            let migratedReturnStack = words(of: migratedAfter.returnStack)
            let legacyReturnStack = words(of: legacyAfter.returnStack)
            XCTAssertEqual(
                migratedReturnStack,
                legacyReturnStack,
                context
            )
            XCTAssertEqual(legacyReturnStack[0], expectedReturnStackTop[stepIndex], context)
        }

        var legacyAfterReset = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&legacyAfterReset)
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &memoryConfiguration),
            HPEmuStatusOK
        )
        XCTAssertEqual(memoryConfiguration.ioBase, legacyAfterReset.ioBase)
        XCTAssertEqual(memoryConfiguration.ioConfigured, legacyAfterReset.ioConfigured != 0)
        XCTAssertEqual(memoryConfiguration.port0.basePage, legacyAfterReset.port0BasePage)
        XCTAssertEqual(memoryConfiguration.port0.sizeMask, legacyAfterReset.port0SizeMask)
        XCTAssertEqual(memoryConfiguration.port0.endPage, legacyAfterReset.port0EndPage)
        XCTAssertEqual(
            memoryConfiguration.port0.addressConfigured,
            legacyAfterReset.port0AddressConfigured != 0
        )
        XCTAssertEqual(
            memoryConfiguration.port0.sizeConfigured,
            legacyAfterReset.port0SizeConfigured != 0
        )
        XCTAssertEqual(memoryConfiguration.ioBase, 0x100000)
        XCTAssertFalse(memoryConfiguration.ioConfigured)
        XCTAssertEqual(memoryConfiguration.port0.basePage, 0)
        XCTAssertEqual(memoryConfiguration.port0.sizeMask, 0)
        XCTAssertEqual(memoryConfiguration.port0.endPage, 0)
        XCTAssertFalse(memoryConfiguration.port0.addressConfigured)
        XCTAssertFalse(memoryConfiguration.port0.sizeConfigured)
        XCTAssertEqual(legacyAfterReset.port0BasePage, 0)
        XCTAssertEqual(legacyAfterReset.port0SizeMask, 0)
        XCTAssertEqual(legacyAfterReset.port0EndPage, 0)
    }
}
