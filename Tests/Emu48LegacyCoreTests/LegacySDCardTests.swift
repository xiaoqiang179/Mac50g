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

    private func setAddressRegister(_ address: UInt32, selector: UInt8) {
        _ = execute([3, 4] + packedNibbles(address, count: 5))
        _ = execute([1, 0, selector])
    }

    private func setRegisterB(_ value: UInt32) {
        _ = execute([3, 4] + packedNibbles(value, count: 5))
        _ = execute([0xA, 0xF, 5])
    }

    private func writePackedMemoryValue(_ value: UInt32, at address: UInt32) {
        writeNibbles(packedNibbles(value, count: 5), at: address)
    }

    private func peekNibbles(at address: UInt32, count: Int) -> [UInt8] {
        var nibbles = [UInt8](repeating: 0xFF, count: count)
        XCTAssertEqual(
            nibbles.withUnsafeMutableBufferPointer {
                hpemu48_legacy_probe_peek_memory(
                    address,
                    $0.baseAddress,
                    $0.count
                )
            },
            HPEmu48LegacyStatusOK
        )
        return nibbles
    }

    private func configureRPLTemporaryMemory(
        tempTop: UInt32 = 0x81000,
        returnStackTop: UInt32 = 0x81020,
        dataStackTop: UInt32 = 0x82000
    ) {
        writePackedMemoryValue(tempTop, at: 0x806EE)
        writePackedMemoryValue(returnStackTop, at: 0x806F3)
        writePackedMemoryValue(dataStackTop, at: 0x806F8)
        writePackedMemoryValue(
            (dataStackTop - returnStackTop) / 5,
            at: 0x80E9B
        )
    }

    private func executeAccessSD(_ selector: UInt8) -> HPEmu48LegacyProbeState {
        _ = execute([2, selector])
        return execute([8, 0, 0xB, 0, 6])
    }

    private func preparePath(
        _ name: String,
        at address: UInt32 = 0x80100
    ) -> HPEmu48LegacyProbeState {
        writeNibbles(globalName(name), at: address)
        setDataPointer1(address)
        return execute([8, 0, 0xB, 2, 6])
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

    func testACCESSSDStatAndFreeSpaceUseARMCarryConvention() throws {
        let cardPath = temporaryCardPath
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        XCTAssertTrue(createCard(at: cardPath))
        try Data([1, 2, 3, 4, 5]).write(
            to: URL(fileURLWithPath: cardPath).appendingPathComponent("ITEM")
        )
        configureQSystemRAM()
        XCTAssertTrue(mountCard(at: cardPath))
        XCTAssertEqual(preparePath("ITEM").carry, 0)

        var state = executeAccessSD(5)
        XCTAssertEqual(registerValue(state.registerA) & 0xFFFF_FFFF, 5)
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.nibblePointer, 0)

        state = executeAccessSD(8)
        XCTAssertNotEqual(
            registerValue(state.registerA) & 0xFFFF_FFFF,
            UInt64(UInt32(bitPattern: -200))
        )
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.nibblePointer, 0)
    }

    func testACCESSSDReadCreatesTemporaryStringObject() throws {
        let cardPath = temporaryCardPath
        let fileBytes = Array("HPHP49-X".utf8) + [0x2C, 0xA2, 0x50]
        let tempTop: UInt32 = 0x81000
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        XCTAssertTrue(createCard(at: cardPath))
        try Data(fileBytes).write(
            to: URL(fileURLWithPath: cardPath).appendingPathComponent("ITEM")
        )
        configureQSystemRAM()
        configureRPLTemporaryMemory(tempTop: tempTop)
        XCTAssertTrue(mountCard(at: cardPath))
        XCTAssertEqual(preparePath("ITEM").carry, 0)

        let state = executeAccessSD(3)
        let objectAddress = tempTop + 1

        XCTAssertEqual(state.carry, 0)
        XCTAssertEqual(state.nibblePointer, 0)
        XCTAssertEqual(
            registerValue(state.registerR0) & 0xFFFFF,
            UInt64(objectAddress)
        )
        XCTAssertEqual(
            peekNibbles(at: objectAddress, count: 5),
            packedNibbles(0x2A2C, count: 5)
        )
        XCTAssertEqual(
            peekNibbles(at: objectAddress + 5, count: 5),
            packedNibbles(UInt32(fileBytes.count * 2 + 5), count: 5)
        )
        XCTAssertEqual(
            peekNibbles(at: objectAddress + 10, count: fileBytes.count * 2),
            fileBytes.flatMap { [$0 & 0xF, $0 >> 4] }
        )
    }

    func testACCESSSDStoreWritesHPHeaderAndPackedObject() throws {
        let cardPath = temporaryCardPath
        let nameAddress: UInt32 = 0x80100
        let dataAddress: UInt32 = 0x80200
        let objectNibbles: [UInt8] = [
            0xC, 2, 0xA, 2, 0,
            5, 0, 0, 0, 0,
            0xB, 0xA
        ]
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        XCTAssertTrue(createCard(at: cardPath))
        configureQSystemRAM()
        XCTAssertTrue(mountCard(at: cardPath))
        writeNibbles(globalName("SAVED"), at: nameAddress)
        writeNibbles(objectNibbles, at: dataAddress)
        setAddressRegister(nameAddress, selector: 8)
        setAddressRegister(dataAddress, selector: 9)
        setRegisterB(UInt32(objectNibbles.count))

        let state = executeAccessSD(9)
        let saved = try Data(
            contentsOf: URL(fileURLWithPath: cardPath)
                .appendingPathComponent("SAVED")
        )
        let packedObject = stride(
            from: 0,
            to: objectNibbles.count,
            by: 2
        ).map {
            objectNibbles[$0] | (objectNibbles[$0 + 1] << 4)
        }

        XCTAssertEqual(Array(saved.prefix(8)), Array("HPHP49-X".utf8))
        XCTAssertEqual(Array(saved.dropFirst(8)), packedObject)
        XCTAssertEqual(registerValue(state.registerB) & 0xFFFF_FFFF, 0)
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.nibblePointer, 0)
    }

    func testACCESSSDDeleteRemovesPreparedFile() throws {
        let cardPath = temporaryCardPath
        let fileURL = URL(fileURLWithPath: cardPath)
            .appendingPathComponent("REMOVE")
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        XCTAssertTrue(createCard(at: cardPath))
        try Data([7, 8, 9]).write(to: fileURL)
        configureQSystemRAM()
        XCTAssertTrue(mountCard(at: cardPath))
        XCTAssertEqual(preparePath("REMOVE").carry, 0)

        let state = executeAccessSD(12)

        XCTAssertFalse(FileManager.default.fileExists(atPath: fileURL.path))
        XCTAssertEqual(registerValue(state.registerB) & 0xFFFF_FFFF, 0)
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.nibblePointer, 0)
    }

    func testACCESSSDReportsNoCardAndResetsP() {
        configureQSystemRAM()

        let state = executeAccessSD(8)

        XCTAssertEqual(
            registerValue(state.registerA) & 0xFFFF_FFFF,
            UInt64(UInt32(bitPattern: -200))
        )
        XCTAssertEqual(state.carry, 1)
        XCTAssertEqual(state.nibblePointer, 0)
    }

    func testBUSCCFormatClearsOnlyDedicatedCardDirectory() throws {
        let cardPath = temporaryCardPath
        let rootURL = URL(fileURLWithPath: cardPath)
        let nestedURL = rootURL.appendingPathComponent("DIR")
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        XCTAssertTrue(createCard(at: cardPath))
        try FileManager.default.createDirectory(
            at: nestedURL,
            withIntermediateDirectories: false
        )
        try Data([1]).write(to: rootURL.appendingPathComponent("ROOT"))
        try Data([2]).write(to: nestedURL.appendingPathComponent("NESTED"))
        configureQSystemRAM()
        XCTAssertTrue(mountCard(at: cardPath))

        let state = execute([8, 0, 0xB, 6, 6])
        let remaining = try FileManager.default.contentsOfDirectory(
            atPath: cardPath
        )

        XCTAssertEqual(remaining, [".mac50g-sd-card"])
        XCTAssertEqual(registerValue(state.registerC) & 0xFFFF_FFFF, 0)
        XCTAssertEqual(state.carry, 0)
    }

    func testBUSCCFormatRefusesUnmarkedMountedDirectory() throws {
        let cardPath = temporaryCardPath
        let fileURL = URL(fileURLWithPath: cardPath)
            .appendingPathComponent("KEEP")
        defer { try? FileManager.default.removeItem(atPath: cardPath) }
        try FileManager.default.createDirectory(
            atPath: cardPath,
            withIntermediateDirectories: false
        )
        try Data([3]).write(to: fileURL)
        configureQSystemRAM()
        XCTAssertTrue(mountCard(at: cardPath))

        let state = execute([8, 0, 0xB, 6, 6])

        XCTAssertTrue(FileManager.default.fileExists(atPath: fileURL.path))
        XCTAssertNotEqual(registerValue(state.registerC) & 0xFFFF_FFFF, 0)
        XCTAssertEqual(state.carry, 1)
    }

    func testBUSCCFormatReportsNoCard() {
        configureQSystemRAM()

        let state = execute([8, 0, 0xB, 6, 6])

        XCTAssertEqual(
            registerValue(state.registerC) & 0xFFFF_FFFF,
            UInt64(UInt32(bitPattern: -200))
        )
        XCTAssertEqual(state.carry, 1)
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
