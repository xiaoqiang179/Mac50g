import Emu48LegacyCore
import XCTest

final class LegacyRedeyeTests: XCTestCase {
    private let correctionMasks: [UInt8] = [0x78, 0xE6, 0xD5, 0x8B]

    override func setUp() {
        super.setUp()
        hpemu48_legacy_probe_reset()
    }

    private func correctionBits(for value: UInt8) -> UInt8 {
        correctionMasks.reduce(0) { result, mask in
            let parity = UInt8((value & mask).nonzeroBitCount & 1)
            return (result << 1) | parity
        }
    }

    private func frameHalfBits(
        for value: UInt8,
        missedBits: Set<Int> = [],
        toggledBits: Set<Int> = []
    ) -> [UInt8] {
        var frame =
            UInt16(value) |
            (UInt16(correctionBits(for: value)) << 8)
        for bit in toggledBits {
            frame ^= UInt16(1) << bit
        }

        var halfBits: [UInt8] = [0, 0, 0, 1, 1, 1]
        for bit in stride(from: 11, through: 0, by: -1) {
            if missedBits.contains(bit) {
                halfBits.append(contentsOf: [0, 0])
            } else if frame & (UInt16(1) << bit) != 0 {
                halfBits.append(contentsOf: [1, 0])
            } else {
                halfBits.append(contentsOf: [0, 1])
            }
        }
        return halfBits
    }

    private func writeHalfBits(_ halfBits: [UInt8]) {
        for halfBit in halfBits {
            var nibble = halfBit
            XCTAssertEqual(
                hpemu48_legacy_probe_write_io(0x1D, &nibble, 1),
                HPEmu48LegacyStatusOK
            )
        }
    }

    private func drainPrinterBytes(capacity: Int = 16)
        -> [HPEmu48LegacyPrinterByte] {
        var bytes = [
            HPEmu48LegacyPrinterByte
        ](repeating: .init(), count: capacity)
        let count = bytes.withUnsafeMutableBufferPointer {
            hpemu48_legacy_drain_printer_bytes($0.baseAddress, $0.count)
        }
        return Array(bytes.prefix(count))
    }

    func testLCRAndLBRRestoreLedServiceRequestSemantics() {
        var enabledAndEmpty: UInt8 = 0x04
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x1C, &enabledAndEmpty, 1),
            HPEmu48LegacyStatusOK
        )

        var transport = HPEmu48LegacyPrinterTransportState()
        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.ledControl, 0x04)
        XCTAssertEqual(transport.ledServiceRequest, 1)
        XCTAssertEqual(transport.softwareInterrupt, 1)

        hpemu48_legacy_probe_reset()
        var enabledAndFull: UInt8 = 0x05
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x1C, &enabledAndFull, 1),
            HPEmu48LegacyStatusOK
        )
        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.ledServiceRequest, 0)
        XCTAssertEqual(transport.softwareInterrupt, 0)

        var ledBuffer: UInt8 = 0x0F
        XCTAssertEqual(
            hpemu48_legacy_probe_write_io(0x1D, &ledBuffer, 1),
            HPEmu48LegacyStatusOK
        )
        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.ledBuffer, 1)
        XCTAssertEqual(transport.ledServiceRequest, 1)
        XCTAssertEqual(transport.softwareInterrupt, 1)

        var registers = [UInt8](repeating: 0xFF, count: 2)
        XCTAssertEqual(
            registers.withUnsafeMutableBufferPointer {
                hpemu48_legacy_probe_read_io(
                    0x1C,
                    $0.baseAddress,
                    $0.count,
                    0
                )
            },
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(registers, [0x04, 0x01])
    }

    func testPrinterTransportABIHasStableLayout() {
        XCTAssertEqual(MemoryLayout<HPEmu48LegacyPrinterByte>.size, 16)
        XCTAssertEqual(MemoryLayout<HPEmu48LegacyPrinterByte>.stride, 16)
        XCTAssertEqual(
            MemoryLayout<HPEmu48LegacyPrinterTransportState>.size,
            24
        )
        XCTAssertEqual(
            MemoryLayout<HPEmu48LegacyPrinterTransportState>.stride,
            24
        )
    }

    func testRedeyeDecodesValidAndCorrectableFrames() {
        hpemu48_legacy_probe_advance_cycles(321)
        // 固定向量来自 0xD41：校验位 0xD、数据字节 0x41。
        writeHalfBits([
            0, 0, 0, 1, 1, 1,
            1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0,
            0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 0,
        ])
        writeHalfBits(frameHalfBits(for: 0x52, missedBits: [3]))
        writeHalfBits(frameHalfBits(for: 0x63, missedBits: [1, 6]))

        let bytes = drainPrinterBytes()
        XCTAssertEqual(bytes.count, 3)
        XCTAssertEqual(bytes.map(\.value), [0x41, 0x52, 0x63])
        XCTAssertEqual(bytes.map(\.decodeStatus), [0, 1, 1])
        XCTAssertEqual(bytes.map(\.missedBitCount), [0, 1, 2])
        XCTAssertEqual(bytes.map(\.cycles), [321, 321, 321])
    }

    func testRedeyeEmitsErrorCharacterForUncorrectableFrames() {
        writeHalfBits(
            frameHalfBits(for: 0x7A, missedBits: [0, 1, 2])
        )
        writeHalfBits(
            frameHalfBits(for: 0x35, toggledBits: [8])
        )

        let bytes = drainPrinterBytes()
        XCTAssertEqual(bytes.count, 2)
        XCTAssertEqual(bytes.map(\.value), [0x7F, 0x7F])
        XCTAssertEqual(bytes.map(\.decodeStatus), [2, 2])
        XCTAssertEqual(bytes.map(\.missedBitCount), [3, 0])
    }

    func testNoiseAndResetDoNotPublishPartialFrames() {
        writeHalfBits([1, 1, 0, 1, 0, 1, 0])
        XCTAssertTrue(drainPrinterBytes().isEmpty)

        let frame = frameHalfBits(for: 0x2A)
        writeHalfBits(Array(frame.prefix(18)))
        var transport = HPEmu48LegacyPrinterTransportState()
        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.frameStarted, 1)
        XCTAssertGreaterThan(transport.frameHalfBitCount, 0)

        hpemu48_legacy_unload_rom()
        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.frameStarted, 0)
        XCTAssertEqual(transport.frameHalfBitCount, 0)
        XCTAssertEqual(transport.halfBitData, 0)
        XCTAssertEqual(transport.queuedByteCount, 0)
        XCTAssertEqual(transport.droppedByteCount, 0)

        writeHalfBits(frame)
        XCTAssertEqual(drainPrinterBytes().map(\.value), [0x2A])
    }

    func testAdjacentFramesPreserveByteOrder() {
        for value: UInt8 in [0x00, 0x1B, 0xFF] {
            writeHalfBits(frameHalfBits(for: value))
        }
        XCTAssertEqual(
            drainPrinterBytes().map(\.value),
            [0x00, 0x1B, 0xFF]
        )
    }

    func testStorageRestoreDiscardsUnsnapshottedPartialFrameAndQueue() {
        var packedROM: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(
                &packedROM,
                packedROM.count
            ),
            HPEmu48LegacyStatusOK
        )
        defer { hpemu48_legacy_unload_rom() }

        let snapshotSize = hpemu48_legacy_storage_snapshot_size()
        XCTAssertGreaterThan(snapshotSize, 0)
        var snapshot = [UInt8](repeating: 0, count: snapshotSize)
        var written = 0
        XCTAssertEqual(
            snapshot.withUnsafeMutableBufferPointer {
                hpemu48_legacy_copy_storage_snapshot(
                    $0.baseAddress,
                    $0.count,
                    &written
                )
            },
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(written, snapshotSize)

        writeHalfBits(frameHalfBits(for: 0x42))
        writeHalfBits(Array(frameHalfBits(for: 0x24).prefix(18)))
        var transport = HPEmu48LegacyPrinterTransportState()
        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.queuedByteCount, 1)
        XCTAssertEqual(transport.frameStarted, 1)

        XCTAssertEqual(
            snapshot.withUnsafeBufferPointer {
                hpemu48_legacy_restore_storage_snapshot(
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmu48LegacyStatusOK
        )
        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.queuedByteCount, 0)
        XCTAssertEqual(transport.frameStarted, 0)
        XCTAssertEqual(transport.frameHalfBitCount, 0)
        XCTAssertEqual(transport.halfBitData, 0)
    }

    func testPrinterQueueOverflowIsObservableAndKeepsNewestBytes() {
        for index in 0...256 {
            writeHalfBits(
                frameHalfBits(for: UInt8(truncatingIfNeeded: index))
            )
        }

        var transport = HPEmu48LegacyPrinterTransportState()
        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.queuedByteCount, 256)
        XCTAssertEqual(transport.droppedByteCount, 1)

        let bytes = drainPrinterBytes(capacity: 300)
        XCTAssertEqual(bytes.count, 256)
        XCTAssertEqual(bytes.first?.value, 1)
        XCTAssertEqual(bytes.last?.value, 0)

        hpemu48_legacy_copy_printer_transport_state(&transport)
        XCTAssertEqual(transport.queuedByteCount, 0)
        XCTAssertEqual(transport.droppedByteCount, 1)
        XCTAssertEqual(hpemu48_legacy_drain_printer_bytes(nil, 1), 0)
    }
}
