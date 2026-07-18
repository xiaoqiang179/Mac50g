import Foundation
import HPEmuCore
import XCTest

final class HPEmuCoreTests: XCTestCase {
    private func bytes(of state: inout HPEmuCPUState) -> [UInt8] {
        withUnsafeBytes(of: &state) { Array($0) }
    }

    private func bytes(
        of state: inout HPEmuMemoryConfigurationState
    ) -> [UInt8] {
        withUnsafeBytes(of: &state) { Array($0) }
    }

    private func makeBankedROM() -> [UInt8] {
        let packedBytesPerBank = 0x40000 / 2
        return (0..<16).flatMap { bank in
            let nibble = UInt8(bank)
            return [UInt8](
                repeating: nibble | (nibble << 4),
                count: packedBytesPerBank
            )
        }
    }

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

    private func executeProgram(
        nibbles: [UInt8],
        stepCount: Int
    ) throws -> (HPEmuCPUState, [HPEmuStepResult]) {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let packedROM = packROMNibbles(nibbles)
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(
                    machine,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )

        var results: [HPEmuStepResult] = []
        for _ in 0..<stepCount {
            var result = HPEmuStepResult()
            XCTAssertEqual(hpemu_machine_step(machine, &result), HPEmuStatusOK)
            results.append(result)
        }

        var state = HPEmuCPUState()
        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &state),
            HPEmuStatusOK
        )
        return (state, results)
    }

    private func assertField(
        selector: UInt8,
        pointer: UInt8 = 0,
        start: UInt8,
        count: UInt8,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        var range = HPEmuSaturnFieldRange()
        XCTAssertEqual(
            hpemu_saturn_resolve_field(selector, pointer, &range),
            HPEmuStatusOK,
            file: file,
            line: line
        )
        XCTAssertEqual(range.start, start, file: file, line: line)
        XCTAssertEqual(range.count, count, file: file, line: line)
    }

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

    func testMemoryConfigurationStateHasStableLayout() {
        XCTAssertEqual(MemoryLayout<HPEmuModuleConfigurationState>.size, 8)
        XCTAssertEqual(MemoryLayout<HPEmuModuleConfigurationState>.stride, 8)
        XCTAssertEqual(MemoryLayout<HPEmuMemoryConfigurationState>.size, 40)
        XCTAssertEqual(MemoryLayout<HPEmuMemoryConfigurationState>.stride, 40)
    }

    func testMemoryConfigurationCopyRestoreAndHardReset() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        var initial = HPEmuMemoryConfigurationState()
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &initial),
            HPEmuStatusOK
        )
        XCTAssertFalse(initial.ioConfigured)
        XCTAssertEqual(initial.ioBase, 0x100000)

        func module(
            base: UInt8,
            size: UInt8,
            end: UInt8
        ) -> HPEmuModuleConfigurationState {
            var state = HPEmuModuleConfigurationState()
            state.basePage = base
            state.sizeMask = size
            state.endPage = end
            state.addressConfigured = true
            state.sizeConfigured = true
            return state
        }

        var restored = HPEmuMemoryConfigurationState()
        restored.ioBase = 0x12340
        restored.ioConfigured = true
        restored.port0 = module(base: 0x10, size: 0x0F, end: 0x1F)
        restored.bankSelect = module(base: 0x20, size: 0x03, end: 0x23)
        restored.port1 = module(base: 0x30, size: 0x07, end: 0x37)
        restored.port2 = module(base: 0x40, size: 0x1F, end: 0x5F)

        XCTAssertEqual(
            hpemu_machine_restore_memory_configuration(machine, &restored),
            HPEmuStatusOK
        )
        var copied = HPEmuMemoryConfigurationState()
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &copied),
            HPEmuStatusOK
        )
        XCTAssertEqual(copied.ioBase, restored.ioBase)
        XCTAssertEqual(copied.ioConfigured, restored.ioConfigured)
        XCTAssertEqual(copied.port0.basePage, restored.port0.basePage)
        XCTAssertEqual(copied.port0.sizeMask, restored.port0.sizeMask)
        XCTAssertEqual(copied.port0.endPage, restored.port0.endPage)
        XCTAssertEqual(
            copied.port0.addressConfigured,
            restored.port0.addressConfigured
        )
        XCTAssertEqual(copied.port0.sizeConfigured, restored.port0.sizeConfigured)
        for (actual, expected) in [
            (copied.bankSelect, restored.bankSelect),
            (copied.port1, restored.port1),
            (copied.port2, restored.port2)
        ] {
            XCTAssertEqual(actual.basePage, expected.basePage)
            XCTAssertEqual(actual.sizeMask, expected.sizeMask)
            XCTAssertEqual(actual.endPage, expected.endPage)
            XCTAssertEqual(actual.addressConfigured, expected.addressConfigured)
            XCTAssertEqual(actual.sizeConfigured, expected.sizeConfigured)
        }

        let packed: [UInt8] = [0xE6]
        XCTAssertEqual(
            packed.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(machine, $0.baseAddress, $0.count)
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(hpemu_machine_reset(machine), HPEmuStatusOK)
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &copied),
            HPEmuStatusOK
        )
        XCTAssertFalse(copied.ioConfigured)
        XCTAssertEqual(copied.ioBase, 0x100000)
        for moduleState in [
            copied.port0,
            copied.bankSelect,
            copied.port1,
            copied.port2
        ] {
            XCTAssertFalse(moduleState.addressConfigured)
            XCTAssertFalse(moduleState.sizeConfigured)
            XCTAssertEqual(moduleState.basePage, 0)
            XCTAssertEqual(moduleState.sizeMask, 0)
            XCTAssertEqual(moduleState.endPage, 0)
        }
    }

    func testMemoryConfigurationAPIsValidateArguments() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        var state = HPEmuMemoryConfigurationState()
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(nil, &state),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, nil),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_machine_restore_memory_configuration(nil, &state),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_machine_restore_memory_configuration(machine, nil),
            HPEmuStatusInvalidArgument
        )
    }

    func testHP50gROMFetchSelectsEmu48BankViews() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let packedROM = makeBankedROM()
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(
                    machine,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )

        var defaultViews = [UInt8](repeating: 0xFF, count: 2)
        XCTAssertEqual(
            defaultViews.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x3FFFF,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(defaultViews, [0, 0])

        XCTAssertEqual(
            hpemu_machine_set_rom_bank_address(machine, 0x46),
            HPEmuStatusOK
        )

        var lowerView = [UInt8](repeating: 0xFF, count: 2)
        XCTAssertEqual(
            lowerView.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x00000,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(lowerView, [2, 2])

        var upperView = [UInt8](repeating: 0xFF, count: 2)
        XCTAssertEqual(
            upperView.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x140000,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(upperView, [3, 3])

        var viewBoundaries = [UInt8](repeating: 0xFF, count: 4)
        XCTAssertEqual(
            viewBoundaries.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x3FFFF,
                    $0.baseAddress,
                    2
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(Array(viewBoundaries[0..<2]), [2, 3])
        XCTAssertEqual(
            viewBoundaries.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x7FFFF,
                    $0.baseAddress?.advanced(by: 2),
                    2
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(Array(viewBoundaries[2..<4]), [3, 2])

        XCTAssertEqual(hpemu_machine_reset(machine), HPEmuStatusOK)
        XCTAssertEqual(
            defaultViews.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x3FFFF,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(defaultViews, [0, 0])
    }

    func testHP50gROMFetchWrapsTwentyBitAddressSpace() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let packedROM = makeBankedROM()
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(
                    machine,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(
            hpemu_machine_set_rom_bank_address(machine, 0x46),
            HPEmuStatusOK
        )

        var fetched = [UInt8](repeating: 0xFF, count: 2)
        XCTAssertEqual(
            fetched.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0xFFFFF,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(fetched, [3, 2])
    }

    func testHP50gROMFetchValidatesArgumentsAndState() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        var destination: UInt8 = 0xAA
        XCTAssertEqual(
            hpemu_machine_set_rom_bank_address(nil, 0),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_machine_fetch_rom_nibbles(nil, 0, &destination, 1),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_machine_fetch_rom_nibbles(machine, 0, nil, 1),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_machine_fetch_rom_nibbles(machine, 0, &destination, 1),
            HPEmuStatusROMNotLoaded
        )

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
        XCTAssertEqual(
            hpemu_machine_fetch_rom_nibbles(machine, 0, &destination, 0),
            HPEmuStatusOK
        )
        XCTAssertEqual(destination, 0xAA)
    }

    func testStepValidatesArgumentsAndRequiresROM() throws {
        XCTAssertEqual(MemoryLayout<HPEmuStepResult>.size, 16)
        XCTAssertEqual(MemoryLayout<HPEmuStepResult>.stride, 16)

        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        var result = HPEmuStepResult()
        result.programCounter = 0xFFFFF
        result.cycleDelta = 99
        result.opcodePrefix = 0xF
        result.fetchedNibbleCount = 9
        result.instructionNibbleCount = 9
        result.reserved = 0xFF

        XCTAssertEqual(
            hpemu_machine_step(nil, &result),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_machine_step(machine, nil),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_machine_step(machine, &result),
            HPEmuStatusROMNotLoaded
        )
        XCTAssertEqual(result.programCounter, 0)
        XCTAssertEqual(result.cycleDelta, 0)
        XCTAssertEqual(result.opcodePrefix, 0)
        XCTAssertEqual(result.fetchedNibbleCount, 0)
        XCTAssertEqual(result.instructionNibbleCount, 0)
        XCTAssertEqual(result.reserved, 0)
    }

    func testStepRejectsUnsupportedProfileWithoutChangingState() throws {
        var profile = try XCTUnwrap(hpemu_profile_hp50g()).pointee
        profile.modelCode = UInt8(ascii: "S")
        let machine = try XCTUnwrap(hpemu_machine_create(&profile))
        defer { hpemu_machine_destroy(machine) }

        let packedROM: [UInt8] = [0xE6]
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(
                    machine,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )

        var stateBefore = HPEmuCPUState()
        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &stateBefore),
            HPEmuStatusOK
        )
        let stateBytesBefore = bytes(of: &stateBefore)
        var result = HPEmuStepResult()
        result.cycleDelta = 99
        result.programCounter = 0xFFFFF
        result.opcodePrefix = 0xF
        result.fetchedNibbleCount = 9
        result.instructionNibbleCount = 9
        result.reserved = 0xFF

        XCTAssertEqual(
            hpemu_machine_step(machine, &result),
            HPEmuStatusNotImplemented
        )
        XCTAssertEqual(result.cycleDelta, 0)
        XCTAssertEqual(result.programCounter, 0)
        XCTAssertEqual(result.opcodePrefix, 0)
        XCTAssertEqual(result.fetchedNibbleCount, 0)
        XCTAssertEqual(result.instructionNibbleCount, 0)
        XCTAssertEqual(result.reserved, 0)

        var stateAfter = HPEmuCPUState()
        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &stateAfter),
            HPEmuStatusOK
        )
        XCTAssertEqual(bytes(of: &stateAfter), stateBytesBefore)
    }

    func testStepFetchesUnsupportedOpcodePrefixesWithoutCommittingState() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())

        for prefix in UInt8(0)...UInt8(15) where prefix != 2 && prefix != 6 {
            let machine = try XCTUnwrap(hpemu_machine_create(profile))
            defer { hpemu_machine_destroy(machine) }

            let packedROM: [UInt8] = prefix == 0 ? [0x60] : [prefix]
            XCTAssertEqual(
                packedROM.withUnsafeBufferPointer {
                    hpemu_machine_load_packed_rom(
                        machine,
                        $0.baseAddress,
                        $0.count
                    )
                },
                HPEmuStatusOK
            )

            var stateBefore = HPEmuCPUState()
            XCTAssertEqual(
                hpemu_machine_copy_cpu_state(machine, &stateBefore),
                HPEmuStatusOK
            )
            let stateBytesBefore = bytes(of: &stateBefore)

            var result = HPEmuStepResult()
            XCTAssertEqual(
                hpemu_machine_step(machine, &result),
                HPEmuStatusNotImplemented
            )
            XCTAssertEqual(result.programCounter, 0)
            XCTAssertEqual(result.cycleDelta, 0)
            XCTAssertEqual(result.opcodePrefix, prefix)
            XCTAssertEqual(
                result.fetchedNibbleCount,
                UInt8(HPEmuMaximumInstructionNibbleCount)
            )
            XCTAssertEqual(result.instructionNibbleCount, 0)

            var stateAfter = HPEmuCPUState()
            XCTAssertEqual(
                hpemu_machine_copy_cpu_state(machine, &stateAfter),
                HPEmuStatusOK
            )
            XCTAssertEqual(bytes(of: &stateAfter), stateBytesBefore)
        }
    }

    func testUnsupportedZeroGroupOpcodesDoNotCommitState() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())

        for secondNibble in UInt8(0)...UInt8(15)
            where ![UInt8(0x4), 0x5, 0xC, 0xD].contains(secondNibble)
        {
            let machine = try XCTUnwrap(hpemu_machine_create(profile))
            let packedROM = [secondNibble << 4]
            XCTAssertEqual(
                packedROM.withUnsafeBufferPointer {
                    hpemu_machine_load_packed_rom(
                        machine,
                        $0.baseAddress,
                        $0.count
                    )
                },
                HPEmuStatusOK
            )

            var stateBefore = HPEmuCPUState()
            XCTAssertEqual(
                hpemu_machine_copy_cpu_state(machine, &stateBefore),
                HPEmuStatusOK
            )
            let stateBytesBefore = bytes(of: &stateBefore)
            var result = HPEmuStepResult()
            XCTAssertEqual(
                hpemu_machine_step(machine, &result),
                HPEmuStatusNotImplemented
            )
            XCTAssertEqual(result.programCounter, 0)
            XCTAssertEqual(result.opcodePrefix, 0)
            XCTAssertEqual(result.cycleDelta, 0)
            XCTAssertEqual(result.instructionNibbleCount, 0)

            var stateAfter = HPEmuCPUState()
            XCTAssertEqual(
                hpemu_machine_copy_cpu_state(machine, &stateAfter),
                HPEmuStatusOK
            )
            XCTAssertEqual(bytes(of: &stateAfter), stateBytesBefore)
            hpemu_machine_destroy(machine)
        }
    }

    func testStepUsesAndPreservesCurrentROMBankWhenNotImplemented() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let packedROM = makeBankedROM()
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(
                    machine,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(
            hpemu_machine_set_rom_bank_address(machine, 0x2E),
            HPEmuStatusOK
        )

        var result = HPEmuStepResult()
        XCTAssertEqual(
            hpemu_machine_step(machine, &result),
            HPEmuStatusNotImplemented
        )
        XCTAssertEqual(result.opcodePrefix, 1)

        var fetched: UInt8 = 0xFF
        XCTAssertEqual(
            hpemu_machine_fetch_rom_nibbles(machine, 0, &fetched, 1),
            HPEmuStatusOK
        )
        XCTAssertEqual(fetched, 1)
        XCTAssertEqual(
            hpemu_machine_fetch_rom_nibbles(machine, 0x40000, &fetched, 1),
            HPEmuStatusOK
        )
        XCTAssertEqual(fetched, 7)
    }

    func testSetNibblePointerImmediatesMatchEmu48() throws {
        for immediate in UInt8(0)...UInt8(15) {
            let (state, results) = try executeProgram(
                nibbles: [2, immediate],
                stepCount: 1
            )
            let result = try XCTUnwrap(results.first)

            XCTAssertEqual(state.programCounter, 2)
            XCTAssertEqual(state.cycles, 2)
            XCTAssertEqual(state.nibblePointer, immediate)
            XCTAssertFalse(state.carry)
            XCTAssertEqual(result.programCounter, 0)
            XCTAssertEqual(result.cycleDelta, 2)
            XCTAssertEqual(result.opcodePrefix, 2)
            XCTAssertEqual(result.instructionNibbleCount, 2)
        }

        let (carryState, carryResults) = try executeProgram(
            nibbles: [2, 15, 0, 0xC, 2, 3],
            stepCount: 3
        )
        XCTAssertEqual(carryState.programCounter, 6)
        XCTAssertEqual(carryState.cycles, 7)
        XCTAssertEqual(carryState.nibblePointer, 3)
        XCTAssertTrue(carryState.carry)
        XCTAssertFalse(carryState.decimalMode)
        XCTAssertEqual(carryState.hardwareStatus, 0)
        XCTAssertEqual(carryState.dataPointer0, 0)
        XCTAssertEqual(carryState.dataPointer1, 0)
        XCTAssertEqual(carryState.returnStackPointer, 0)
        XCTAssertEqual(carryResults.map(\.cycleDelta), [2, 3, 2])
    }

    func testIncrementNibblePointerHandlesNormalAndOverflowCases() throws {
        let (normalState, normalResults) = try executeProgram(
            nibbles: [2, 3, 0, 0xC],
            stepCount: 2
        )
        XCTAssertEqual(normalState.programCounter, 4)
        XCTAssertEqual(normalState.cycles, 5)
        XCTAssertEqual(normalState.nibblePointer, 4)
        XCTAssertFalse(normalState.carry)
        XCTAssertEqual(normalResults.map(\.cycleDelta), [2, 3])
        XCTAssertEqual(normalResults.map(\.instructionNibbleCount), [2, 2])
        XCTAssertEqual(normalResults.map(\.programCounter), [0, 2])
        XCTAssertEqual(normalResults.map(\.opcodePrefix), [2, 0])
        XCTAssertTrue(
            normalResults.allSatisfy {
                $0.fetchedNibbleCount == UInt8(HPEmuMaximumInstructionNibbleCount)
            }
        )

        let (overflowState, _) = try executeProgram(
            nibbles: [2, 15, 0, 0xC],
            stepCount: 2
        )
        XCTAssertEqual(overflowState.programCounter, 4)
        XCTAssertEqual(overflowState.cycles, 5)
        XCTAssertEqual(overflowState.nibblePointer, 0)
        XCTAssertTrue(overflowState.carry)

        let (clearCarryState, _) = try executeProgram(
            nibbles: [2, 15, 0, 0xC, 2, 3, 0, 0xC],
            stepCount: 4
        )
        XCTAssertEqual(clearCarryState.nibblePointer, 4)
        XCTAssertFalse(clearCarryState.carry)
    }

    func testDecrementNibblePointerHandlesNormalAndUnderflowCases() throws {
        let (normalState, normalResults) = try executeProgram(
            nibbles: [2, 3, 0, 0xD],
            stepCount: 2
        )
        XCTAssertEqual(normalState.programCounter, 4)
        XCTAssertEqual(normalState.cycles, 5)
        XCTAssertEqual(normalState.nibblePointer, 2)
        XCTAssertFalse(normalState.carry)
        XCTAssertEqual(normalResults.map(\.cycleDelta), [2, 3])
        XCTAssertEqual(normalResults.map(\.instructionNibbleCount), [2, 2])
        XCTAssertEqual(normalResults.map(\.programCounter), [0, 2])
        XCTAssertEqual(normalResults.map(\.opcodePrefix), [2, 0])
        XCTAssertTrue(
            normalResults.allSatisfy {
                $0.fetchedNibbleCount == UInt8(HPEmuMaximumInstructionNibbleCount)
            }
        )

        let (underflowState, _) = try executeProgram(
            nibbles: [2, 0, 0, 0xD],
            stepCount: 2
        )
        XCTAssertEqual(underflowState.programCounter, 4)
        XCTAssertEqual(underflowState.cycles, 5)
        XCTAssertEqual(underflowState.nibblePointer, 15)
        XCTAssertTrue(underflowState.carry)

        let (clearCarryState, _) = try executeProgram(
            nibbles: [2, 0, 0, 0xD, 2, 3, 0, 0xD],
            stepCount: 4
        )
        XCTAssertEqual(clearCarryState.nibblePointer, 2)
        XCTAssertFalse(clearCarryState.carry)
    }

    func testSetDecimalAndHexModesMatchEmu48() throws {
        let (decimalState, decimalResults) = try executeProgram(
            nibbles: [2, 15, 0, 0xC, 0, 0x5],
            stepCount: 3
        )
        XCTAssertEqual(decimalState.programCounter, 6)
        XCTAssertEqual(decimalState.cycles, 8)
        XCTAssertEqual(decimalState.nibblePointer, 0)
        XCTAssertTrue(decimalState.carry)
        XCTAssertTrue(decimalState.decimalMode)
        XCTAssertEqual(decimalState.hardwareStatus, 0)
        XCTAssertEqual(decimalState.dataPointer0, 0)
        XCTAssertEqual(decimalState.dataPointer1, 0)
        XCTAssertEqual(decimalState.returnStackPointer, 0)
        XCTAssertEqual(decimalResults.map(\.programCounter), [0, 2, 4])
        XCTAssertEqual(decimalResults.map(\.cycleDelta), [2, 3, 3])
        XCTAssertEqual(decimalResults.map(\.opcodePrefix), [2, 0, 0])
        XCTAssertTrue(
            decimalResults.allSatisfy {
                $0.instructionNibbleCount == 2 &&
                    $0.fetchedNibbleCount == UInt8(HPEmuMaximumInstructionNibbleCount)
            }
        )

        let (hexState, hexResults) = try executeProgram(
            nibbles: [2, 15, 0, 0xC, 0, 0x5, 0, 0x4],
            stepCount: 4
        )
        XCTAssertEqual(hexState.programCounter, 8)
        XCTAssertEqual(hexState.cycles, 11)
        XCTAssertEqual(hexState.nibblePointer, 0)
        XCTAssertTrue(hexState.carry)
        XCTAssertFalse(hexState.decimalMode)
        XCTAssertEqual(hexState.hardwareStatus, 0)
        XCTAssertEqual(hexResults.map(\.programCounter), [0, 2, 4, 6])
        XCTAssertEqual(hexResults.map(\.cycleDelta), [2, 3, 3, 3])
        XCTAssertTrue(hexResults.allSatisfy { $0.instructionNibbleCount == 2 })

        let (repeatedDecimalState, repeatedDecimalResults) = try executeProgram(
            nibbles: [0, 0x5, 0, 0x5],
            stepCount: 2
        )
        XCTAssertEqual(repeatedDecimalState.programCounter, 4)
        XCTAssertEqual(repeatedDecimalState.cycles, 6)
        XCTAssertTrue(repeatedDecimalState.decimalMode)
        XCTAssertEqual(repeatedDecimalResults.map(\.cycleDelta), [3, 3])

        let (repeatedHexState, repeatedHexResults) = try executeProgram(
            nibbles: [0, 0x4, 0, 0x4],
            stepCount: 2
        )
        XCTAssertEqual(repeatedHexState.programCounter, 4)
        XCTAssertEqual(repeatedHexState.cycles, 6)
        XCTAssertFalse(repeatedHexState.decimalMode)
        XCTAssertEqual(repeatedHexResults.map(\.cycleDelta), [3, 3])
    }

    func testRelativeGotoMatchesEmu48Displacements() throws {
        let cases: [([UInt8], UInt32)] = [
            ([6, 0xE, 0x1, 0x0], 0x0001F),
            ([6, 0x0, 0x0, 0x0], 0x00001),
            ([6, 0xF, 0xF, 0xF], 0x00000),
            ([6, 0xE, 0xF, 0xF], 0xFFFFF),
            ([6, 0x0, 0x0, 0x8], 0xFF801)
        ]

        for (nibbles, expectedProgramCounter) in cases {
            let (state, results) = try executeProgram(
                nibbles: nibbles,
                stepCount: 1
            )
            let result = try XCTUnwrap(results.first)
            XCTAssertEqual(state.programCounter, expectedProgramCounter)
            XCTAssertEqual(state.cycles, 11)
            XCTAssertEqual(state.nibblePointer, 0)
            XCTAssertFalse(state.carry)
            XCTAssertFalse(state.decimalMode)
            XCTAssertEqual(state.hardwareStatus, 0)
            XCTAssertEqual(state.returnStackPointer, 0)
            XCTAssertEqual(result.programCounter, 0)
            XCTAssertEqual(result.opcodePrefix, 6)
            XCTAssertEqual(result.cycleDelta, 11)
            XCTAssertEqual(result.instructionNibbleCount, 4)
            XCTAssertEqual(
                result.fetchedNibbleCount,
                UInt8(HPEmuMaximumInstructionNibbleCount)
            )
        }
    }

    func testRelativeGotoPreservesCPUStateAcrossForwardAndBackwardJumps() throws {
        let (state, results) = try executeProgram(
            nibbles: [
                2, 15,
                0, 0xC,
                2, 7,
                0, 0x5,
                6, 3, 0, 0,
                6, 0xB, 0xF, 0xF
            ],
            stepCount: 6
        )

        XCTAssertEqual(state.programCounter, 8)
        XCTAssertEqual(state.cycles, 32)
        XCTAssertEqual(state.nibblePointer, 7)
        XCTAssertTrue(state.carry)
        XCTAssertTrue(state.decimalMode)
        XCTAssertEqual(state.hardwareStatus, 0)
        XCTAssertEqual(state.dataPointer0, 0)
        XCTAssertEqual(state.dataPointer1, 0)
        XCTAssertEqual(state.returnStackPointer, 0)

        let gotoResults = Array(results.suffix(2))
        XCTAssertEqual(gotoResults.map(\.programCounter), [8, 12])
        XCTAssertEqual(gotoResults.map(\.opcodePrefix), [6, 6])
        XCTAssertEqual(gotoResults.map(\.cycleDelta), [11, 11])
        XCTAssertTrue(
            gotoResults.allSatisfy {
                $0.instructionNibbleCount == 4 &&
                    $0.fetchedNibbleCount == UInt8(HPEmuMaximumInstructionNibbleCount) &&
                    $0.reserved == 0
            }
        )
    }

    func testRelativeGosubLongMatchesEmu48AndPushesReturnAddress() throws {
        let cases: [([UInt8], UInt32)] = [
            ([8, 0xE, 0, 0, 0, 0], 0x00006),
            ([8, 0xE, 0xF, 0xF, 0xF, 0xF], 0x00005),
            ([8, 0xE, 0, 0, 0, 0x8], 0xF8006),
            ([8, 0xE, 0xF, 0xF, 0xF, 0x7], 0x08005)
        ]

        for (nibbles, expectedProgramCounter) in cases {
            let (state, results) = try executeProgram(
                nibbles: nibbles,
                stepCount: 1
            )
            let result = try XCTUnwrap(results.first)
            XCTAssertEqual(state.programCounter, expectedProgramCounter)
            XCTAssertEqual(state.cycles, 14)
            XCTAssertEqual(state.returnStackPointer, 1)
            XCTAssertEqual(state.returnStack.0, 6)
            XCTAssertEqual(state.nibblePointer, 0)
            XCTAssertFalse(state.carry)
            XCTAssertFalse(state.decimalMode)
            XCTAssertEqual(result.programCounter, 0)
            XCTAssertEqual(result.opcodePrefix, 8)
            XCTAssertEqual(result.cycleDelta, 14)
            XCTAssertEqual(result.instructionNibbleCount, 6)
        }
    }

    func testRelativeGosubLongUsesEightEntryCircularReturnStack() throws {
        let instruction: [UInt8] = [8, 0xE, 0, 0, 0, 0]
        let (state, results) = try executeProgram(
            nibbles: Array(repeating: instruction, count: 9).flatMap { $0 },
            stepCount: 9
        )

        XCTAssertEqual(state.programCounter, 54)
        XCTAssertEqual(state.cycles, 126)
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 54)
        XCTAssertEqual(state.returnStack.1, 12)
        XCTAssertEqual(state.returnStack.2, 18)
        XCTAssertEqual(state.returnStack.3, 24)
        XCTAssertEqual(state.returnStack.4, 30)
        XCTAssertEqual(state.returnStack.5, 36)
        XCTAssertEqual(state.returnStack.6, 42)
        XCTAssertEqual(state.returnStack.7, 48)
        XCTAssertEqual(results.map(\.programCounter), [0, 6, 12, 18, 24, 30, 36, 42, 48])
        XCTAssertTrue(results.allSatisfy { $0.cycleDelta == 14 })
        XCTAssertTrue(results.allSatisfy { $0.instructionNibbleCount == 6 })
    }

    func testRelativeGosubLongPreservesUnmaskedReturnAddressAtPCWrap() throws {
        var nibbles = [UInt8](repeating: 0, count: 32)
        nibbles.replaceSubrange(0..<4, with: [6, 9, 0xF, 0xF])
        nibbles.replaceSubrange(26..<32, with: [8, 0xE, 0, 0, 0, 0])

        let (state, results) = try executeProgram(
            nibbles: nibbles,
            stepCount: 2
        )

        XCTAssertEqual(state.programCounter, 0)
        XCTAssertEqual(state.cycles, 25)
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 0x100000)
        XCTAssertEqual(results.map(\.programCounter), [0, 0xFFFFA])
        XCTAssertEqual(results.map(\.cycleDelta), [11, 14])
        XCTAssertEqual(results.map(\.instructionNibbleCount), [4, 6])
    }

    func testMemoryConfigurationResetMatchesSaturn80ASemantics() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let packedROM = packROMNibbles([
            8, 0xE, 0, 0, 0, 0,
            2, 0xF,
            0, 0xC,
            2, 7,
            0, 5,
            8, 0, 0xA
        ])
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(machine, $0.baseAddress, $0.count)
            },
            HPEmuStatusOK
        )

        func configuredModule(_ value: UInt8) -> HPEmuModuleConfigurationState {
            var module = HPEmuModuleConfigurationState()
            module.basePage = value
            module.sizeMask = value &- 1
            module.endPage = value &+ 1
            module.addressConfigured = true
            module.sizeConfigured = true
            return module
        }

        var configured = HPEmuMemoryConfigurationState()
        configured.ioBase = 0x12340
        configured.ioConfigured = true
        configured.port0 = configuredModule(0x10)
        configured.bankSelect = configuredModule(0x20)
        configured.port1 = configuredModule(0x30)
        configured.port2 = configuredModule(0x40)
        XCTAssertEqual(
            hpemu_machine_restore_memory_configuration(machine, &configured),
            HPEmuStatusOK
        )

        var resetResult = HPEmuStepResult()
        for step in 0..<6 {
            var result = HPEmuStepResult()
            XCTAssertEqual(hpemu_machine_step(machine, &result), HPEmuStatusOK)
            if step == 5 {
                resetResult = result
            }
        }

        XCTAssertEqual(resetResult.programCounter, 14)
        XCTAssertEqual(resetResult.opcodePrefix, 8)
        XCTAssertEqual(resetResult.instructionNibbleCount, 3)
        XCTAssertEqual(resetResult.cycleDelta, 6)
        XCTAssertEqual(
            resetResult.fetchedNibbleCount,
            UInt8(HPEmuMaximumInstructionNibbleCount)
        )

        var cpu = HPEmuCPUState()
        XCTAssertEqual(hpemu_machine_copy_cpu_state(machine, &cpu), HPEmuStatusOK)
        XCTAssertEqual(cpu.programCounter, 17)
        XCTAssertEqual(cpu.cycles, 30)
        XCTAssertEqual(cpu.nibblePointer, 7)
        XCTAssertTrue(cpu.carry)
        XCTAssertTrue(cpu.decimalMode)
        XCTAssertEqual(cpu.returnStackPointer, 1)
        XCTAssertEqual(cpu.returnStack.0, 6)

        var resetConfiguration = HPEmuMemoryConfigurationState()
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &resetConfiguration),
            HPEmuStatusOK
        )
        XCTAssertFalse(resetConfiguration.ioConfigured)
        XCTAssertEqual(resetConfiguration.ioBase, 0x100000)
        for module in [
            resetConfiguration.port0,
            resetConfiguration.bankSelect,
            resetConfiguration.port1,
            resetConfiguration.port2
        ] {
            XCTAssertFalse(module.addressConfigured)
            XCTAssertFalse(module.sizeConfigured)
            XCTAssertEqual(module.basePage, 0)
            XCTAssertEqual(module.sizeMask, 0)
            XCTAssertEqual(module.endPage, 0)
        }
    }

    func testMemoryConfigurationResetPreservesCurrentROMBank() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        var packedROM = makeBankedROM()
        let packedBytesPerBank = 0x40000 / 2
        packedROM[2 * packedBytesPerBank] = 0x08
        packedROM[2 * packedBytesPerBank + 1] = 0x0A
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(machine, $0.baseAddress, $0.count)
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(
            hpemu_machine_set_rom_bank_address(machine, 0x46),
            HPEmuStatusOK
        )

        var result = HPEmuStepResult()
        XCTAssertEqual(hpemu_machine_step(machine, &result), HPEmuStatusOK)
        XCTAssertEqual(result.instructionNibbleCount, 3)

        var upperBankNibble: UInt8 = 0xFF
        XCTAssertEqual(
            hpemu_machine_fetch_rom_nibbles(
                machine,
                0x40000,
                &upperBankNibble,
                1
            ),
            HPEmuStatusOK
        )
        XCTAssertEqual(upperBankNibble, 3)
    }

    func testUnsupportedEightZeroSiblingPreservesCPUAndMemoryConfiguration() throws {
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }

        let packedROM = packROMNibbles([8, 0, 1])
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu_machine_load_packed_rom(machine, $0.baseAddress, $0.count)
            },
            HPEmuStatusOK
        )
        var configuration = HPEmuMemoryConfigurationState()
        configuration.ioBase = 0x23440
        configuration.ioConfigured = true
        configuration.port0.addressConfigured = true
        configuration.port0.sizeConfigured = true
        configuration.port0.basePage = 0x80
        configuration.port0.sizeMask = 0x7F
        configuration.port0.endPage = 0xFF
        XCTAssertEqual(
            hpemu_machine_restore_memory_configuration(machine, &configuration),
            HPEmuStatusOK
        )

        var cpuBefore = HPEmuCPUState()
        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &cpuBefore),
            HPEmuStatusOK
        )
        let cpuBytesBefore = bytes(of: &cpuBefore)
        var configurationBefore = HPEmuMemoryConfigurationState()
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &configurationBefore),
            HPEmuStatusOK
        )
        let configurationBytesBefore = bytes(of: &configurationBefore)

        var result = HPEmuStepResult()
        XCTAssertEqual(
            hpemu_machine_step(machine, &result),
            HPEmuStatusNotImplemented
        )
        XCTAssertEqual(result.programCounter, 0)
        XCTAssertEqual(result.opcodePrefix, 8)
        XCTAssertEqual(result.instructionNibbleCount, 0)
        XCTAssertEqual(result.cycleDelta, 0)

        var cpuAfter = HPEmuCPUState()
        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &cpuAfter),
            HPEmuStatusOK
        )
        XCTAssertEqual(bytes(of: &cpuAfter), cpuBytesBefore)
        var configurationAfter = HPEmuMemoryConfigurationState()
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &configurationAfter),
            HPEmuStatusOK
        )
        XCTAssertEqual(bytes(of: &configurationAfter), configurationBytesBefore)
    }

    func testRepositoryROMExecutesBootControlFlowPrefix() throws {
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
        let profile = try XCTUnwrap(hpemu_profile_hp50g())
        let machine = try XCTUnwrap(hpemu_machine_create(profile))
        defer { hpemu_machine_destroy(machine) }
        XCTAssertEqual(
            packedROM.withUnsafeBytes { rawBuffer in
                hpemu_machine_load_packed_rom(
                    machine,
                    rawBuffer.bindMemory(to: UInt8.self).baseAddress,
                    rawBuffer.count
                )
            },
            HPEmuStatusOK
        )

        var gotoResult = HPEmuStepResult()
        XCTAssertEqual(hpemu_machine_step(machine, &gotoResult), HPEmuStatusOK)
        XCTAssertEqual(gotoResult.programCounter, 0)
        XCTAssertEqual(gotoResult.opcodePrefix, 6)
        XCTAssertEqual(gotoResult.cycleDelta, 11)
        XCTAssertEqual(gotoResult.instructionNibbleCount, 4)
        XCTAssertEqual(
            gotoResult.fetchedNibbleCount,
            UInt8(HPEmuMaximumInstructionNibbleCount)
        )

        var state = HPEmuCPUState()
        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &state),
            HPEmuStatusOK
        )
        XCTAssertEqual(state.programCounter, 0x1F)
        XCTAssertEqual(state.cycles, 11)

        var nextInstruction = [UInt8](repeating: 0, count: 6)
        XCTAssertEqual(
            nextInstruction.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x1F,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(nextInstruction, [8, 0xE, 0xA, 2, 1, 0])

        var gosubResult = HPEmuStepResult()
        XCTAssertEqual(hpemu_machine_step(machine, &gosubResult), HPEmuStatusOK)
        XCTAssertEqual(gosubResult.programCounter, 0x1F)
        XCTAssertEqual(gosubResult.opcodePrefix, 8)
        XCTAssertEqual(gosubResult.cycleDelta, 14)
        XCTAssertEqual(gosubResult.instructionNibbleCount, 6)

        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &state),
            HPEmuStatusOK
        )
        XCTAssertEqual(state.programCounter, 0x14F)
        XCTAssertEqual(state.cycles, 25)
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 0x25)

        var resetInstruction = [UInt8](repeating: 0, count: 3)
        XCTAssertEqual(
            resetInstruction.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x14F,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(resetInstruction, [8, 0, 0xA])

        var resetResult = HPEmuStepResult()
        XCTAssertEqual(
            hpemu_machine_step(machine, &resetResult),
            HPEmuStatusOK
        )
        XCTAssertEqual(resetResult.programCounter, 0x14F)
        XCTAssertEqual(resetResult.opcodePrefix, 8)
        XCTAssertEqual(resetResult.cycleDelta, 6)
        XCTAssertEqual(resetResult.instructionNibbleCount, 3)

        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &state),
            HPEmuStatusOK
        )
        XCTAssertEqual(state.programCounter, 0x152)
        XCTAssertEqual(state.cycles, 31)
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 0x25)

        var configuration = HPEmuMemoryConfigurationState()
        XCTAssertEqual(
            hpemu_machine_copy_memory_configuration(machine, &configuration),
            HPEmuStatusOK
        )
        XCTAssertFalse(configuration.ioConfigured)
        XCTAssertEqual(configuration.ioBase, 0x100000)

        var setPointerResult = HPEmuStepResult()
        XCTAssertEqual(
            hpemu_machine_step(machine, &setPointerResult),
            HPEmuStatusOK
        )
        XCTAssertEqual(setPointerResult.programCounter, 0x152)
        XCTAssertEqual(setPointerResult.opcodePrefix, 2)
        XCTAssertEqual(setPointerResult.cycleDelta, 2)
        XCTAssertEqual(setPointerResult.instructionNibbleCount, 2)
        XCTAssertEqual(
            hpemu_machine_copy_cpu_state(machine, &state),
            HPEmuStatusOK
        )
        XCTAssertEqual(state.programCounter, 0x154)
        XCTAssertEqual(state.cycles, 33)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 0x25)

        var loadConstantInstruction = [UInt8](repeating: 0, count: 7)
        XCTAssertEqual(
            loadConstantInstruction.withUnsafeMutableBufferPointer {
                hpemu_machine_fetch_rom_nibbles(
                    machine,
                    0x154,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmuStatusOK
        )
        XCTAssertEqual(loadConstantInstruction, [3, 4, 0, 0, 1, 0, 0])

        var nextResult = HPEmuStepResult()
        XCTAssertEqual(
            hpemu_machine_step(machine, &nextResult),
            HPEmuStatusNotImplemented
        )
        XCTAssertEqual(nextResult.programCounter, 0x154)
        XCTAssertEqual(nextResult.opcodePrefix, 3)
        XCTAssertEqual(nextResult.instructionNibbleCount, 0)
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

    func testSaturnDynamicFieldsFollowNibblePointer() {
        assertField(selector: 0, pointer: 0, start: 0, count: 1)
        assertField(selector: 1, pointer: 0, start: 0, count: 1)
        assertField(selector: 0, pointer: 7, start: 7, count: 1)
        assertField(selector: 1, pointer: 7, start: 0, count: 8)
        assertField(selector: 0, pointer: 15, start: 15, count: 1)
        assertField(selector: 1, pointer: 15, start: 0, count: 16)
    }

    func testSaturnFixedFieldsMatchEmu48Tables() {
        assertField(selector: 2, start: 2, count: 1)
        assertField(selector: 3, start: 0, count: 3)
        assertField(selector: 4, start: 15, count: 1)
        assertField(selector: 5, start: 3, count: 12)
        assertField(selector: 6, start: 0, count: 2)
        assertField(selector: 7, start: 0, count: 16)
        assertField(selector: 15, start: 0, count: 5)
    }

    func testSaturnReservedAndInvalidFieldsAreRejected() {
        var range = HPEmuSaturnFieldRange()
        for selector in UInt8(8)...UInt8(14) {
            XCTAssertEqual(
                hpemu_saturn_resolve_field(selector, 0, &range),
                HPEmuStatusNotImplemented
            )
        }
        XCTAssertEqual(
            hpemu_saturn_resolve_field(16, 0, &range),
            HPEmuStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu_saturn_resolve_field(0, 16, &range),
            HPEmuStatusInvalidArgument
        )
    }
}
