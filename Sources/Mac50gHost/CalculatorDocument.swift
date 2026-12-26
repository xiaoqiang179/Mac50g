import CryptoKit
import Darwin
import Emu48LegacyCore
import Foundation

/// All .mac50g v1 integers are little-endian UInt32s. The 72-byte header stores magic, version,
/// header length, Model, Class, UUID, and the base ROM SHA-256. Each chunk has a four-byte tag and a length.
/// The final 32 bytes hash the header and all chunks with SHA-256. Tags starting with a lowercase letter are skippable.
package struct CalculatorDocument: Sendable, Equatable {
    package enum DocumentError: Error, Equatable {
        case malformed
        case unsupportedVersion
        case checksumMismatch
        case incompatibleROM
        case incompatibleSnapshot
    }

    package static let magic = Data("Mac50gDC".utf8)
    private static let version = 1
    private static let headerSize = 72
    private static let pageSize = 4096
    // The largest 50g document includes a 2 MiB base ROM, all Flash pages, 512 KiB RAM, and device state.
    private static let maximumSize = 5 * 1024 * 1024

    package let id: UUID
    package let model: HPEmu48LegacyModel
    package let rom: Data
    package let snapshot: Data

    package init(id: UUID, model: HPEmu48LegacyModel, rom: Data, snapshot: Data) {
        self.id = id
        self.model = model
        self.rom = Data(rom)
        self.snapshot = Data(snapshot)
    }

    package static func read(from url: URL) throws -> Self {
        guard url.isFileURL else { throw DocumentError.malformed }
        let file = url.resolvingSymlinksInPath()
        let values = try file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true, let size = values.fileSize, size <= maximumSize else {
            throw DocumentError.malformed
        }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        guard let data = try handle.read(upToCount: maximumSize + 1), data.count == size else {
            throw DocumentError.malformed
        }
        return try decode(data)
    }

    package func write(to url: URL) throws {
        try encode().write(to: url, options: .atomic)
    }

    /// Publish a complete private document without replacing an existing name, even after a panel or task suspension.
    package func writeNew(to url: URL) throws {
        guard url.isFileURL, !url.hasDirectoryPath else { throw CocoaError(.fileWriteInvalidFileName) }
        let bytes = try encode()
        let directory = open(url.deletingLastPathComponent().path, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW)
        guard directory >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        defer { close(directory) }
        let name = ".mac50g-\(UUID().uuidString).tmp"
        let fd = openat(directory, name, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        var published = false
        defer { if !published { unlinkat(directory, name, 0) } }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        try file.write(contentsOf: bytes)
        try file.synchronize()
        try file.close()
        try Task.checkCancellation()

        // The directory descriptor fixes both names on one volume. RENAME_EXCL closes the race after destination checks.
        guard renameatx_np(directory, name, directory, url.lastPathComponent, UInt32(RENAME_EXCL)) == 0 else {
            if errno == EEXIST { throw CocoaError(.fileWriteFileExists) }
            throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
        }
        published = true
    }

    package func encode() throws -> Data {
        let info = try Self.profile(for: model, rom: rom)
        let storage = try Self.storageOffset(in: snapshot, info: info, rom: rom, compact: false)
        var result = Self.magic
        result.appendField(Self.version)
        result.appendField(Self.headerSize)
        result.appendField(Int(model.rawValue))
        result.appendField(Int(info.calculatorClass))
        withUnsafeBytes(of: id.uuid) { result.append(contentsOf: $0) }
        result.append(contentsOf: SHA256.hash(data: rom))
        result.appendChunk("ROM ", rom)

        var state = snapshot
        if info.hasFlash != 0 {
            // v3 STOR orders Flash before P0, P1, and P2. Omit only Flash, retaining all chunk headers and lengths.
            // Each delta stores the page number and a full packed page, in ascending page order.
            state.removeSubrange(storage..<(storage + rom.count))
        }
        result.appendChunk("SNAP", state)
        if info.hasFlash != 0 {
            var changes = Data()
            for start in stride(from: 0, to: rom.count, by: Self.pageSize) {
                let page = snapshot[(storage + start)..<(storage + start + Self.pageSize)]
                if page == rom[start..<(start + Self.pageSize)] { continue }
                changes.appendField(start / Self.pageSize)
                changes.append(page)
            }
            result.appendChunk("FLSH", changes)
        }
        result.append(contentsOf: SHA256.hash(data: result))
        return result
    }

    package static func decode(_ data: Data) throws -> Self {
        guard data.count >= headerSize + SHA256.byteCount, data.count <= maximumSize,
              data.starts(with: magic) else { throw DocumentError.malformed }
        let bytes = Data(data)
        guard bytes.field(8) == version else { throw DocumentError.unsupportedVersion }
        guard bytes.field(12) == headerSize else { throw DocumentError.malformed }
        let body = bytes.dropLast(SHA256.byteCount)
        guard bytes.suffix(SHA256.byteCount).elementsEqual(SHA256.hash(data: body)) else {
            throw DocumentError.checksumMismatch
        }
        let id = UUID(uuid: bytes.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: 24, as: uuid_t.self) })
        var chunks = [String: Data]()
        var cursor = headerSize
        while cursor < body.count {
            guard body.count - cursor >= 8 else { throw DocumentError.malformed }
            let tag = String(decoding: body[cursor..<(cursor + 4)], as: UTF8.self)
            let length = body.field(cursor + 4)
            cursor += 8
            guard length <= body.count - cursor else { throw DocumentError.malformed }
            switch tag {
            case "ROM ", "SNAP", "FLSH":
                guard chunks[tag] == nil else { throw DocumentError.malformed }
                chunks[tag] = body.subdata(in: cursor..<(cursor + length))
            default:
                guard (0x61...0x7A).contains(body[cursor - 8]) else { throw DocumentError.malformed }
            }
            cursor += length
        }
        guard let rom = chunks["ROM "], var state = chunks["SNAP"] else { throw DocumentError.malformed }
        guard let code = HPEmu48LegacyModel.RawValue(exactly: body.field(16)) else {
            throw DocumentError.incompatibleROM
        }
        let model = HPEmu48LegacyModel(rawValue: code)
        let info = try profile(for: model, rom: rom)
        guard body.field(20) == Int(info.calculatorClass),
              body[40..<72].elementsEqual(SHA256.hash(data: rom)) else { throw DocumentError.incompatibleROM }
        let storage = try storageOffset(in: state, info: info, rom: rom, compact: true)
        if info.hasFlash != 0 {
            guard let changes = chunks["FLSH"], changes.count.isMultiple(of: pageSize + 4) else {
                throw DocumentError.malformed
            }
            state.insert(contentsOf: rom, at: storage)
            var previous = -1
            for offset in stride(from: 0, to: changes.count, by: pageSize + 4) {
                let page = changes.field(offset)
                guard page > previous, page < rom.count / pageSize else { throw DocumentError.malformed }
                let start = storage + page * pageSize
                let data = changes[(offset + 4)..<(offset + 4 + pageSize)]
                state.replaceSubrange(start..<(start + pageSize), with: data)
                previous = page
            }
        } else if chunks["FLSH"] != nil {
            throw DocumentError.malformed
        }
        return Self(id: id, model: model, rom: rom, snapshot: state)
    }

    private static func profile(for model: HPEmu48LegacyModel, rom: Data) throws -> HPEmu48LegacyModelInfo {
        guard let info = hpemu48_legacy_model_info(model)?.pointee, info.canLoad != 0,
              rom.count == Int(info.packedROMBytes), info.hasFlash == 0 || rom.count.isMultiple(of: pageSize),
              (try? CalculatorROM.detectModel(in: rom, declaredModel: model)) == model else {
            throw DocumentError.incompatibleROM
        }
        return info
    }

    /// Locate STOR using the v3 wire format in LegacyMemoryBus.c. Check identity and layout here.
    /// The C core validates device fields before restore, keeping document parsing independent of the live machine.
    private static func storageOffset(
        in state: Data, info: HPEmu48LegacyModelInfo, rom: Data, compact: Bool
    ) throws -> Int {
        let flash = info.hasFlash != 0 ? rom.count : 0
        let omitted = compact ? flash : 0
        let ports = [info.port0KiB, info.port1KiB, info.port2KiB].map { Int($0) }
        guard state.count >= 48, state.count <= maximumSize,
              state.starts(with: "HP48STG1".utf8), state.field(8) == 3,
              state.field(12) == Int(info.model.rawValue),
              state.field(24) == flash, state.field(40) == state.count - 48 + omitted,
              state.field(44) == 48,
              ports.indices.allSatisfy({ state.field(28 + 4 * $0) == ports[$0] * 1024 }) else {
            throw DocumentError.incompatibleSnapshot
        }
        // hpemu48_hash_bytes identifies the packed ROM at load time. Programming Flash must preserve this identity.
        let identity = rom.withUnsafeBytes { bytes -> UInt64 in
            var hash: UInt64 = 14_695_981_039_346_656_037
            for byte in bytes { hash = (hash ^ UInt64(byte)) &* 1_099_511_628_211 }
            return hash
        }
        let storedIdentity = state.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: 16, as: UInt64.self) }
        guard storedIdentity == identity.littleEndian else { throw DocumentError.incompatibleSnapshot }
        var sizes = ["CORE": 239, "MMU ": 43, "IORE": 64, "TIMR": 18, "DISP": 8239,
                     "STOR": flash + ports.reduce(0, +) * 1024]
        if flash > 0 { sizes["FSTA"] = 53 }
        var storage: Int?
        var cursor = 48
        while cursor < state.count {
            guard state.count - cursor >= 12 else { throw DocumentError.incompatibleSnapshot }
            let tag = String(decoding: state[cursor..<(cursor + 4)], as: UTF8.self)
            guard let size = sizes.removeValue(forKey: tag),
                  state.field(cursor + 4) == 1, state.field(cursor + 8) == size else {
                throw DocumentError.incompatibleSnapshot
            }
            cursor += 12
            let length = tag == "STOR" ? size - omitted : size
            guard length <= state.count - cursor else { throw DocumentError.incompatibleSnapshot }
            if tag == "STOR" { storage = cursor }
            if tag == "MMU " {
                guard Int(state[cursor]) == Int(info.model.rawValue),
                      ports.indices.allSatisfy({ state.field(cursor + 1 + 4 * $0) == ports[$0] }) else {
                    throw DocumentError.incompatibleSnapshot
                }
            }
            cursor += length
        }
        guard sizes.isEmpty, let storage else { throw DocumentError.incompatibleSnapshot }
        return storage
    }
}

private extension Data {
    mutating func appendField(_ value: Int) {
        Swift.withUnsafeBytes(of: UInt32(value).littleEndian) { append(contentsOf: $0) }
    }

    mutating func appendChunk(_ tag: String, _ payload: Data) {
        append(contentsOf: tag.utf8)
        appendField(payload.count)
        append(payload)
    }

    func field(_ offset: Int) -> Int {
        let value = withUnsafeBytes { $0.loadUnaligned(fromByteOffset: offset, as: UInt32.self) }
        return Int(UInt32(littleEndian: value))
    }
}
