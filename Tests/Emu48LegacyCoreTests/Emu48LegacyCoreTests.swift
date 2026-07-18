import Emu48LegacyCore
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
}
