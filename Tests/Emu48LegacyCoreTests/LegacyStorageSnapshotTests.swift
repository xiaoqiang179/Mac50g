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

    private func readUInt32(_ bytes: [UInt8], at offset: Int) -> UInt32 {
        (0..<4).reduce(0) { value, index in
            value | (UInt32(bytes[offset + index]) << (index * 8))
        }
    }
}
