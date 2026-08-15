import Emu48LegacyCore
import XCTest

final class LegacyNetTests: XCTestCase {
    override func setUp() {
        super.setUp()
        hpemu48_legacy_probe_reset()
    }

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

    private func setA(_ value: UInt64) {
        let nibbles = (0..<16).map {
            UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 0xF] + nibbles) // C = value (W)
        _ = execute([0xA, 0xF, 0xA])    // A = C (W)
    }

    private func readIO(_ offset: UInt8) -> UInt8 {
        var nibble: UInt8 = 0xFF
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(offset, &nibble, 1, 0),
            HPEmu48LegacyStatusOK
        )
        return nibble
    }

    private func drainNetBytes(capacity: Int = 16) -> [HPEmu48LegacyNetByte] {
        var bytes = [HPEmu48LegacyNetByte](repeating: .init(), count: capacity)
        let count = bytes.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_net_bytes($0.baseAddress, $0.count)
        }
        return Array(bytes.prefix(count))
    }

    func testNetTransportABIHasStableLayout() {
        XCTAssertEqual(MemoryLayout<HPEmu48LegacyNetByte>.size, 16)
        XCTAssertEqual(MemoryLayout<HPEmu48LegacyNetByte>.stride, 16)
        XCTAssertEqual(
            MemoryLayout<HPEmu48LegacyNetTransportState>.size,
            16
        )
        XCTAssertEqual(
            MemoryLayout<HPEmu48LegacyNetTransportState>.stride,
            16
        )
    }

    func testOutbytTransmitsLowByteOfAAndResetsP() {
        setA(0xAB)
        let state = execute([8, 0, 0xB, 6, 5]) // BUSCC 0x56

        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(readIO(0x0C) & 0x02, 0x02) // Transmitting annunciator

        let bytes = drainNetBytes()
        XCTAssertEqual(bytes.map(\.value), [0xAB])
    }

    func testQueueOverflowDropsOldestBytes() {
        for index in 0...256 {
            setA(UInt64(index & 0xFF))
            _ = execute([8, 0, 0xB, 6, 5])
        }

        var state = HPEmu48LegacyNetTransportState()
        hpemu48_legacy_copy_net_transport_state(&state)
        XCTAssertEqual(state.queuedByteCount, 256)
        XCTAssertEqual(state.droppedByteCount, 1)

        let bytes = drainNetBytes(capacity: 300)
        XCTAssertEqual(bytes.count, 256)
        XCTAssertEqual(bytes.first?.value, 1)
        XCTAssertEqual(bytes.last?.value, 0)
    }

    func testResetClearsNetQueue() {
        setA(0x41)
        _ = execute([8, 0, 0xB, 6, 5])
        XCTAssertEqual(drainNetBytes().count, 1)

        hpemu48_legacy_probe_reset()
        XCTAssertTrue(drainNetBytes().isEmpty)

        var state = HPEmu48LegacyNetTransportState()
        hpemu48_legacy_copy_net_transport_state(&state)
        XCTAssertEqual(state.queuedByteCount, 0)
        XCTAssertEqual(state.droppedByteCount, 0)
    }
}
