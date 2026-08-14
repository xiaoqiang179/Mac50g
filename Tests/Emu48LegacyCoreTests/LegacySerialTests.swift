import Emu48LegacyCore
import XCTest

final class LegacySerialTests: XCTestCase {
    override func setUp() {
        super.setUp()
        hpemu48_legacy_probe_reset()
    }

    private func writeIO(
        _ offset: UInt8,
        _ nibbles: [UInt8]
    ) {
        XCTAssertEqual(
            nibbles.withUnsafeBufferPointer {
                hpemu48_legacy_probe_write_io(
                    offset,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmu48LegacyStatusOK
        )
    }

    private func readIO(_ offset: UInt8) -> UInt8 {
        var nibble: UInt8 = 0xFF
        XCTAssertEqual(
            hpemu48_legacy_probe_read_io(offset, &nibble, 1, 0),
            HPEmu48LegacyStatusOK
        )
        return nibble
    }

    private func enableSerial(_ ioc: UInt8 = 0x08 /* SON */) {
        writeIO(0x10, [ioc])
    }

    private func writeSerialByte(_ value: UInt8) {
        writeIO(0x16, [value & 0x0F, value >> 4])
    }

    private func drainSerialBytes(capacity: Int = 16)
        -> [HPEmu48LegacySerialByte] {
        var bytes = [
            HPEmu48LegacySerialByte
        ](repeating: .init(), count: capacity)
        let count = bytes.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_serial_bytes($0.baseAddress, $0.count)
        }
        return Array(bytes.prefix(count))
    }

    func testSerialTransportABIHasStableLayout() {
        XCTAssertEqual(MemoryLayout<HPEmu48LegacySerialByte>.size, 16)
        XCTAssertEqual(MemoryLayout<HPEmu48LegacySerialByte>.stride, 16)
        XCTAssertEqual(
            MemoryLayout<HPEmu48LegacySerialTransportState>.size,
            24
        )
        XCTAssertEqual(
            MemoryLayout<HPEmu48LegacySerialTransportState>.stride,
            24
        )
    }

    func testTBRTransmitsByteWhenSerialOn() {
        hpemu48_legacy_probe_advance_cycles(321)
        enableSerial()
        writeSerialByte(0x41)

        let bytes = drainSerialBytes()
        XCTAssertEqual(bytes.count, 1)
        XCTAssertEqual(bytes.map(\.value), [0x41])
        XCTAssertEqual(bytes.map(\.cycles), [321])

        // The byte is consumed synchronously, so the transmitter reads idle.
        XCTAssertEqual(readIO(0x12) & 0x03, 0) // TBF | TBZ == 0
    }

    func testTBRWriteIgnoredWhenSerialOff() {
        writeSerialByte(0x41)
        XCTAssertTrue(drainSerialBytes().isEmpty)
    }

    func testIOCClearResetsSerialRegisters() {
        enableSerial()
        writeSerialByte(0x41)
        XCTAssertEqual(drainSerialBytes().count, 1)

        enableSerial(0x00) // SON cleared
        XCTAssertEqual(readIO(0x10), 0)
        XCTAssertEqual(readIO(0x11) & 0x07, 0) // RER | RBZ | RBF == 0
        XCTAssertEqual(readIO(0x12), 0)
    }

    func testETBEInterruptRaisesSoftwareInterrupt() {
        enableSerial(0x0C) // SON | ETBE

        var state = HPEmu48LegacySerialTransportState()
        hpemu48_legacy_copy_serial_transport_state(&state)
        XCTAssertEqual(state.softwareInterrupt, 1)
        XCTAssertEqual(state.ioControl, 0x0C)

        writeSerialByte(0x42)
        XCTAssertEqual(drainSerialBytes().map(\.value), [0x42])

        hpemu48_legacy_copy_serial_transport_state(&state)
        XCTAssertEqual(state.softwareInterrupt, 1)
    }

    func testQueueOverflowKeepsNewestBytes() {
        enableSerial()
        for index in 0...256 {
            writeSerialByte(UInt8(truncatingIfNeeded: index))
        }

        var state = HPEmu48LegacySerialTransportState()
        hpemu48_legacy_copy_serial_transport_state(&state)
        XCTAssertEqual(state.queuedByteCount, 256)
        XCTAssertEqual(state.droppedByteCount, 1)

        let bytes = drainSerialBytes(capacity: 300)
        XCTAssertEqual(bytes.count, 256)
        XCTAssertEqual(bytes.first?.value, 1)
        XCTAssertEqual(bytes.last?.value, 0)
        XCTAssertEqual(hpemu48_legacy_drain_serial_bytes(nil, 1), 0)
    }

    func testResetClearsSerialQueue() {
        enableSerial()
        writeSerialByte(0x41)
        hpemu48_legacy_probe_reset()
        XCTAssertTrue(drainSerialBytes().isEmpty)

        var state = HPEmu48LegacySerialTransportState()
        hpemu48_legacy_copy_serial_transport_state(&state)
        XCTAssertEqual(state.queuedByteCount, 0)
        XCTAssertEqual(state.droppedByteCount, 0)
    }

    func testRCSReadReturnsRXAndCRERClearsRER() {
        enableSerial()
        writeIO(0x11, [0x07]) // RER | RBZ | RBF
        XCTAssertEqual(readIO(0x11), 0x0F) // | RX

        writeIO(0x13, [0x00]) // CRER clears RER
        XCTAssertEqual(readIO(0x11), 0x0B) // RX | RBZ | RBF
    }
}
