import Emu48LegacyCore
import XCTest

final class LegacyStorageSnapshotTests: XCTestCase {
    private static let headerSize = 40
    private static let port0ByteCount = 256 * 1024
    private static let port1ByteCount = 128 * 1024
    private static let port2ByteCount = 128 * 1024

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    func testStorageSnapshotRequiresLoadedROMAndValidCapacity() {
        hpemu48_legacy_unload_rom()
        XCTAssertEqual(hpemu48_legacy_storage_snapshot_size(), 0)

        var byte: UInt8 = 0
        var written = 0
        XCTAssertEqual(
            hpemu48_legacy_copy_storage_snapshot(&byte, 1, &written),
            HPEmu48LegacyStatusROMNotLoaded
        )

        loadROM([0x21, 0x43])
        let required = hpemu48_legacy_storage_snapshot_size()
        var undersized = [UInt8](repeating: 0xA5, count: required - 1)
        let status = undersized.withUnsafeMutableBufferPointer {
            hpemu48_legacy_copy_storage_snapshot(
                $0.baseAddress,
                $0.count,
                &written
            )
        }
        XCTAssertEqual(status, HPEmu48LegacyStatusBufferTooSmall)
        XCTAssertEqual(written, required)
        XCTAssertTrue(undersized.allSatisfy { $0 == 0xA5 })
        XCTAssertEqual(
            hpemu48_legacy_copy_storage_snapshot(nil, required, &written),
            HPEmu48LegacyStatusInvalidArgument
        )
    }

    func testStorageSnapshotPacksFlashAndPortsDeterministically() {
        let packedROM: [UInt8] = [0x21, 0x43]
        loadROM(packedROM)
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0,
                0
            ),
            HPEmu48LegacyStatusOK
        )
        let portNibbles: [UInt8] = [0x0B, 0x0A]
        XCTAssertEqual(
            portNibbles.withUnsafeBufferPointer {
                hpemu48_legacy_probe_write_memory(0, $0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )

        let first = copySnapshot()
        let second = copySnapshot()
        XCTAssertEqual(first, second)
        XCTAssertEqual(
            first.count,
            Self.headerSize + packedROM.count + Self.port0ByteCount +
                Self.port1ByteCount + Self.port2ByteCount
        )
        XCTAssertEqual(Array(first[0..<8]), Array("HP48STG1".utf8))
        XCTAssertEqual(readUInt32(first, at: 8), 1)
        XCTAssertEqual(readUInt32(first, at: 12), 0x51)
        XCTAssertEqual(readUInt32(first, at: 24), UInt32(packedROM.count))
        XCTAssertEqual(readUInt32(first, at: 28), UInt32(Self.port0ByteCount))
        XCTAssertEqual(readUInt32(first, at: 32), UInt32(Self.port1ByteCount))
        XCTAssertEqual(readUInt32(first, at: 36), UInt32(Self.port2ByteCount))

        let flashStart = Self.headerSize
        XCTAssertEqual(Array(first[flashStart..<(flashStart + 2)]), packedROM)
        XCTAssertEqual(first[flashStart + packedROM.count], 0xAB)
    }

    func testStorageSnapshotRestoresAllSegmentsAfterReload() {
        let packedROM: [UInt8] = [0x21, 0x43]
        loadROM(packedROM)
        configurePort0()
        writePort0([0x0B, 0x0A])
        let snapshot = copySnapshot()

        loadROM(packedROM)
        configurePort0()
        XCTAssertEqual(peekPort0(), [0, 0])
        XCTAssertEqual(
            snapshot.withUnsafeBufferPointer {
                hpemu48_legacy_restore_storage_snapshot($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
        configurePort0()
        XCTAssertEqual(peekPort0(), [0x0B, 0x0A])
        XCTAssertEqual(copySnapshot(), snapshot)
    }

    func testInvalidStorageSnapshotNeverMutatesCurrentStorage() {
        loadROM([0x21, 0x43])
        configurePort0()
        writePort0([0x03, 0x04])
        let valid = copySnapshot()
        let baseline = valid

        var invalidMagic = valid
        invalidMagic[0] ^= 0xFF
        assertRejected(invalidMagic, baseline: baseline)

        var invalidVersion = valid
        invalidVersion[8] = 2
        assertRejected(invalidVersion, baseline: baseline)

        var invalidLength = valid
        invalidLength[24] ^= 1
        assertRejected(invalidLength, baseline: baseline)

        assertRejected(Array(valid.dropLast()), baseline: baseline)
        XCTAssertEqual(
            hpemu48_legacy_restore_storage_snapshot(nil, valid.count),
            HPEmu48LegacyStatusInvalidArgument
        )

        loadROM([0x12, 0x34])
        XCTAssertEqual(
            valid.withUnsafeBufferPointer {
                hpemu48_legacy_restore_storage_snapshot($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusInvalidArgument,
            "A snapshot from another base ROM must be rejected"
        )
    }

    private func loadROM(_ packedROM: [UInt8]) {
        XCTAssertEqual(
            packedROM.withUnsafeBufferPointer {
                hpemu48_legacy_load_packed_rom($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
    }

    private func copySnapshot() -> [UInt8] {
        var snapshot = [UInt8](
            repeating: 0,
            count: hpemu48_legacy_storage_snapshot_size()
        )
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
        XCTAssertEqual(written, snapshot.count)
        return snapshot
    }

    private func configurePort0() {
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0,
                0
            ),
            HPEmu48LegacyStatusOK
        )
    }

    private func writePort0(_ nibbles: [UInt8]) {
        XCTAssertEqual(
            nibbles.withUnsafeBufferPointer {
                hpemu48_legacy_probe_write_memory(0, $0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
    }

    private func peekPort0() -> [UInt8] {
        var nibbles = [UInt8](repeating: 0xFF, count: 2)
        XCTAssertEqual(
            nibbles.withUnsafeMutableBufferPointer {
                hpemu48_legacy_probe_peek_memory(0, $0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusOK
        )
        return nibbles
    }

    private func assertRejected(
        _ candidate: [UInt8],
        baseline: [UInt8],
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        XCTAssertEqual(
            candidate.withUnsafeBufferPointer {
                hpemu48_legacy_restore_storage_snapshot($0.baseAddress, $0.count)
            },
            HPEmu48LegacyStatusInvalidArgument,
            file: file,
            line: line
        )
        XCTAssertEqual(copySnapshot(), baseline, file: file, line: line)
    }

    private func readUInt32(_ bytes: [UInt8], at offset: Int) -> UInt32 {
        (0..<4).reduce(0) { value, index in
            value | (UInt32(bytes[offset + index]) << (index * 8))
        }
    }
}
