import Emu48LegacyCore
import Foundation
import XCTest

final class LegacySDCardTests: XCTestCase {
    private var temporaryCardPath: String {
        (NSTemporaryDirectory() as NSString).appendingPathComponent(
            "mac50g-sd-test-\(UUID().uuidString)"
        )
    }

    private func execute(_ nibbles: [UInt8]) -> HPEmu48LegacyProbeState {
        precondition(nibbles.count <= 21)
        var window = nibbles + [UInt8](
            repeating: 0,
            count: 21 - nibbles.count
        )
        window.withUnsafeMutableBufferPointer {
            hpemu48_legacy_eval_opcode($0.baseAddress)
        }
        var state = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&state)
        return state
    }

    private func loadMinimalROM() {
        var packedROM: [UInt8] = [0]
        XCTAssertEqual(
            hpemu48_legacy_load_packed_rom(&packedROM, packedROM.count),
            HPEmu48LegacyStatusOK
        )
    }

    private func createCard(at path: String) -> Bool {
        path.withCString {
            hpemu48_legacy_sd_create_directory($0)
        } == HPEmu48LegacyStatusOK
    }

    private func mountCard(at path: String) -> Bool {
        path.withCString {
            hpemu48_legacy_sd_mount($0)
        } == HPEmu48LegacyStatusOK
    }

    override func setUp() {
        super.setUp()
        hpemu48_legacy_probe_reset()
    }

    override func tearDown() {
        _ = hpemu48_legacy_sd_unmount()
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    func testCreateMountAndUnmountDirectoryCard() {
        let path = temporaryCardPath
        defer { try? FileManager.default.removeItem(atPath: path) }

        XCTAssertTrue(createCard(at: path))
        loadMinimalROM()
        XCTAssertTrue(mountCard(at: path))
        XCTAssertNotEqual(hpemu48_legacy_sd_is_mounted(), 0)

        XCTAssertEqual(
            hpemu48_legacy_sd_unmount(),
            HPEmu48LegacyStatusOK
        )
        XCTAssertEqual(hpemu48_legacy_sd_is_mounted(), 0)
    }

    func testMountRejectsRegularFileAndMissingPath() throws {
        let path = temporaryCardPath
        defer { try? FileManager.default.removeItem(atPath: path) }
        try Data().write(to: URL(fileURLWithPath: path))
        loadMinimalROM()

        XCTAssertFalse(mountCard(at: path))
        XCTAssertFalse(mountCard(at: path + "-missing"))
        XCTAssertEqual(hpemu48_legacy_sd_is_mounted(), 0)
    }

    func testMountRequiresLoadedROM() throws {
        let path = temporaryCardPath
        defer { try? FileManager.default.removeItem(atPath: path) }
        try FileManager.default.createDirectory(
            atPath: path,
            withIntermediateDirectories: false
        )

        XCTAssertFalse(mountCard(at: path))
        XCTAssertEqual(hpemu48_legacy_sd_is_mounted(), 0)
    }

    func testCardInfoUsesContainingVolumeCapacity() {
        let path = temporaryCardPath
        defer { try? FileManager.default.removeItem(atPath: path) }

        XCTAssertTrue(createCard(at: path))
        loadMinimalROM()
        XCTAssertTrue(mountCard(at: path))

        var totalBytes: UInt64 = 0
        var totalSectors: UInt64 = 0
        XCTAssertEqual(
            hpemu48_legacy_sd_get_info(&totalBytes, &totalSectors),
            HPEmu48LegacyStatusOK
        )
        XCTAssertGreaterThan(totalBytes, 0)
        XCTAssertEqual(totalSectors, totalBytes / 512)
    }

    func testBUSCCCardPresenceAndWriteProtection() {
        let path = temporaryCardPath
        defer { try? FileManager.default.removeItem(atPath: path) }
        loadMinimalROM()

        var state = execute([8, 0, 0xB, 4, 6])
        XCTAssertEqual(state.carry, 0)

        XCTAssertTrue(createCard(at: path))
        XCTAssertTrue(mountCard(at: path))
        state = execute([8, 0, 0xB, 4, 6])
        XCTAssertEqual(state.carry, 1)

        state = execute([8, 0, 0xB, 5, 6])
        XCTAssertEqual(state.carry, 0)
    }

    func testCreateDirectoryRejectsExistingPathAndNull() throws {
        let path = temporaryCardPath
        defer { try? FileManager.default.removeItem(atPath: path) }
        try FileManager.default.createDirectory(
            atPath: path,
            withIntermediateDirectories: false
        )

        XCTAssertFalse(createCard(at: path))
        XCTAssertEqual(
            hpemu48_legacy_sd_create_directory(nil),
            HPEmu48LegacyStatusInvalidArgument
        )
    }
}
