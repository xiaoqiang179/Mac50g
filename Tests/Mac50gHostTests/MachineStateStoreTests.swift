import Foundation
@testable import Mac50gHost
import XCTest

final class MachineStateStoreTests: XCTestCase {
    func testEnvelopeRoundTripAndROMIdentity() throws {
        let rom = Data([0x12, 0x34, 0x56])
        let payload = Data([0xAB, 0xCD, 0xEF])
        let envelope = MachineStateStore.encodeEnvelope(rom: rom, payload: payload)

        XCTAssertEqual(envelope.count, 96 + payload.count)
        XCTAssertEqual(
            try MachineStateStore.decodeEnvelope(envelope, expectedROM: rom),
            payload
        )
        XCTAssertThrowsError(
            try MachineStateStore.decodeEnvelope(
                envelope,
                expectedROM: Data([0x12, 0x34, 0x57])
            )
        ) { error in
            XCTAssertEqual(error as? MachineStateStore.StoreError, .romMismatch)
        }
    }

    func testEnvelopeRejectsTruncationAndPayloadTampering() throws {
        let rom = Data([0x12, 0x34])
        let payload = Data([0xAB, 0xCD])
        let envelope = MachineStateStore.encodeEnvelope(rom: rom, payload: payload)

        XCTAssertThrowsError(
            try MachineStateStore.decodeEnvelope(
                Data(envelope.dropLast()),
                expectedROM: rom
            )
        ) { error in
            XCTAssertEqual(error as? MachineStateStore.StoreError, .malformedEnvelope)
        }

        var tampered = envelope
        tampered[tampered.count - 1] ^= 0xFF
        XCTAssertThrowsError(
            try MachineStateStore.decodeEnvelope(tampered, expectedROM: rom)
        ) { error in
            XCTAssertEqual(
                error as? MachineStateStore.StoreError,
                .payloadChecksumMismatch
            )
        }
    }

    func testStoreWritesAtomicallyAndUsesPerROMPaths() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = try MachineStateStore(directoryURL: directory)
        let romA = Data([0x12, 0x34])
        let romB = Data([0x12, 0x35])
        let payload = Data([0xAB, 0xCD])

        XCTAssertNil(try store.loadPayload(forROM: romA))
        try store.save(payload: payload, forROM: romA)
        XCTAssertEqual(try store.loadPayload(forROM: romA), payload)
        XCTAssertNil(try store.loadPayload(forROM: romB))
        XCTAssertNotEqual(store.stateURL(forROM: romA), store.stateURL(forROM: romB))
    }

    func testRemovePayloadIsScopedAndIdempotent() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = try MachineStateStore(directoryURL: directory)
        let romA = Data([0x12, 0x34])
        let romB = Data([0x12, 0x35])
        let payload = Data([0xAB, 0xCD])

        try store.save(payload: payload, forROM: romA)
        try store.save(payload: payload, forROM: romB)
        try store.removePayload(forROM: romA)

        XCTAssertNil(try store.loadPayload(forROM: romA))
        XCTAssertEqual(try store.loadPayload(forROM: romB), payload)
        XCTAssertNoThrow(try store.removePayload(forROM: romA))
    }
}
