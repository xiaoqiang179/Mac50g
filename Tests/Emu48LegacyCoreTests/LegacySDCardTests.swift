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

    private func configureQSystemRAM() {
        loadMinimalROM()
        XCTAssertEqual(
            hpemu48_legacy_probe_configure_module(
                HPEmu48LegacyModulePort0,
                0x80,
                0x7F
            ),
            HPEmu48LegacyStatusOK
        )
    }

    private func setDataPointer1(_ address: UInt32) {
        let nibbles = (0..<5).map {
            UInt8(truncatingIfNeeded: address >> ($0 * 4)) & 0xF
        }
        _ = execute([3, 4] + nibbles)
        _ = execute([1, 3, 5])
    }

    private func writeBytes(_ bytes: [UInt8], at address: UInt32) {
        let nibbles = bytes.flatMap { [$0 & 0xF, $0 >> 4] }
        writeNibbles(nibbles, at: address)
    }

    private func writeNibbles(_ nibbles: [UInt8], at address: UInt32) {
        XCTAssertEqual(
            nibbles.withUnsafeBufferPointer {
                hpemu48_legacy_probe_write_memory(
                    address,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmu48LegacyStatusOK
        )
    }

    private func packedNibbles(_ value: UInt32, count: Int) -> [UInt8] {
        (0..<count).map {
            UInt8(truncatingIfNeeded: value >> ($0 * 4)) & 0xF
        }
    }

    private func globalName(_ name: String) -> [UInt8] {
        let bytes = Array(name.utf8)
        precondition(bytes.count <= 0xFF)
        return packedNibbles(0x2E48, count: 5)
            + packedNibbles(UInt32(bytes.count), count: 2)
            + bytes.flatMap { [$0 & 0xF, $0 >> 4] }
    }

    private func stringObject(_ text: String) -> [UInt8] {
        let bytes = Array(text.utf8)
        return packedNibbles(0x2A2C, count: 5)
            + packedNibbles(UInt32(5 + bytes.count * 2), count: 5)
            + bytes.flatMap { [$0 & 0xF, $0 >> 4] }
    }

    private func registerValue<T>(_ register: T) -> UInt64 {
        withUnsafeBytes(of: register) { bytes in
            bytes.prefix(16).enumerated().reduce(0) {
                $0 | (UInt64($1.element & 0xF) << ($1.offset * 4))
            }
        }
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

    func testBUSCCPortTagMapsSDAndAdvancesD1() {
        let address: UInt32 = 0x80100
        configureQSystemRAM()
        writeBytes([2, UInt8(ascii: "S"), UInt8(ascii: "D")], at: address)
        setDataPointer1(address)

        let state = execute([8, 0, 0xB, 1, 6])

        XCTAssertEqual(registerValue(state.registerA) & 0xFFFFF, 4)
        XCTAssertEqual(state.dataPointer1, address + 6)
        XCTAssertEqual(state.carry, 0)
    }

    func testBUSCCPortTagMapsAllKnownPrefixes() {
        let address: UInt32 = 0x80100
        let mappings: [(Character, UInt64)] = [
            ("H", 0),
            ("0", 1), ("R", 1),
            ("1", 2), ("E", 2),
            ("2", 3), ("F", 3),
            ("3", 4), ("S", 4),
        ]
        configureQSystemRAM()

        for (character, expectedPort) in mappings {
            writeBytes(
                [1, character.asciiValue!],
                at: address
            )
            setDataPointer1(address)
            let state = execute([8, 0, 0xB, 1, 6])
            XCTAssertEqual(
                registerValue(state.registerA) & 0xFFFFF,
                expectedPort
            )
            XCTAssertEqual(state.dataPointer1, address + 4)
            XCTAssertEqual(state.carry, 0)
        }
    }

    func testBUSCCPortTagRejectsUnknownPrefixWithoutMutation() {
        let address: UInt32 = 0x80100
        configureQSystemRAM()
        writeBytes([1, UInt8(ascii: "X")], at: address)
        setDataPointer1(address)
        var before = HPEmu48LegacyProbeState()
        hpemu48_legacy_probe_copy_state(&before)

        let state = execute([8, 0, 0xB, 1, 6])

        XCTAssertEqual(state.dataPointer1, before.dataPointer1)
        XCTAssertEqual(registerValue(state.registerA), registerValue(before.registerA))
        XCTAssertEqual(state.carry, 1)
    }

    func testBUSCCPreparePathFindsGlobalNameFile() throws {
        let cardPath = temporaryCardPath
        let objectAddress: UInt32 = 0x80100
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        XCTAssertTrue(createCard(at: cardPath))
        try Data([1, 2, 3]).write(
            to: URL(fileURLWithPath: cardPath).appendingPathComponent("FILE")
        )
        configureQSystemRAM()
        XCTAssertTrue(mountCard(at: cardPath))
        let object = globalName("FILE")
        writeNibbles(object, at: objectAddress)
        setDataPointer1(objectAddress)

        let state = execute([8, 0, 0xB, 2, 6])

        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(
            state.dataPointer1,
            objectAddress + UInt32(object.count)
        )
    }

    func testBUSCCPreparePathFindsNestedListAndStopsAtTerminator() throws {
        let cardPath = temporaryCardPath
        let directoryURL = URL(fileURLWithPath: cardPath)
            .appendingPathComponent("DIR")
        let objectAddress: UInt32 = 0x80100
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        XCTAssertTrue(createCard(at: cardPath))
        try FileManager.default.createDirectory(
            at: directoryURL,
            withIntermediateDirectories: false
        )
        try Data([4, 5, 6]).write(
            to: directoryURL.appendingPathComponent("ITEM")
        )
        configureQSystemRAM()
        XCTAssertTrue(mountCard(at: cardPath))
        let body = globalName("DIR") + stringObject("ITEM")
        let object = packedNibbles(0x2A74, count: 5)
            + body
            + packedNibbles(0x312B, count: 5)
        writeNibbles(object, at: objectAddress)
        setDataPointer1(objectAddress)

        let state = execute([8, 0, 0xB, 2, 6])

        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(
            state.dataPointer1,
            objectAddress + UInt32(5 + body.count),
            "ARM helper leaves D1 pointing at the list terminator"
        )
    }

    func testBUSCCPreparePathReportsMissingFileAfterConsumingName() {
        let cardPath = temporaryCardPath
        let objectAddress: UInt32 = 0x80100
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        XCTAssertTrue(createCard(at: cardPath))
        configureQSystemRAM()
        XCTAssertTrue(mountCard(at: cardPath))
        let object = globalName("MISSING")
        writeNibbles(object, at: objectAddress)
        setDataPointer1(objectAddress)

        let state = execute([8, 0, 0xB, 2, 6])

        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(
            state.dataPointer1,
            objectAddress + UInt32(object.count)
        )
    }

    func testBUSCCPreparePathWithoutCardDoesNotConsumeInput() {
        let objectAddress: UInt32 = 0x80100
        configureQSystemRAM()
        writeNibbles(globalName("FILE"), at: objectAddress)
        setDataPointer1(objectAddress)

        let state = execute([8, 0, 0xB, 2, 6])

        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.dataPointer1, objectAddress)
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
