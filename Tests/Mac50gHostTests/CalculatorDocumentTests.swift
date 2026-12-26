import CryptoKit
import Emu48LegacyCore
import Foundation
import Mac50gHost
import XCTest

final class CalculatorDocumentTests: XCTestCase {
    private typealias Failure = CalculatorDocument.DocumentError
    private let q = HPEmu48LegacyModel50g
    private let gx = HPEmu48LegacyModel48GX

    override func tearDown() {
        hpemu48_legacy_unload_rom()
        super.tearDown()
    }

    func testBothModelsRoundTripWithoutAnExternalROMOrASecondBaseImage() throws {
        for model in [q, gx] {
            let original = document(model)
            hpemu48_legacy_unload_rom()
            let bytes = try original.encode()
            XCTAssertEqual(bytes, try original.encode())
            // Fixed header, checksum, and two or three chunk headers. Unmodified Flash contributes no delta records.
            let expected = original.snapshot.count + (model == q ? 128 : 120 + original.rom.count)
            XCTAssertEqual(bytes.count, expected)
            var sliced = Data([0xAA])
            sliced.append(bytes)
            let result = try CalculatorDocument.decode(sliced.dropFirst())
            XCTAssertEqual(hpemu48_legacy_is_rom_loaded(), 0)
            assertRestores(result, original)
        }
    }

    func testFlashStoresOnlyChangedPagesAndPreservesRAMAndBaseIdentity() throws {
        let original = document(q)
        let flash = original.snapshot.count - 512 * 1024 - original.rom.count
        var state = original.snapshot
        for offset in [0, 4095, 4096, original.rom.count - 1] { state[flash + offset] ^= 0xFF }
        state[flash + original.rom.count] ^= 0x9C
        state[state.count - 1] = 0x7A
        let changed = CalculatorDocument(id: original.id, model: q, rom: original.rom, snapshot: state)
        let bytes = try changed.encode()
        XCTAssertEqual(bytes.count, try original.encode().count + 3 * (4 + 4096))
        assertRestores(try CalculatorDocument.decode(bytes), changed)

        let first = bytes.count - 32 - 3 * (4 + 4096)
        let badIndex = resealed(bytes) { $0[first + 3] = 0xFF }
        let duplicate = resealed(bytes) { $0[first + 4100] = 0 }
        for invalid in [badIndex, duplicate] { assertRejected(invalid, .malformed) }
    }

    func testEveryFlashPageCanChange() throws {
        let original = document(q)
        let flash = original.snapshot.count - 512 * 1024 - original.rom.count
        var state = original.snapshot
        for offset in stride(from: 0, to: original.rom.count, by: 4096) { state[flash + offset] ^= 1 }
        let changed = CalculatorDocument(id: UUID(), model: q, rom: original.rom, snapshot: state)
        assertRestores(try CalculatorDocument.decode(changed.encode()), changed)
    }

    func testRejectsOtherModelsWrongROMAndIncompatibleSnapshotsBeforeWriting() throws {
        let original = document(gx)
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mac50g")
        defer { try? FileManager.default.removeItem(at: file) }
        try original.write(to: file)
        let before = try Data(contentsOf: file)
        for model in [q, HPEmu48LegacyModel48SX, HPEmu48LegacyModel49G, HPEmu48LegacyModel(rawValue: 0)] {
            let invalid = CalculatorDocument(id: UUID(), model: model, rom: original.rom,
                                             snapshot: original.snapshot)
            XCTAssertThrowsError(try invalid.write(to: file))
        }
        let unrecognized = document(gx, rom: Data(count: original.rom.count))
        XCTAssertThrowsError(try unrecognized.write(to: file)) { XCTAssertEqual($0 as? Failure, .incompatibleROM) }
        var otherROM = original.rom
        otherROM[otherROM.count - 1] ^= 1
        XCTAssertEqual(try CalculatorROM.detectModel(in: otherROM), gx)
        let mismatch = CalculatorDocument(id: UUID(), model: gx, rom: otherROM, snapshot: original.snapshot)
        XCTAssertThrowsError(try mismatch.write(to: file)) { XCTAssertEqual($0 as? Failure, .incompatibleSnapshot) }
        // v3 magic, version, model, ROM identity, ports, total length, chunk version, and MMU model.
        for offset in [0, 8, 12, 16, 24, 28, 40, 44, 52, 48 + 12 + 239 + 12] {
            var state = original.snapshot
            state[offset] ^= 1
            let invalid = CalculatorDocument(id: UUID(), model: gx, rom: original.rom, snapshot: state)
            XCTAssertThrowsError(try invalid.write(to: file)) {
                XCTAssertEqual($0 as? Failure, .incompatibleSnapshot)
            }
        }
        XCTAssertEqual(try Data(contentsOf: file), before)
        let replacement = document(q)
        try replacement.write(to: file)
        hpemu48_legacy_unload_rom()
        assertRestores(try CalculatorDocument.read(from: file), replacement)
    }

    func testChecksLengthsVersionsAndChecksumOfMetadataROMAndState() throws {
        let original = document(gx)
        let bytes = try original.encode()
        for count in [0, 7, 72, 104, bytes.count - 1] {
            XCTAssertThrowsError(try CalculatorDocument.decode(bytes.prefix(count)))
        }
        assertRejected(Data(count: 5 * 1024 * 1024 + 1), .malformed)
        assertRejected(MachineStateStore.encodeEnvelope(rom: original.rom, payload: original.snapshot), .malformed)
        for index in [24, 40, 80, bytes.count - 33, bytes.count - 1] {
            var tampered = bytes
            tampered[index] ^= 1
            assertRejected(tampered, .checksumMismatch)
        }
        assertRejected(resealed(bytes) { $0[8] = 2 }, .unsupportedVersion)
        assertRejected(resealed(bytes) { $0[16] = 0x51 }, .incompatibleROM)
        assertRejected(resealed(bytes) { $0[20] = 50 }, .incompatibleROM)
        assertRejected(resealed(bytes) { $0[40] ^= 1 }, .incompatibleROM)
        assertRejected(resealed(bytes) { $0[76..<80] = Data(repeating: 0xFF, count: 4) }, .malformed)
        let stateStart = 72 + 8 + original.rom.count + 8
        assertRejected(resealed(bytes) { $0[stateStart + 12] ^= 1 }, .incompatibleSnapshot)
        assertRejected(resealed(bytes) { $0[stateStart + 16] ^= 1 }, .incompatibleSnapshot)
        assertRejected(resealed(bytes) { $0[stateStart + 56] ^= 1 }, .incompatibleSnapshot)
    }

    func testOnlyOptionalUnknownChunksCanBeSkippedAndGXHasNoFlash() throws {
        let original = document(gx)
        let bytes = try original.encode()
        for tag in ["SNAP", "ROM ", "FLSH", "NEXT"] {
            let extra = resealed(bytes) { $0.append(Data(tag.utf8) + Data(count: 4)) }
            assertRejected(extra, .malformed)
        }
        let optional = resealed(bytes) { $0.append(Data("note".utf8) + Data([1, 0, 0, 0, 42])) }
        assertRestores(try CalculatorDocument.decode(optional), original)
    }

    func testLocalGX50gAndSharedClassicROMWithExplicitModel() throws {
        let base = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("emu48/roms")
        for (model, path) in [(gx, "HP48GX-R/gxrom-r"), (q, "HP48gII-49g+-50g-2.15/rom.49g"),
                              (q, "HP49G-2.10/rom.49g")] {
            let file = base.appendingPathComponent(path)
            guard FileManager.default.fileExists(atPath: file.path) else { throw XCTSkip("Missing local ROM at \(path).") }
            let original = document(model, rom: try Data(contentsOf: file))
            let bytes = try original.encode()
            hpemu48_legacy_unload_rom()
            assertRestores(try CalculatorDocument.decode(bytes), original)
        }
    }

    private func document(_ model: HPEmu48LegacyModel, rom: Data? = nil) -> CalculatorDocument {
        let image = rom ?? syntheticROM(model)
        XCTAssertEqual(hpemu48_legacy_load_packed_rom_for_model(model, Array(image), image.count),
                       HPEmu48LegacyStatusOK)
        hpemu48_legacy_probe_advance_cycles(12_345)
        return CalculatorDocument(id: UUID(), model: model, rom: image, snapshot: snapshot())
    }

    private func syntheticROM(_ model: HPEmu48LegacyModel) -> Data {
        if model == gx {
            var image = Data(count: 512 * 1024)
            image[0..<4] = Data([0x32, 0x96, 0x1B, 0x80])
            for (index, byte) in "Version HP48-R".utf8.enumerated() {
                let offset = 0x7FFAF / 2 + index
                image[offset] |= byte << 4
                image[offset + 1] |= byte >> 4
            }
            return image
        }
        var image = Data(count: 2 * 1024 * 1024)
        image[0..<8] = Data([0xE6, 0x01, 0x80, 0x10, 0x08, 0x03, 0x01, 0])
        image[15...18] = Data([0x80, 0xAE, 0x12, 0])
        image[0x3A069..<0x3A06F] = Data("HP49-C".utf8)
        image[0x3A077..<0x3A085] = Data("Revision #9.99".utf8)
        return image
    }

    private func snapshot() -> Data {
        var bytes = [UInt8](repeating: 0, count: hpemu48_legacy_storage_snapshot_size())
        var written = 0
        XCTAssertEqual(hpemu48_legacy_copy_storage_snapshot(&bytes, bytes.count, &written), HPEmu48LegacyStatusOK)
        XCTAssertEqual(written, bytes.count)
        return Data(bytes)
    }

    private func assertRestores(_ result: CalculatorDocument, _ original: CalculatorDocument) {
        XCTAssertEqual(result.id, original.id)
        XCTAssertEqual(result.model, original.model)
        XCTAssertEqual(result.rom, original.rom)
        XCTAssertEqual(result.snapshot, original.snapshot)
        XCTAssertEqual(hpemu48_legacy_load_packed_rom_for_model(result.model, Array(result.rom), result.rom.count),
                       HPEmu48LegacyStatusOK)
        XCTAssertEqual(hpemu48_legacy_restore_storage_snapshot(Array(result.snapshot), result.snapshot.count),
                       HPEmu48LegacyStatusOK)
        XCTAssertEqual(snapshot(), original.snapshot)
    }

    private func resealed(_ data: Data, _ edit: (inout Data) -> Void) -> Data {
        var body = Data(data.dropLast(32))
        edit(&body)
        body.append(contentsOf: SHA256.hash(data: body))
        return body
    }

    private func assertRejected(_ data: Data, _ failure: Failure, line: UInt = #line) {
        XCTAssertThrowsError(try CalculatorDocument.decode(data), line: line) {
            XCTAssertEqual($0 as? Failure, failure, line: line)
        }
    }
}
