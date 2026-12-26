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

    private func loadAppleALUOperands(_ lhs: UInt64, _ rhs: UInt64) {
        func nibbles(_ value: UInt64) -> [UInt8] {
            (0..<16).map { UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0xF }
        }

        _ = execute([3, 0xF] + nibbles(lhs))
        _ = execute([0xA, 0xF, 0xA]) // A=C W
        _ = execute([3, 0xF] + nibbles(rhs))
        _ = execute([0xA, 0xF, 5]) // B=C W
    }

    private func registerValue<T>(_ register: T) -> UInt64 {
        withUnsafeBytes(of: register) { bytes in
            bytes.prefix(16).enumerated().reduce(0) { value, nibble in
                value | (UInt64(nibble.element & 0xF) << (nibble.offset * 4))
            }
        }
    }

    private func setAppleMovePointer(_ address: UInt32, dataPointer: UInt8) {
        let nibbles = (0..<5).map {
            UInt8(truncatingIfNeeded: address >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 4] + nibbles)
        _ = execute([1, 3, dataPointer])
    }

    private func writeMoveMemory(_ nibbles: [UInt8], at address: UInt32) {
        XCTAssertEqual(
            nibbles.withUnsafeBufferPointer {
                hpemu48_legacy_probe_write_memory(address, $0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
    }

    private func peekMoveMemory(at address: UInt32, count: Int) -> [UInt8] {
        var nibbles = [UInt8](repeating: 0xFF, count: count)
        XCTAssertEqual(
            nibbles.withUnsafeMutableBufferPointer {
                hpemu48_legacy_probe_peek_memory(address, $0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
        return nibbles
    }

    private func packedMemoryValue(at address: UInt32) -> UInt32 {
        peekMoveMemory(at: address, count: 5).enumerated().reduce(0) {
            $0 | (UInt32($1.element & 0xF) << ($1.offset * 4))
        }
    }

    private func writePackedMemoryValue(_ value: UInt32, at address: UInt32) {
        writeMoveMemory(
            (0..<5).map {
                UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0xF
            },
            at: address
        )
    }

    private func packedNibbles(_ value: UInt32) -> [UInt8] {
        (0..<5).map {
            UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0xF
        }
    }

    private func setAppleRegisterFromC(_ value: UInt32, destination: UInt8) {
        _ = execute([3, 4] + packedNibbles(value))
        _ = execute([
            8, 0, 0xB,
            0, 8, // selector 0x80: destination = source
            destination | 8, // source C; destination A/B/C/D
            0xF // A field
        ])
    }

    private func crc16(after nibbles: [UInt8], startingAt initialValue: UInt16 = 0) -> UInt16 {
        nibbles.reduce(initialValue) { crc, nibble in
            (crc >> 4) ^ (((crc ^ UInt16(nibble)) & 0x0F) * 0x1081)
        }
    }

    private func configureQSystemRAM() {
        var packedROM: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x80,
                0x7F
            ),
            HPEmu48LegacyStatusOK
        )
    }

    private func prepareAppleMove(
        source: UInt32,
        destination: UInt32,
        count: UInt32
    ) -> HPEmu48LegacyProbeState {
        setAppleMovePointer(source, dataPointer: 4) // D0=C
        setAppleMovePointer(destination, dataPointer: 5) // D1=C
        let countNibbles = (0..<5).map {
            UInt8(truncatingIfNeeded: count >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 4] + countNibbles)
        _ = execute([2, 7])
        return execute([8, 0, 0xB, 0xC, 2]) // carry=true for Q model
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

    func testProbeSnapshotExportsCompleteDebuggerRegisterSet() {
        let registerValue = Array(UInt8(0)...UInt8(15))
        _ = execute([3, 0xF] + registerValue)
        _ = execute([0, 0xE, 7, 9])
        for selector in UInt8(8)...UInt8(0xC) {
            _ = execute([1, 0, selector])
        }
        _ = execute([1, 3, 4])
        _ = execute([1, 3, 5])
        _ = execute([8, 5, 0xA])
        _ = execute([8, 0, 1])
        _ = execute([2, 0xB])

        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        func copiedRegister<T>(_ value: T) -> [UInt8] {
            withUnsafeBytes(of: value) { Array($0.prefix(16)) }
        }

        XCTAssertEqual(copiedRegister(state.registerB), registerValue)
        XCTAssertEqual(copiedRegister(state.registerR0), registerValue)
        XCTAssertEqual(copiedRegister(state.registerR1), registerValue)
        XCTAssertEqual(copiedRegister(state.registerR2), registerValue)
        XCTAssertEqual(copiedRegister(state.registerR3), registerValue)
        XCTAssertEqual(copiedRegister(state.registerR4), registerValue)
        XCTAssertEqual(state.dataPointer0, 0x43210)
        XCTAssertEqual(state.dataPointer1, 0x43210)
        XCTAssertEqual(state.statusRegister.2, 4)
        XCTAssertEqual(state.outputRegister, 0x210)
        XCTAssertEqual(state.nibblePointer, 0xB)
    }

    func testQModelRPL2LoadsLoopTargetInsteadOfRepeatingTheOpcode() {
        // D0 starts at zero. The first five nibbles point to address 5;
        // the next five contain the RPL loop target 0xEDCBA.
        let packedROM: [UInt8] = [0x05, 0x00, 0xA0, 0xCB, 0xED, 0, 0, 0]
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }

        let state = execute([8, 1, 0xB, 1])

        XCTAssertEqual(state.programCounter, 0xEDCBA)
        XCTAssertEqual(state.cycles, 48)
        XCTAssertEqual(
            Array(withUnsafeBytes(of: state.registerA) { $0.prefix(5) }),
            [5, 0, 0, 0, 0]
        )
    }

    func testAppleBUSCCRPL2PreservesCarryAndConsumesItsSelector() {
        configureQSystemRAM()
        defer { hpemu48_legacy_unload_rom() }

        let loopSource: UInt32 = 0x81000
        let loopObject: UInt32 = 0x81020
        let target: UInt32 = 0x12345
        writePackedMemoryValue(loopObject, at: loopSource)
        writePackedMemoryValue(target, at: loopObject)
        setAppleMovePointer(loopSource, dataPointer: 4)
        _ = execute([8, 0, 0xB, 0xC, 2]) // carry=true
        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)

        let state = execute([8, 0, 0xB, 0, 0])

        XCTAssertEqual(state.programCounter, target)
        XCTAssertEqual(state.cycles - before.cycles, 6)
        XCTAssertEqual(state.dataPointer0, loopSource + 5)
        XCTAssertEqual(registerValue(state.registerA) & 0xFFFFF, UInt64(loopObject))
        XCTAssertEqual(state.carry, 1)
    }

    func testAppleBUSCCFalsePushesAAndContinuesRPLLoop() {
        configureQSystemRAM()
        defer { hpemu48_legacy_unload_rom() }

        let loopSource: UInt32 = 0x81000
        let loopObject: UInt32 = 0x81020
        let target: UInt32 = 0x12345
        let stackTop: UInt32 = 0x81100
        let pushedObject: UInt32 = 0xABCDE
        writePackedMemoryValue(loopObject, at: loopSource)
        writePackedMemoryValue(target, at: loopObject)
        setAppleMovePointer(loopSource, dataPointer: 4)
        setAppleMovePointer(stackTop, dataPointer: 5)
        setAppleRegisterFromC(2, destination: 3)
        setAppleRegisterFromC(pushedObject, destination: 0)
        _ = execute([2, 7])
        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)
        var timerBefore = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerBefore)

        let state = execute([8, 0, 0xB, 3, 0])

        XCTAssertEqual(state.programCounter, target)
        XCTAssertEqual(state.cycles - before.cycles, 6)
        XCTAssertEqual(state.dataPointer0, loopSource + 5)
        XCTAssertEqual(state.dataPointer1, stackTop - 5)
        XCTAssertEqual(packedMemoryValue(at: stackTop - 5), pushedObject)
        XCTAssertEqual(registerValue(state.registerA) & 0xFFFFF, UInt64(loopObject))
        XCTAssertEqual(registerValue(state.registerD) & 0xFFFFF, 1)
        XCTAssertEqual(state.nibblePointer, 7)
        XCTAssertEqual(state.carry, 0)
        var timerAfter = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerAfter)
        XCTAssertEqual(
            timerAfter.crc,
            crc16(
                after: packedNibbles(loopObject) + packedNibbles(target),
                startingAt: timerBefore.crc
            )
        )
    }

    func testAppleBUSCCFalsePreservesUpstreamUnderflowCarry() {
        configureQSystemRAM()
        defer { hpemu48_legacy_unload_rom() }

        let loopSource: UInt32 = 0x81000
        let loopObject: UInt32 = 0x81020
        let target: UInt32 = 0x23456
        let stackTop: UInt32 = 0x81100
        writePackedMemoryValue(loopObject, at: loopSource)
        writePackedMemoryValue(target, at: loopObject)
        setAppleMovePointer(loopSource, dataPointer: 4)
        setAppleMovePointer(stackTop, dataPointer: 5)
        setAppleRegisterFromC(0, destination: 3)
        setAppleRegisterFromC(0x34567, destination: 0)

        let state = execute([8, 0, 0xB, 3, 0])

        XCTAssertEqual(state.programCounter, target)
        XCTAssertEqual(state.dataPointer1, stackTop - 5)
        XCTAssertEqual(packedMemoryValue(at: stackTop - 5), 0x34567)
        XCTAssertEqual(registerValue(state.registerD) & 0xFFFFF, 0xFFFFF)
        XCTAssertEqual(state.carry, 1)
    }

    func testAppleBUSCCFalseUsesDecimalModeForDDecrement() {
        configureQSystemRAM()
        defer { hpemu48_legacy_unload_rom() }

        let loopSource: UInt32 = 0x81000
        let loopObject: UInt32 = 0x81020
        let target: UInt32 = 0x25678
        let stackTop: UInt32 = 0x81100
        writePackedMemoryValue(loopObject, at: loopSource)
        writePackedMemoryValue(target, at: loopObject)
        setAppleMovePointer(loopSource, dataPointer: 4)
        setAppleMovePointer(stackTop, dataPointer: 5)
        setAppleRegisterFromC(0x10000, destination: 3)
        setAppleRegisterFromC(0x45678, destination: 0)
        _ = execute([0, 5]) // SETDEC

        let state = execute([8, 0, 0xB, 3, 0])

        XCTAssertEqual(state.programCounter, target)
        XCTAssertEqual(registerValue(state.registerD) & 0xFFFFF, 0x09999)
        XCTAssertEqual(state.decimalMode, 1)
        XCTAssertEqual(state.carry, 0)
    }

    func testAppleBUSCCDoFalseBuildsSystemObjectAndRefreshesPField() {
        configureQSystemRAM()
        defer { hpemu48_legacy_unload_rom() }

        let loopSource: UInt32 = 0x81000
        let loopObject: UInt32 = 0x81020
        let target: UInt32 = 0x34567
        let stackTop: UInt32 = 0x81100
        writePackedMemoryValue(loopObject, at: loopSource)
        writePackedMemoryValue(target, at: loopObject)
        setAppleMovePointer(loopSource, dataPointer: 4)
        setAppleMovePointer(stackTop, dataPointer: 5)
        setAppleRegisterFromC(3, destination: 3)
        let cValue: UInt64 = 0xFEDC_BA98_7654_3210
        let cNibbles = (0..<16).map {
            UInt8(truncatingIfNeeded: cValue >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 0xF] + cNibbles)
        _ = execute([2, 7])

        let state = execute([8, 0, 0xB, 4, 0])

        XCTAssertEqual(state.programCounter, target)
        XCTAssertEqual(state.dataPointer0, loopSource + 5)
        XCTAssertEqual(state.dataPointer1, stackTop - 5)
        XCTAssertEqual(packedMemoryValue(at: stackTop - 5), 0x03AC0)
        XCTAssertEqual(registerValue(state.registerA) & 0xFFFFF, UInt64(loopObject))
        XCTAssertEqual(registerValue(state.registerC) & 0xFFFFF, 0x03AC0)
        XCTAssertEqual(
            registerValue(state.registerC) & ~UInt64(0xFFFFF),
            cValue & ~UInt64(0xFFFFF)
        )
        XCTAssertEqual(registerValue(state.registerD) & 0xFFFFF, 2)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.carry, 0)
    }

    func testAppleROMCheckBeepReturnsToCallerAndRestoresRPLState() {
        var state = execute([8, 0xE, 0, 0, 0, 0])
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 6)

        _ = execute([2, 7])
        state = execute([8, 0, 0xB, 0xF, 7, 0])
        XCTAssertEqual(state.nibblePointer, 7)
        XCTAssertEqual(state.carry, 1)
        let cyclesBefore = state.cycles

        state = execute([8, 0, 0xB, 9, 0])

        XCTAssertEqual(state.programCounter, 6)
        XCTAssertEqual(state.returnStackPointer, 0)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(state.cycles - cyclesBefore, 48_006)
        var tones = [HPEmu48LegacyTone](repeating: .init(), count: 1)
        let toneCount = tones.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_tones($0.baseAddress, $0.count)
        }
        XCTAssertEqual(toneCount, 1)
        XCTAssertEqual(tones[0].frequency, 4_400)
        XCTAssertEqual(tones[0].durationMilliseconds, 12)
    }

    func testAppleBEEP2ReturnsWithoutEnteringTheSaturnBusyLoop() {
        var packedROM = [UInt8](repeating: 0, count: 8)
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x80,
                1
            ),
            HPEmu48LegacyStatusOK
        )

        _ = execute([3, 4, 8, 0xB, 1, 0, 0])
        _ = execute([0xD, 0xF])
        _ = execute([3, 4, 2, 0, 0, 0, 0])
        _ = execute([2, 7])
        let before = execute([8, 0xE, 0, 0, 0, 0])
        let returnAddress = before.returnStack.0
        let cyclesBefore = before.cycles

        let state = execute([8, 0, 0xB, 5, 0])

        XCTAssertEqual(state.programCounter, returnAddress)
        XCTAssertEqual(state.returnStackPointer, 0)
        XCTAssertEqual(state.cycles - cyclesBefore, 8_006)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.carry, 0)
        var peripheral = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.keyboardInterruptEnabled, 1)
        var tones = [HPEmu48LegacyTone](repeating: .init(), count: 1)
        let toneCount = tones.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_tones($0.baseAddress, $0.count)
        }
        XCTAssertEqual(toneCount, 1)
        XCTAssertEqual(tones[0].frequency, 440)
        XCTAssertEqual(tones[0].durationMilliseconds, 2)
    }

    func testAppleBEEP2HonorsTheSystemMuteFlag() {
        var packedROM = [UInt8](repeating: 0, count: 8)
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x80,
                1
            ),
            HPEmu48LegacyStatusOK
        )
        var muteFlag: [UInt8] = [8]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_memory(
                0x80F0F,
                &muteFlag,
                muteFlag.count
            ),
            HPEmu48LegacyStatusOK
        )

        _ = execute([3, 4, 8, 0xB, 1, 0, 0])
        _ = execute([0xD, 0xF])
        _ = execute([3, 4, 2, 0, 0, 0, 0])
        _ = execute([2, 7])
        let before = execute([8, 0xE, 0, 0, 0, 0])

        let state = execute([8, 0, 0xB, 5, 0])

        XCTAssertEqual(state.programCounter, before.returnStack.0)
        XCTAssertEqual(state.cycles - before.cycles, 6)
        XCTAssertEqual(state.nibblePointer, 7)
        XCTAssertEqual(state.carry, 1)
        var tone = HPEmu48LegacyTone()
        XCTAssertEqual(hpemu48_legacy_drain_tones(&tone, 1), 0)
    }

    func testAppleBUSCCReportsQScreenGeometry() {
        var state = execute([8, 0, 0xB, 9, 2])
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.registerA.0, 0)
        XCTAssertEqual(state.registerA.1, 5)
        XCTAssertEqual(state.registerA.2, 0)
        XCTAssertEqual(state.registerA.3, 0)
        XCTAssertEqual(state.registerA.4, 0)

        hpemu48_legacy_probe_reset()
        state = execute([8, 0, 0xB, 0xA, 2])
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.registerA.0, 3)
        XCTAssertEqual(state.registerA.1, 8)
        XCTAssertEqual(state.registerA.2, 0)
        XCTAssertEqual(state.registerA.3, 0)
        XCTAssertEqual(state.registerA.4, 0)
    }

    func testAppleBUSCCReportsQModelClass() {
        var state = execute([8, 0, 0xB, 0xB, 2])
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.carry, 0)

        hpemu48_legacy_probe_reset()
        state = execute([8, 0, 0xB, 0xC, 2])
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.carry, 1)

        hpemu48_legacy_probe_reset()
        state = execute([8, 0, 0xB, 0xE, 2])
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.carry, 1)
    }

    func testAppleBUSCCExecutes64BitRegisterALUSelectors() {
        let cases: [(selector: UInt8, expected: UInt64)] = [
            (0x80, 3),
            (0x81, 8),
            (0x82, 2),
            (0x83, 15),
            (0x84, 1),
            (0x85, 2),
            (0x86, ~UInt64(3)),
            (0x87, UInt64(0) &- 3),
            (0x88, 40),
            (0x89, 0),
            (0x8A, 6)
        ]

        for testCase in cases {
            hpemu48_legacy_probe_reset()
            loadAppleALUOperands(5, 3)
            var before = HPEmu48LegacyProbeState()
            hpemu48_legacy_probe_copy_state(&before)

            let state = execute([
                8, 0, 0xB,
                testCase.selector & 0xF,
                testCase.selector >> 4,
                4, // destination/operand 1 A; operand 2 B
                7  // W field
            ])

            XCTAssertEqual(
                registerValue(state.registerA),
                testCase.expected,
                "selector 0x\(String(testCase.selector, radix: 16))"
            )
            XCTAssertEqual(state.programCounter - before.programCounter, 7)
            XCTAssertEqual(state.cycles - before.cycles, 6)
        }
    }

    func testAppleBUSCC64BitALUPreservesUnselectedNibbles() {
        loadAppleALUOperands(0xFEDC_BA98_7654_3210, 0x123)

        let state = execute([8, 0, 0xB, 0, 8, 4, 3]) // A=B X

        XCTAssertEqual(registerValue(state.registerA), 0xFEDC_BA98_7654_3123)
    }

    func testAppleBUSCC64BitALUHandlesFullWPAndUserFields() {
        loadAppleALUOperands(0x0123_4567_89AB_CDEF, 0xFEDC_BA98_7654_3210)
        _ = execute([2, 0xF])

        var state = execute([8, 0, 0xB, 0, 8, 4, 1]) // A=B WP at P=15
        XCTAssertEqual(registerValue(state.registerA), 0xFEDC_BA98_7654_3210)

        hpemu48_legacy_probe_reset()
        loadAppleALUOperands(1, 0x1234_5678_9ABC_DEF0)
        state = execute([8, 0, 0xB, 0, 8, 4, 8]) // F1 follows upstream W fallback
        XCTAssertEqual(registerValue(state.registerA), 0x1234_5678_9ABC_DEF0)
    }

    func testAppleBUSCCUserFieldsFallBackToFullWord() {
        for field: UInt8 in 8...14 {
            hpemu48_legacy_probe_reset()
            loadAppleALUOperands(0, 0x0123_4567_89AB_CDEF)
            let state = execute([8, 0, 0xB, 0, 8, 4, field]) // A=B (F1..F7)
            XCTAssertEqual(
                registerValue(state.registerA),
                0x0123_4567_89AB_CDEF,
                "field \(field) must fall back to full W like upstream"
            )
        }
    }

    func testAppleBUSCC64BitALUDefinesOversizedShiftsAsZero() {
        loadAppleALUOperands(UInt64.max, 64)

        var state = execute([8, 0, 0xB, 8, 8, 4, 7])
        XCTAssertEqual(registerValue(state.registerA), 0)

        hpemu48_legacy_probe_reset()
        loadAppleALUOperands(UInt64.max, 64)
        state = execute([8, 0, 0xB, 9, 8, 4, 7])
        XCTAssertEqual(registerValue(state.registerA), 0)
    }

    func testAppleBUSCC64BitALUDivideByZeroIsDeterministic() {
        _ = execute([8, 0, 0xB, 0xC, 2]) // carry=true for Q model
        loadAppleALUOperands(0x1234_5678_9ABC_DEF0, 0)
        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)

        var state = execute([8, 0, 0xB, 4, 8, 4, 7])
        XCTAssertEqual(registerValue(state.registerA), 0x1234_5678_9ABC_DEF0)
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.programCounter - before.programCounter, 7)
        XCTAssertEqual(state.cycles - before.cycles, 6)

        state = execute([8, 0, 0xB, 5, 8, 4, 7])
        XCTAssertEqual(registerValue(state.registerA), 0x1234_5678_9ABC_DEF0)
        XCTAssertEqual(state.carry, 1)
    }

    func testAppleBUSCC64BitALUReadsAliasedOperandsBeforeWriting() {
        loadAppleALUOperands(7, 0)

        var state = execute([8, 0, 0xB, 1, 8, 0, 7]) // A=A+A
        XCTAssertEqual(registerValue(state.registerA), 14)

        state = execute([8, 0, 0xB, 0xA, 8, 0, 7]) // A=A^A
        XCTAssertEqual(registerValue(state.registerA), 0)
    }

    func testAppleBUSCCMoveDownCopiesForwardWithoutCRCReads() {
        var packedROM: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x20,
                0
            ),
            HPEmu48LegacyStatusOK
        )
        let source: UInt32 = 0x20020
        let destination: UInt32 = 0x20010
        let payload = (0..<33).map { UInt8($0 % 16) }
        writeMoveMemory(payload, at: source)
        let before = prepareAppleMove(
            source: source,
            destination: destination,
            count: UInt32(payload.count)
        )
        var timerBefore = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerBefore)

        let state = execute([8, 0, 0xB, 6, 0])

        XCTAssertEqual(peekMoveMemory(at: destination, count: payload.count), payload)
        XCTAssertEqual(state.dataPointer0, source + UInt32(payload.count))
        XCTAssertEqual(state.dataPointer1, destination + UInt32(payload.count))
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(registerValue(state.registerC) & 0xFFFFF, UInt64(payload.count))
        XCTAssertEqual(state.programCounter - before.programCounter, 5)
        XCTAssertEqual(state.cycles - before.cycles, 6)
        var timerAfter = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerAfter)
        XCTAssertEqual(timerAfter.crc, timerBefore.crc)
    }

    func testAppleBUSCCFlashWriteCopiesNibblesIntoFlashArray() {
        var packedROM = [UInt8](repeating: 0xFF, count: 1024)
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x20,
                0
            ),
            HPEmu48LegacyStatusOK
        )

        let source: UInt32 = 0x20000
        let payload: [UInt8] = [1, 2, 3, 4, 5, 6]
        writeMoveMemory(payload, at: source)

        setAppleMovePointer(source, dataPointer: 4) // D0 = source
        setAppleMovePointer(0, dataPointer: 5)      // D1 = flash linear 0
        _ = execute([3, 4] + packedNibbles(3))       // C = 3 -> 6 nibbles

        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)

        let state = execute([8, 0, 0xB, 2, 4]) // BUSCC 0x42

        XCTAssertEqual(peekMoveMemory(at: 0, count: payload.count), payload)
        XCTAssertEqual(state.dataPointer0, source + UInt32(payload.count))
        XCTAssertEqual(state.dataPointer1, UInt32(payload.count))
        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(state.programCounter - before.programCounter, 5)
        XCTAssertEqual(state.cycles - before.cycles, 6)
    }

    func testAppleBUSCCFlashWriteClampsToRemainingFlash() {
        var packedROM = [UInt8](repeating: 0xFF, count: 1024)
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x20,
                0
            ),
            HPEmu48LegacyStatusOK
        )

        let source: UInt32 = 0x20000
        let payload: [UInt8] = [9, 8, 7, 6, 5, 4, 3, 2]
        writeMoveMemory(payload, at: source)

        // 1024-byte ROM expands to 2048 nibbles; D1 = 2044 leaves 4 nibbles.
        setAppleMovePointer(source, dataPointer: 4)
        setAppleMovePointer(2044, dataPointer: 5)
        _ = execute([3, 4] + packedNibbles(0xFFFFF)) // huge count

        let state = execute([8, 0, 0xB, 2, 4])

        XCTAssertEqual(peekMoveMemory(at: 2044, count: 4), Array(payload[0..<4]))
        XCTAssertEqual(state.dataPointer0, source + 4)
        XCTAssertEqual(state.dataPointer1, 2044 + 4)
        XCTAssertEqual(state.carry, 0)
    }

    func testAppleBUSCCMoveUpCopiesBackwardAcrossOverlappingMemory() {
        var packedROM: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x20,
                0
            ),
            HPEmu48LegacyStatusOK
        )
        let source: UInt32 = 0x20010
        let destination: UInt32 = 0x20020
        let payload = (0..<33).map { UInt8((15 - $0) & 15) }
        writeMoveMemory(payload, at: source)
        let before = prepareAppleMove(
            source: source + UInt32(payload.count),
            destination: destination + UInt32(payload.count),
            count: UInt32(payload.count)
        )
        var timerBefore = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerBefore)

        let state = execute([8, 0, 0xB, 7, 0])

        XCTAssertEqual(peekMoveMemory(at: destination, count: payload.count), payload)
        XCTAssertEqual(state.dataPointer0, source)
        XCTAssertEqual(state.dataPointer1, destination)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(registerValue(state.registerC) & 0xFFFFF, UInt64(payload.count))
        XCTAssertEqual(state.programCounter - before.programCounter, 5)
        XCTAssertEqual(state.cycles - before.cycles, 6)
        var timerAfter = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerAfter)
        XCTAssertEqual(timerAfter.crc, timerBefore.crc)
    }

    func testAppleBUSCCMoveZeroLengthStillRefreshesDynamicPField() {
        loadAppleALUOperands(0x0000_0000_2000_0001, 0x0000_0000_4000_0003)
        let before = prepareAppleMove(
            source: 0x12345,
            destination: 0x54321,
            count: 0
        )

        var state = execute([8, 0, 0xB, 6, 0])
        XCTAssertEqual(state.dataPointer0, 0x12345)
        XCTAssertEqual(state.dataPointer1, 0x54321)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(state.programCounter - before.programCounter, 5)
        XCTAssertEqual(state.cycles - before.cycles, 6)

        state = execute([8, 0, 0xB, 1, 8, 4, 0]) // A=A+B P
        XCTAssertEqual(registerValue(state.registerA), 0x0000_0000_2000_0004)
    }

    func testAppleBUSCCMoveDownWrapsTwentyBitPointers() {
        var packedROM: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0,
                0xFF
            ),
            HPEmu48LegacyStatusOK
        )
        let source: UInt32 = 0xFFFF8
        let destination: UInt32 = 0x00100
        let payload = Array(UInt8(0)...UInt8(15))
        writeMoveMemory(payload, at: source)
        _ = prepareAppleMove(
            source: source,
            destination: destination,
            count: UInt32(payload.count)
        )

        let state = execute([8, 0, 0xB, 6, 0])

        XCTAssertEqual(peekMoveMemory(at: destination, count: payload.count), payload)
        XCTAssertEqual(state.dataPointer0, 8)
        XCTAssertEqual(state.dataPointer1, destination + UInt32(payload.count))
    }

    func testAppleBUSCCCreateTempUpdatesRPLPointersAndMovesReturnStack() {
        configureQSystemRAM()
        defer { hpemu48_legacy_unload_rom() }

        let tempTop: UInt32 = 0x81000
        let returnStackTop: UInt32 = 0x81020
        let dataStackTop: UInt32 = 0x81100
        let requestedSize: UInt32 = 0x10
        let allocationSize = requestedSize + 6
        let returnStack = (0..<Int(returnStackTop - tempTop)).map {
            UInt8(($0 * 3 + 1) & 0xF)
        }
        writePackedMemoryValue(tempTop, at: 0x806EE)
        writePackedMemoryValue(returnStackTop, at: 0x806F3)
        writePackedMemoryValue(dataStackTop, at: 0x806F8)
        writePackedMemoryValue(0xABCDE, at: 0x80E9B)
        writeMoveMemory(returnStack, at: tempTop)
        let highSentinel: UInt64 = 0xFEDC_BA98_7650_0000
        let sentinelNibbles = (0..<16).map {
            UInt8(truncatingIfNeeded: highSentinel >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 0xF] + sentinelNibbles)
        _ = execute([0xA, 0xF, 5]) // B=C W
        setAppleMovePointer(0x12345, dataPointer: 4)
        setAppleMovePointer(0x54321, dataPointer: 5)
        let requestedNibbles = (0..<5).map {
            UInt8(truncatingIfNeeded: requestedSize >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 4] + requestedNibbles)
        _ = execute([2, 7])
        _ = execute([8, 0, 0xB, 0xC, 2]) // carry=true before allocation
        var timerBefore = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerBefore)
        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)

        let state = execute([8, 0, 0xB, 8, 0])

        XCTAssertEqual(state.programCounter - before.programCounter, 5)
        XCTAssertEqual(state.cycles - before.cycles, 6)
        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(state.dataPointer0, tempTop + 1)
        XCTAssertEqual(state.dataPointer1, tempTop + 1 + requestedSize)
        XCTAssertEqual(registerValue(state.registerB) & 0xFFFFF, UInt64(allocationSize))
        XCTAssertEqual(registerValue(state.registerC) & 0xFFFFF, UInt64(allocationSize))
        XCTAssertEqual(registerValue(state.registerB) & ~UInt64(0xFFFFF), highSentinel)
        XCTAssertEqual(registerValue(state.registerC) & ~UInt64(0xFFFFF), highSentinel)
        XCTAssertEqual(packedMemoryValue(at: 0x806EE), tempTop + allocationSize)
        XCTAssertEqual(packedMemoryValue(at: 0x806F3), returnStackTop + allocationSize)
        XCTAssertEqual(packedMemoryValue(at: 0x806F8), dataStackTop)
        XCTAssertEqual(
            packedMemoryValue(at: 0x80E9B),
            (dataStackTop - returnStackTop - allocationSize) / 5
        )
        XCTAssertEqual(
            peekMoveMemory(at: tempTop + allocationSize, count: returnStack.count),
            returnStack
        )
        XCTAssertEqual(
            packedMemoryValue(at: tempTop + allocationSize - 5),
            allocationSize
        )
        var timerAfter = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timerAfter)
        XCTAssertEqual(timerAfter.crc, timerBefore.crc)
    }

    func testAppleBUSCCCreateTempFailureOnlyReportsRequiredAllocationSize() {
        configureQSystemRAM()
        defer { hpemu48_legacy_unload_rom() }

        let tempTop: UInt32 = 0x81000
        let returnStackTop: UInt32 = 0x81020
        let dataStackTop: UInt32 = 0x81030
        let requestedSize: UInt32 = 0x20
        let allocationSize = requestedSize + 6
        writePackedMemoryValue(tempTop, at: 0x806EE)
        writePackedMemoryValue(returnStackTop, at: 0x806F3)
        writePackedMemoryValue(dataStackTop, at: 0x806F8)
        writePackedMemoryValue(0x12345, at: 0x80E9B)
        let originalMemory = peekMoveMemory(at: tempTop, count: 0x40)
        setAppleMovePointer(0x23456, dataPointer: 4)
        setAppleMovePointer(0x65432, dataPointer: 5)
        let requestedNibbles = (0..<5).map {
            UInt8(truncatingIfNeeded: requestedSize >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 4] + requestedNibbles)
        _ = execute([2, 7])
        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)

        let state = execute([8, 0, 0xB, 8, 0])

        XCTAssertEqual(state.programCounter - before.programCounter, 5)
        XCTAssertEqual(state.cycles - before.cycles, 6)
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.dataPointer0, 0x23456)
        XCTAssertEqual(state.dataPointer1, 0x65432)
        XCTAssertEqual(registerValue(state.registerB) & 0xFFFFF, UInt64(allocationSize))
        XCTAssertEqual(registerValue(state.registerC) & 0xFFFFF, UInt64(allocationSize))
        XCTAssertEqual(packedMemoryValue(at: 0x806EE), tempTop)
        XCTAssertEqual(packedMemoryValue(at: 0x806F3), returnStackTop)
        XCTAssertEqual(packedMemoryValue(at: 0x806F8), dataStackTop)
        XCTAssertEqual(packedMemoryValue(at: 0x80E9B), 0x12345)
        XCTAssertEqual(peekMoveMemory(at: tempTop, count: 0x40), originalMemory)
    }

    func testAppleBUSCCCreateTempAcceptsExactCapacityAndZeroLength() {
        for requestedSize: UInt32 in [0, 0x0A] {
            hpemu48_legacy_probe_reset()
            configureQSystemRAM()

            let tempTop: UInt32 = 0x81000
            let returnStackTop: UInt32 = 0x81020
            let allocationSize = requestedSize + 6
            let dataStackTop = returnStackTop + allocationSize
            let returnStack = (0..<Int(returnStackTop - tempTop)).map {
                UInt8(($0 + 7) & 0xF)
            }
            writePackedMemoryValue(tempTop, at: 0x806EE)
            writePackedMemoryValue(returnStackTop, at: 0x806F3)
            writePackedMemoryValue(dataStackTop, at: 0x806F8)
            writeMoveMemory(returnStack, at: tempTop)
            let requestedNibbles = (0..<5).map {
                UInt8(truncatingIfNeeded: requestedSize >> ($0 * 4)) & 0xF
            }
            _ = execute([3, 4] + requestedNibbles)

            let state = execute([8, 0, 0xB, 8, 0])

            XCTAssertEqual(state.carry, 0)
            XCTAssertEqual(state.dataPointer0, tempTop + 1)
            XCTAssertEqual(state.dataPointer1, tempTop + 1 + requestedSize)
            XCTAssertEqual(packedMemoryValue(at: 0x80E9B), 0)
            XCTAssertEqual(
                peekMoveMemory(at: tempTop + allocationSize, count: returnStack.count),
                returnStack
            )
            XCTAssertEqual(
                packedMemoryValue(at: tempTop + allocationSize - 5),
                allocationSize
            )
            hpemu48_legacy_unload_rom()
        }
    }

    func testAppleBUSCCCreateTempRejectsOversizedAndCorruptLayouts() {
        let cases: [(tempTop: UInt32, requestedSize: UInt32, expectedReportedSize: UInt32)] = [
            (0x81000, 0xFFFFF, 5),
            (0x81030, 0x10, 0x16)
        ]

        for testCase in cases {
            hpemu48_legacy_probe_reset()
            configureQSystemRAM()

            let returnStackTop: UInt32 = 0x81020
            let dataStackTop: UInt32 = 0x81100
            writePackedMemoryValue(testCase.tempTop, at: 0x806EE)
            writePackedMemoryValue(returnStackTop, at: 0x806F3)
            writePackedMemoryValue(dataStackTop, at: 0x806F8)
            writePackedMemoryValue(0x12345, at: 0x80E9B)
            let originalSystemMemory = peekMoveMemory(at: 0x806E0, count: 0x40)
            let originalObjectMemory = peekMoveMemory(at: 0x81000, count: 0x80)
            setAppleMovePointer(0x13579, dataPointer: 4)
            setAppleMovePointer(0x24680, dataPointer: 5)
            let requestedNibbles = (0..<5).map {
                UInt8(truncatingIfNeeded: testCase.requestedSize >> ($0 * 4)) & 0xF
            }
            _ = execute([3, 4] + requestedNibbles)

            let state = execute([8, 0, 0xB, 8, 0])

            XCTAssertEqual(state.carry, 1)
            XCTAssertEqual(state.dataPointer0, 0x13579)
            XCTAssertEqual(state.dataPointer1, 0x24680)
            XCTAssertEqual(
                registerValue(state.registerB) & 0xFFFFF,
                UInt64(testCase.expectedReportedSize)
            )
            XCTAssertEqual(
                registerValue(state.registerC) & 0xFFFFF,
                UInt64(testCase.expectedReportedSize)
            )
            XCTAssertEqual(peekMoveMemory(at: 0x806E0, count: 0x40), originalSystemMemory)
            XCTAssertEqual(peekMoveMemory(at: 0x81000, count: 0x80), originalObjectMemory)
            XCTAssertEqual(packedMemoryValue(at: 0x80E9B), 0x12345)
            hpemu48_legacy_unload_rom()
        }
    }

    func testUnknownAppleBUSCCLeavesExtensionUnconsumed() {
        let state = execute([8, 0, 0xB, 0xD, 0xD])
        XCTAssertEqual(state.programCounter, 3)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.carry, 0)
    }

    func testKnownAppleCompatibilityNoOpsConsumeTheirSelectors() {
        for selector: UInt8 in [
            0x0A, 0x0B, 0x12, 0x13, 0x14, 0x15, 0x17,
            0x50, 0x51, 0x60, 0x61, 0x90, 0xEE, 0xEF, 0xFF
        ] {
            hpemu48_legacy_probe_reset()
            let state = execute([8, 0, 0xB, selector & 0xF, selector >> 4])
            XCTAssertEqual(state.programCounter, 5, "selector 0x\(String(selector, radix: 16))")
            XCTAssertEqual(state.cycles, 6)
        }
    }

    func testAppleBUSCCClearsSerialStatusRegisterPair() {
        _ = execute([3, 1, 0xA, 0xB])
        var state = execute([0xD, 7])
        XCTAssertEqual(state.registerD.0, 0xA)
        XCTAssertEqual(state.registerD.1, 0xB)

        state = execute([8, 0, 0xB, 7, 5])
        XCTAssertEqual(state.programCounter, 11)
        XCTAssertEqual(state.registerD.0, 0)
        XCTAssertEqual(state.registerD.1, 0)
    }

    func testAppleBUSCCReportsMissingSDCardAndSetFieldFailure() {
        _ = execute([8, 0, 0xB, 0xC, 2])
        var state = execute([8, 0, 0xB, 4, 6])
        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(state.programCounter, 10)

        state = execute([8, 0, 0xB, 0xF, 7, 0])
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.programCounter, 16)
    }

    func testAppleBUSCCHardwareStatusMatchesFirstHP50gROMCommand() {
        let state = execute([8, 0, 0xB, 8, 3, 4, 9, 0])
        XCTAssertEqual(state.programCounter, 8)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.hardwareStatus, 4)
    }

    func testAppleBUSCCSkipsNativeGetTimeReturn() {
        let state = execute([8, 0, 0xB, 1, 1, 0, 1])
        XCTAssertEqual(state.programCounter, 7)
        XCTAssertEqual(state.cycles, 6)
    }

    func testAppleBUSCCOffEntersShutdownWithoutWakeSource() {
        let state = execute([8, 0, 0xB, 0, 1])
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.shutdown, 1)
    }

    func testProbeStateDisplayOnTracksDONIndependentOfShutdown() {
        // Set the DON (Display On) bit at BITOFFSET (IO 0x00). An idle HP50g
        // keeps the display on while the CPU enters deep sleep (Shutdn), so the
        // power state must be read from DON, not from the sleep flag.
        var don: [UInt8] = [8] // DON = 0x08
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x00, &don, 1),
            HPEmu48LegacyStatusOK
        )
        let state = execute([8, 0, 0xB, 0, 1])
        XCTAssertEqual(state.shutdown, 1)
        XCTAssertEqual(state.displayOn, 1)
    }

    func testAppleBUSCCOffConsumesPendingTimerWake() {
        var timer1: [UInt8] = [8]
        var timer1Control: [UInt8] = [4]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x37, &timer1, 1),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2E, &timer1Control, 1),
            HPEmu48LegacyStatusOK
        )

        let state = execute([8, 0, 0xB, 0, 1])
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.shutdown, 0)
        var timer = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.timer1Control & 4, 0)
    }

    func testAppleBUSCCOffDoesNotShutdownWhileKeyInputIsActive() {
        hpemu48_legacy_keyboard_set_on_key(1)
        let state = execute([8, 0, 0xB, 0, 1])
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.shutdown, 0)
    }

    func testIdleTimerWakeResumesWithoutExecutingAnOpcode() {
        var timer2 = [UInt8](repeating: 0, count: 8)
        var timer2Control: [UInt8] = [5]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x38, &timer2, 8),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &timer2Control, 1),
            HPEmu48LegacyStatusOK
        )
        var state = execute([8, 0, 0xB, 0, 1])
        XCTAssertEqual(state.shutdown, 1)

        var idle = HPEmu48LegacyIdleResult()
        XCTAssertEqual(
            hpemu48_legacy_idle(657, &idle),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(idle.woke, 0)
        XCTAssertEqual(idle.shutdown, 1)
        XCTAssertEqual(idle.programCounter, 5)

        XCTAssertEqual(
            hpemu48_legacy_idle(1, &idle),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(idle.woke, 1)
        XCTAssertEqual(idle.interruptTaken, 0)
        XCTAssertEqual(idle.shutdown, 0)
        XCTAssertEqual(idle.programCounter, 5)
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(state.cycles, 6)
        XCTAssertEqual(state.programCounter, 5)
        XCTAssertEqual(state.shutdown, 0)
    }

    func testIdleTimerInterruptIsTakenBeforeNextOpcode() {
        var timer2 = [UInt8](repeating: 0, count: 8)
        var timer2Control: [UInt8] = [7]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x38, &timer2, 8),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &timer2Control, 1),
            HPEmu48LegacyStatusOK
        )
        _ = execute([8, 0, 0xB, 0, 1])

        var idle = HPEmu48LegacyIdleResult()
        XCTAssertEqual(
            hpemu48_legacy_idle(664, &idle),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(idle.woke, 1)
        XCTAssertEqual(idle.interruptTaken, 1)
        XCTAssertEqual(idle.shutdown, 0)
        XCTAssertEqual(idle.programCounter, 0xF)

        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(state.programCounter, 0xF)
        XCTAssertEqual(state.returnStackPointer, 1)
        XCTAssertEqual(state.returnStack.0, 5)
        XCTAssertEqual(state.cycles, 6)
    }

    func testIdleRejectsInvalidArgumentsAndRunningCPU() {
        var idle = HPEmu48LegacyIdleResult()
        XCTAssertEqual(
            hpemu48_legacy_idle(1, &idle),
            HPEmu48LegacyStatusInvalidArgument
        )
        _ = execute([8, 0, 0xB, 0, 1])
        XCTAssertEqual(
            hpemu48_legacy_idle(0, &idle),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_idle(1, nil),
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testAppleBUSCCClampsHeaderDisplayLines() {
        _ = execute([3, 1, 2, 3])
        var state = execute([8, 0, 0xB, 3, 3])
        XCTAssertEqual(state.headerDisplayLines, 0x32)

        hpemu48_legacy_probe_reset()
        _ = execute([3, 1, 4, 6])
        state = execute([8, 0, 0xB, 3, 3])
        XCTAssertEqual(state.headerDisplayLines, 80)
    }

    func testAppleBUSCCConfiguresHeaderDisplayPageAndOffset() {
        _ = execute([3, 4, 0, 0, 0, 0xB, 0xA])
        var state = execute([8, 0, 0xB, 0, 3])
        XCTAssertEqual(state.headerDisplayAddressPage, 0xAB)

        _ = execute([3, 4, 4, 3, 2, 1, 8])
        state = execute([8, 0, 0xB, 4, 3])
        XCTAssertEqual(state.headerDisplayOffset, 0x234)

        _ = execute([3, 4, 0xF, 0xF, 0xF, 0xF, 0xF])
        state = execute([8, 0, 0xB, 5, 3])
        XCTAssertEqual(state.registerC.0, 4)
        XCTAssertEqual(state.registerC.1, 3)
        XCTAssertEqual(state.registerC.2, 2)
        XCTAssertEqual(state.registerC.3, 0)
        XCTAssertEqual(state.registerC.4, 0)

        state = execute([8, 0, 0xB, 2, 3])
        XCTAssertEqual(state.headerDisplayAddressPage, 0xAB)
        state = execute([8, 0, 0xB, 1, 3])
        XCTAssertEqual(state.headerDisplayAddressPage, 0)
        XCTAssertEqual(state.headerDisplayOffset, 0x234)
    }

    func testAppleBUSCCConfiguresNativeQMemoryMapWithoutClearingRAM() {
        let packedROM: [UInt8] = [0x22]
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
                0
            ),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort1,
                0x20,
                0
            ),
            HPEmu48LegacyStatusOK
        )
        writeMoveMemory([0xA], at: 0x80010)
        writeMoveMemory([0xB], at: 0x20010)
        XCTAssertEqual(peekMoveMemory(at: 0x20010, count: 1), [0xB])
        let cValue: UInt64 = 0xFEDC_BA98_7654_3210
        let cNibbles = (0..<16).map {
            UInt8(truncatingIfNeeded: cValue >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 0xF] + cNibbles)
        _ = execute([2, 7])
        _ = execute([8, 0, 0xB, 0xC, 2]) // carry=true
        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)

        let state = execute([8, 0, 0xB, 0, 4])

        XCTAssertEqual(state.programCounter - before.programCounter, 5)
        XCTAssertEqual(state.cycles - before.cycles, 6)
        XCTAssertEqual(state.ioConfigured, 1)
        XCTAssertEqual(state.ioBase, 0x00100)
        XCTAssertEqual(state.port0SizeConfigured, 1)
        XCTAssertEqual(state.port0AddressConfigured, 1)
        XCTAssertEqual(state.port0BasePage, 0x80)
        XCTAssertEqual(state.port0SizeMask, 0x7F)
        XCTAssertEqual(state.port0EndPage, 0xFF)
        XCTAssertEqual(registerValue(state.registerC), cValue)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(peekMoveMemory(at: 0x80010, count: 1), [0xA])
        XCTAssertEqual(
            peekMoveMemory(at: 0x20010, count: 1),
            [2],
            "Reset must unconfigure the previous Port 1 mapping"
        )
    }

    func testOutputRegisterPublishesOnlyBeeperLevelEdges() {
        _ = execute([2, 0])
        _ = execute([3, 2, 0, 0, 8])
        _ = execute([8, 0, 1])

        var peripheral = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.outputRegister, 0x800)
        XCTAssertEqual(peripheral.timer2Cycles, 369)
        XCTAssertEqual(peripheral.interruptEnabled, 1)
        XCTAssertEqual(peripheral.keyboardInterruptEnabled, 1)

        var edges = [HPEmu48LegacyAudioEdge](repeating: .init(), count: 4)
        var edgeCount = edges.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_audio_edges($0.baseAddress, $0.count)
        }
        XCTAssertEqual(edgeCount, 1)
        XCTAssertEqual(edges[0].previousOutput, 0)
        XCTAssertEqual(edges[0].nextOutput, 0x800)
        XCTAssertEqual(edges[0].previousLevel, 0)
        XCTAssertEqual(edges[0].nextLevel, 1)
        XCTAssertEqual(edges[0].cycles, 13)

        _ = execute([3, 2, 1, 0, 8])
        _ = execute([8, 0, 1])
        edgeCount = edges.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_audio_edges($0.baseAddress, $0.count)
        }
        XCTAssertEqual(edgeCount, 0)

        _ = execute([3, 2, 0, 0, 0])
        _ = execute([8, 0, 1])
        edgeCount = edges.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_audio_edges($0.baseAddress, $0.count)
        }
        XCTAssertEqual(edgeCount, 1)
        XCTAssertEqual(edges[0].previousOutput, 0x801)
        XCTAssertEqual(edges[0].nextOutput, 0)
        XCTAssertEqual(edges[0].previousLevel, 1)
        XCTAssertEqual(edges[0].nextLevel, 0)
    }

    func testAudioEdgeOverflowIsObservableAndKeepsNewestEvents() {
        _ = execute([2, 0])
        for index in 0..<65 {
            let level: UInt8 = index.isMultiple(of: 2) ? 8 : 0
            _ = execute([3, 2, 0, 0, level])
            _ = execute([8, 0, 1])
        }

        var peripheral = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.droppedAudioEdges, 1)

        var edges = [HPEmu48LegacyAudioEdge](repeating: .init(), count: 65)
        let count = edges.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_audio_edges($0.baseAddress, $0.count)
        }
        XCTAssertEqual(count, 64)
        XCTAssertEqual(edges[0].previousLevel, 1)
        XCTAssertEqual(edges[0].nextLevel, 0)
        XCTAssertEqual(edges[63].previousLevel, 0)
        XCTAssertEqual(edges[63].nextLevel, 1)
    }

    func testKeyboardMatrixAndOnKeyFollowOriginalScanSemantics() {
        XCTAssertEqual(
            hpemu48_legacy_keyboard_set_key(9, 1, 1),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_keyboard_set_key(0, 0x100, 1),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_keyboard_set_key(0, 1, 1),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_keyboard_set_key(1, 2, 1),
            HPEmu48LegacyStatusOK
        )

        _ = execute([2, 0])
        _ = execute([3, 2, 3, 0, 0])
        _ = execute([8, 0, 1])
        var state = execute([8, 0, 3])
        XCTAssertEqual(state.registerC.0, 3)

        var peripheral = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.outputRegister, 3)
        XCTAssertEqual(peripheral.inputRegister, 3)
        XCTAssertEqual(peripheral.keyboardRows.0, 1)
        XCTAssertEqual(peripheral.keyboardRows.1, 2)

        XCTAssertEqual(
            hpemu48_legacy_keyboard_set_key(0, 1, 0),
            HPEmu48LegacyStatusOK
        )
        state = execute([8, 0, 3])
        XCTAssertEqual(state.registerC.0, 2)

        hpemu48_legacy_keyboard_set_on_key(1)
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.onKeyMask, 0x8000)
        XCTAssertEqual(peripheral.inputRegister, 0x8002)
        XCTAssertEqual(peripheral.softwareInterrupt, 1)

        hpemu48_legacy_keyboard_set_on_key(0)
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.onKeyMask, 0)
        XCTAssertEqual(peripheral.inputRegister, 2)
    }

    func testHP50gPrimaryKeysMatchEmu48KMLMatrix() {
        let keys: [(name: String, row: UInt8, mask: UInt16)] = [
            ("F1", 5, 0x01), ("F2", 5, 0x02), ("F3", 5, 0x04),
            ("F4", 5, 0x08), ("F5", 5, 0x10), ("F6", 5, 0x20),
            ("APPS", 5, 0x80), ("MODE", 4, 0x80), ("TOOL", 3, 0x80),
            ("VAR", 2, 0x80), ("STO", 1, 0x80), ("NXT", 0, 0x80),
            ("HIST", 4, 0x40), ("EVAL", 3, 0x40), ("QUOTE", 2, 0x40),
            ("SYMB", 1, 0x40), ("BACKSPACE", 0, 0x40),
            ("POWER", 4, 0x20), ("SQRT", 3, 0x20), ("SIN", 2, 0x20),
            ("COS", 1, 0x20), ("TAN", 0, 0x20),
            ("EEX", 4, 0x10), ("NEGATE", 3, 0x10), ("X", 2, 0x10),
            ("RECIPROCAL", 1, 0x10),
            ("ALPHA", 7, 0x08), ("LSHIFT", 7, 0x04), ("RSHIFT", 7, 0x02),
            ("0", 3, 0x01), ("1", 3, 0x02), ("2", 2, 0x02),
            ("3", 1, 0x02), ("4", 3, 0x04), ("5", 2, 0x04),
            ("6", 1, 0x04), ("7", 3, 0x08), ("8", 2, 0x08),
            ("9", 1, 0x08), (".", 2, 0x01), ("ENTER", 0, 0x01),
            ("+", 0, 0x02), ("-", 0, 0x04), ("*", 0, 0x08),
            ("/", 0, 0x10), ("SPC", 1, 0x01),
            ("RIGHT", 6, 0x01), ("DOWN", 6, 0x02),
            ("LEFT", 6, 0x04), ("UP", 6, 0x08)
        ]

        XCTAssertEqual(keys.count, 50)

        for key in keys {
            hpemu48_legacy_probe_reset()
            XCTAssertEqual(
                hpemu48_legacy_keyboard_set_key(key.row, key.mask, 1),
                HPEmu48LegacyStatusOK,
                key.name
            )
            var peripheral = HPEmu48LegacyPeripheralState()
            hpemu48_legacy_copy_peripheral_state(&peripheral)
            let rows = withUnsafeBytes(of: peripheral.keyboardRows) { Array($0) }
            XCTAssertEqual(rows[Int(key.row)] & UInt8(key.mask), UInt8(key.mask), key.name)

            XCTAssertEqual(
                hpemu48_legacy_keyboard_set_key(key.row, key.mask, 0),
                HPEmu48LegacyStatusOK,
                key.name
            )
            hpemu48_legacy_copy_peripheral_state(&peripheral)
            let releasedRows = withUnsafeBytes(of: peripheral.keyboardRows) { Array($0) }
            XCTAssertEqual(releasedRows[Int(key.row)] & UInt8(key.mask), 0, key.name)
        }

        hpemu48_legacy_probe_reset()
        hpemu48_legacy_keyboard_set_on_key(1)
        var peripheral = HPEmu48LegacyPeripheralState()
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.onKeyMask, 0x8000)
        hpemu48_legacy_keyboard_set_on_key(0)
        hpemu48_legacy_copy_peripheral_state(&peripheral)
        XCTAssertEqual(peripheral.onKeyMask, 0)
    }

    func testTimerIOUsesDeterministicEmu48CycleThresholds() {
        var run: [UInt8] = [1]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &run, run.count),
            HPEmu48LegacyStatusOK
        )

        hpemu48_legacy_probe_advance_cycles(374_833)
        var timer = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.timer1, 0)
        XCTAssertEqual(timer.running, 1)

        var unchangedTimer1: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x37, &unchangedTimer1, 1),
            HPEmu48LegacyStatusOK
        )
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.timer1PhaseMilliCycles, 374_833_000)

        hpemu48_legacy_probe_advance_cycles(1)
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.timer1, 0xF)
        XCTAssertEqual(timer.timer1PhaseMilliCycles, 848)
        XCTAssertEqual(timer.timer2CycleRemainder, 338)

        run[0] = 0
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &run, run.count),
            HPEmu48LegacyStatusOK
        )
        let frozenTimer1 = timer.timer1
        let frozenTimer2 = timer.timer2
        hpemu48_legacy_probe_advance_cycles(1_000_000)
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.running, 0)
        XCTAssertEqual(timer.timer1, frozenTimer1)
        XCTAssertEqual(timer.timer2, frozenTimer2)
    }

    func testCardControlAcknowledgementRaisesIdleNINTBeforeRTI() {
        XCTAssertEqual(
            hpemu48_legacy_probe_set_cards_status(0x0F),
            HPEmu48LegacyStatusOK
        )
        var run: [UInt8] = [1]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &run, run.count),
            HPEmu48LegacyStatusOK
        )

        var acknowledgement: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(
                0x0E,
                &acknowledgement,
                acknowledgement.count
            ),
            HPEmu48LegacyStatusOK
        )
        var timer = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.serviceRequest2 & 0x02, 0x02)

        _ = execute([0, 0xF])
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.softwareInterrupt, 0)
    }

    func testCardStatusReadFollowsCardDetectionEnableLikeEmu48() {
        XCTAssertEqual(
            hpemu48_legacy_probe_set_cards_status(0x0F),
            HPEmu48LegacyStatusOK
        )

        var cardStatus: UInt8 = 0xFF
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(0x0F, &cardStatus, 1, 0),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(cardStatus, 0, "Disabled card detection must report no cards")

        var cardControl: UInt8 = 0x08
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x0E, &cardControl, 1),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(0x0F, &cardStatus, 1, 1),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(cardStatus, 0x0F)

        cardControl = 0
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x0E, &cardControl, 1),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(0x0F, &cardStatus, 1, 0),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(cardStatus, 0)
    }

    func testTimer2NibbleIOAndInterruptRequestSemantics() {
        var timer2Nibbles: [UInt8] = [8, 7, 6, 5, 4, 3, 2, 1]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(
                0x38,
                &timer2Nibbles,
                timer2Nibbles.count
            ),
            HPEmu48LegacyStatusOK
        )
        var slice = [UInt8](repeating: 0, count: 3)
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(0x3A, &slice, slice.count, 0),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(slice, [6, 5, 4])

        var replacement: [UInt8] = [0xF]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x3A, &replacement, 1),
            HPEmu48LegacyStatusOK
        )
        var timer = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.timer2, 0x12345F78)

        var zeroTimer2 = [UInt8](repeating: 0, count: 8)
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x38, &zeroTimer2, zeroTimer2.count),
            HPEmu48LegacyStatusOK
        )
        var control: [UInt8] = [0x3]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &control, 1),
            HPEmu48LegacyStatusOK
        )
        hpemu48_legacy_probe_advance_cycles(663)
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.timer2, 0)
        hpemu48_legacy_probe_advance_cycles(1)
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.timer2, 0xFFFFFFFF)
        XCTAssertEqual(timer.timer2Control, 0xB)
        XCTAssertEqual(timer.serviceRequest1 & 0x4, 0x4)
        XCTAssertEqual(timer.softwareInterrupt, 1)
    }

    func testTimer2ClampsBeforeConsumingShutdownWake() {
        var zeroTimer2 = [UInt8](repeating: 0, count: 8)
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x38, &zeroTimer2, zeroTimer2.count),
            HPEmu48LegacyStatusOK
        )
        var control: [UInt8] = [0x7]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x2F, &control, 1),
            HPEmu48LegacyStatusOK
        )

        hpemu48_legacy_probe_set_shutdown(1)
        hpemu48_legacy_probe_advance_cycles(1_328)

        var timer = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.timer2, 0xFFFFFFFF)
        XCTAssertEqual(timer.timer2Control, 0xB)
        XCTAssertEqual(timer.serviceRequest1 & 0x4, 0x4)
        XCTAssertEqual(timer.softwareInterrupt, 1)
        XCTAssertEqual(timer.shutdownWake, 1)
    }

    func testTimerProbeIOValidatesArgumentsAndMatchesCRCBoundary() {
        var nibble: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(0x40, &nibble, 1, 0),
            HPEmu48LegacyStatusInvalidArgument
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(0x3F, nil, 1, 0),
            HPEmu48LegacyStatusInvalidArgument
        )
        var invalidNibble: [UInt8] = [0x10]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x38, &invalidNibble, 1),
            HPEmu48LegacyStatusInvalidArgument
        )

        var timer = HPEmu48LegacyTimerState()
        var timer2Low = [UInt8](repeating: 0, count: 7)
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(0x38, &timer2Low, 7, 1),
            HPEmu48LegacyStatusOK
        )
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.crc, 0)

        var timer2High: [UInt8] = [0xF]
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x3F, &timer2High, 1),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(0x3F, &timer2High, 1, 1),
            HPEmu48LegacyStatusOK
        )
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertEqual(timer.crc, 0xF78F)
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

    func testRepositoryROMProducesInitialBeeperEdges() throws {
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

        var result = HPEmu48LegacyStepResult()
        for _ in 0..<16 {
            XCTAssertEqual(
                hpemu48_legacy_step(&result),
                HPEmu48LegacyStatusOK
            )
        }
        XCTAssertEqual(result.programCounter, 0x66)
        XCTAssertEqual(result.nextProgramCounter, 0x69)

        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(state.programCounter, 0x69)
        XCTAssertEqual(state.cycles, 127)

        var edges = [HPEmu48LegacyAudioEdge](repeating: .init(), count: 2)
        let count = edges.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_audio_edges($0.baseAddress, $0.count)
        }
        XCTAssertEqual(count, 2)
        XCTAssertEqual(edges[0].cycles, 116)
        XCTAssertEqual(edges[0].previousOutput, 0)
        XCTAssertEqual(edges[0].nextOutput, 0x800)
        XCTAssertEqual(edges[1].cycles, 127)
        XCTAssertEqual(edges[1].previousOutput, 0x800)
        XCTAssertEqual(edges[1].nextOutput, 0)
    }

    func testRepositoryROMTakesTimerDependentWaitLoopFallthrough() throws {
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

        var loopEntryCount = 0
        var loopBranchCount = 0
        var escapedAtStep: Int?
        var escapeCycles: UInt64 = 0
        var escapeTimer1: UInt8 = 0
        var escapeTimer2: UInt32 = 0
        for step in 1...1_500_000 {
            var result = HPEmu48LegacyStepResult()
            XCTAssertEqual(
                hpemu48_legacy_step(&result),
                HPEmu48LegacyStatusOK
            )
            if result.programCounter == 0xB8 {
                loopEntryCount += 1
            }
            if result.programCounter == 0xC2 {
                loopBranchCount += 1
                if result.nextProgramCounter == 0xC7 {
                    var state = HPEmu48LegacyProbeState()
                    hpemu48_legacy_probe_copy_state(&state)
                    escapedAtStep = step
                    escapeCycles = state.cycles
                    var timer = HPEmu48LegacyTimerState()
                    hpemu48_legacy_copy_timer_state(&timer)
                    escapeTimer1 = timer.timer1
                    escapeTimer2 = timer.timer2
                    break
                }
            }
        }

        XCTAssertEqual(loopEntryCount, 1)
        XCTAssertEqual(loopBranchCount, 34_909)
        XCTAssertEqual(escapedAtStep, 70_395)
        XCTAssertEqual(escapeCycles, 1_124_699)
        XCTAssertEqual(escapeTimer1, 0xD)
        XCTAssertEqual(escapeTimer2, 0xFFFFF963)
    }

    func testRepositoryROMDoesNotCrashWithTemporaryPeripheralStubs() throws {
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

    func testRepositoryROMExecutesFirstAppleBUSCCLikeEmu48() throws {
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

        var matched = false
        for _ in 0..<250_000 {
            var before = HPEmu48LegacyProbeState()
            hpemu48_legacy_probe_copy_state(&before)
            var result = HPEmu48LegacyStepResult()
            XCTAssertEqual(hpemu48_legacy_step(&result), HPEmu48LegacyStatusOK)
            if result.programCounter == 0x3FF17 {
                var after = HPEmu48LegacyProbeState()
                hpemu48_legacy_probe_copy_state(&after)
                XCTAssertEqual(before.cycles, 1_910_206)
                XCTAssertEqual(before.hardwareStatus, 0x2)
                XCTAssertEqual(result.opcodePrefix, 8)
                XCTAssertEqual(result.cycleDelta, 6)
                XCTAssertEqual(result.nextProgramCounter, 0x3FF1F)
                XCTAssertEqual(after.hardwareStatus, 0x6)
                matched = true
                break
            }
        }
        XCTAssertTrue(matched, "The HP 50g ROM did not reach its first BUSCC within the expected step count.")
    }

    func testRepositoryROMWakesFromFirstShutdownWithoutExecutingOpcodes() throws {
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

        var result = HPEmu48LegacyStepResult()
        var reachedShutdown = false
        for _ in 0..<250_000 {
            XCTAssertEqual(hpemu48_legacy_step(&result), HPEmu48LegacyStatusOK)
            if result.shutdown != 0 {
                reachedShutdown = true
                break
            }
        }
        XCTAssertTrue(reachedShutdown)
        XCTAssertEqual(result.programCounter, 0x017E7)
        XCTAssertEqual(result.nextProgramCounter, 0x017EA)
        XCTAssertEqual(result.cycleDelta, 6)
        XCTAssertEqual(result.shutdown, 1)

        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(state.programCounter, 0x017EA)
        XCTAssertEqual(state.shutdown, 1)
        let shutdownCycles = state.cycles

        var timer = HPEmu48LegacyTimerState()
        hpemu48_legacy_copy_timer_state(&timer)
        XCTAssertLessThan(timer.timer1, 8)
        let ticksUntilWake = UInt64(timer.timer1) + 1
        let timer1ThresholdMilliCycles: UInt64 = 374_833_152
        let remainingMilliCycles =
            ticksUntilWake * timer1ThresholdMilliCycles
            - timer.timer1PhaseMilliCycles
        let cyclesUntilWake = (remainingMilliCycles + 999) / 1_000
        XCTAssertGreaterThan(cyclesUntilWake, 1)

        var idle = HPEmu48LegacyIdleResult()
        XCTAssertEqual(
            hpemu48_legacy_idle(cyclesUntilWake - 1, &idle),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(idle.woke, 0)
        XCTAssertEqual(idle.shutdown, 1)
        XCTAssertEqual(idle.programCounter, 0x017EA)
        XCTAssertEqual(
            hpemu48_legacy_idle(1, &idle),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(idle.woke, 1)
        XCTAssertEqual(idle.interruptTaken, 0)
        XCTAssertEqual(idle.shutdown, 0)
        XCTAssertEqual(idle.programCounter, 0x017EA)

        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertEqual(state.cycles, shutdownCycles)
        XCTAssertEqual(state.programCounter, 0x017EA)
        XCTAssertEqual(state.shutdown, 0)

        reachedShutdown = false
        for _ in 0..<10_000 {
            XCTAssertEqual(hpemu48_legacy_step(&result), HPEmu48LegacyStatusOK)
            if result.shutdown != 0 {
                reachedShutdown = true
                break
            }
        }
        XCTAssertTrue(reachedShutdown)
        XCTAssertEqual(result.programCounter, 0x017E7)
        XCTAssertEqual(result.nextProgramCounter, 0x017EA)
        XCTAssertEqual(result.cycleDelta, 6)
        XCTAssertEqual(result.shutdown, 1)
        hpemu48_legacy_probe_copy_state(&state)
        XCTAssertGreaterThan(state.cycles, shutdownCycles)
        XCTAssertEqual(state.programCounter, 0x017EA)
        XCTAssertEqual(state.shutdown, 1)
    }
}
