import CryptoKit
import Foundation

public struct MachineStateStore {
    public enum StoreError: LocalizedError, Equatable {
        case malformedEnvelope
        case unsupportedVersion(UInt32)
        case romMismatch
        case payloadChecksumMismatch

        public var errorDescription: String? {
            switch self {
            case .malformedEnvelope:
                "The Mac50g state file is malformed."
            case .unsupportedVersion(let version):
                "The Mac50g state file version \(version) is unsupported."
            case .romMismatch:
                "The Mac50g state belongs to a different ROM."
            case .payloadChecksumMismatch:
                "The Mac50g state payload checksum is invalid."
            }
        }
    }

    private static let magic = Data("Mac50g01".utf8)
    private static let version: UInt32 = 1
    private static let headerSize: UInt32 = 96

    private let directoryURL: URL
    private let fileManager: FileManager

    public init(
        directoryURL: URL? = nil,
        fileManager: FileManager = .default
    ) throws {
        self.fileManager = fileManager
        if let directoryURL {
            self.directoryURL = directoryURL
        } else {
            guard let applicationSupport = fileManager.urls(
                for: .applicationSupportDirectory,
                in: .userDomainMask
            ).first else {
                throw CocoaError(.fileNoSuchFile)
            }
            self.directoryURL = applicationSupport
                .appendingPathComponent("Mac50g", isDirectory: true)
                .appendingPathComponent("States", isDirectory: true)
        }
    }

    public func loadPayload(forROM rom: Data) throws -> Data? {
        let url = stateURL(forROM: rom)
        guard fileManager.fileExists(atPath: url.path) else { return nil }
        return try Self.decodeEnvelope(
            Data(contentsOf: url, options: [.mappedIfSafe]),
            expectedROM: rom
        )
    }

    public func save(payload: Data, forROM rom: Data) throws {
        try fileManager.createDirectory(
            at: directoryURL,
            withIntermediateDirectories: true
        )
        try Self.encodeEnvelope(rom: rom, payload: payload)
            .write(to: stateURL(forROM: rom), options: .atomic)
    }

    public func removePayload(forROM rom: Data) throws {
        let url = stateURL(forROM: rom)
        guard fileManager.fileExists(atPath: url.path) else { return }
        try fileManager.removeItem(at: url)
    }

    public func stateURL(forROM rom: Data) -> URL {
        let filename = Self.hexDigest(of: rom) + ".mac50gstate"
        return directoryURL.appendingPathComponent(filename, isDirectory: false)
    }

    public static func encodeEnvelope(rom: Data, payload: Data) -> Data {
        var envelope = Data()
        envelope.reserveCapacity(Int(headerSize) + payload.count)
        envelope.append(magic)
        envelope.appendLittleEndian(version)
        envelope.appendLittleEndian(headerSize)
        envelope.appendLittleEndian(UInt64(rom.count))
        envelope.appendLittleEndian(UInt64(payload.count))
        envelope.append(contentsOf: SHA256.hash(data: rom))
        envelope.append(contentsOf: SHA256.hash(data: payload))
        envelope.append(payload)
        return envelope
    }

    public static func decodeEnvelope(
        _ envelope: Data,
        expectedROM rom: Data
    ) throws -> Data {
        guard envelope.count >= Int(headerSize),
              envelope.prefix(magic.count) == magic,
              envelope.readUInt32LittleEndian(at: 12) == headerSize,
              envelope.readUInt64LittleEndian(at: 16) == UInt64(rom.count),
              envelope.subdata(in: 32..<64) == Data(SHA256.hash(data: rom)) else {
            throw StoreError.romMismatch
        }

        let storedVersion = envelope.readUInt32LittleEndian(at: 8)
        guard storedVersion == version else {
            throw StoreError.unsupportedVersion(storedVersion)
        }
        let payloadLength = envelope.readUInt64LittleEndian(at: 24)
        guard payloadLength <= UInt64(Int.max),
              Int(headerSize) <= envelope.count,
              Int(payloadLength) == envelope.count - Int(headerSize) else {
            throw StoreError.malformedEnvelope
        }

        let payload = envelope.subdata(in: Int(headerSize)..<envelope.count)
        guard envelope.subdata(in: 64..<96) == Data(SHA256.hash(data: payload)) else {
            throw StoreError.payloadChecksumMismatch
        }
        return payload
    }

    package static func hexDigest(of data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

private extension Data {
    mutating func appendLittleEndian<T: FixedWidthInteger>(_ value: T) {
        var littleEndian = value.littleEndian
        Swift.withUnsafeBytes(of: &littleEndian) {
            append(contentsOf: $0)
        }
    }

    func readUInt32LittleEndian(at offset: Int) -> UInt32 {
        (0..<4).reduce(0) { value, index in
            value | (UInt32(self[offset + index]) << (index * 8))
        }
    }

    func readUInt64LittleEndian(at offset: Int) -> UInt64 {
        (0..<8).reduce(0) { value, index in
            value | (UInt64(self[offset + index]) << (index * 8))
        }
    }
}
