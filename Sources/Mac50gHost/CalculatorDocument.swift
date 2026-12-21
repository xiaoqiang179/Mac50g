import CryptoKit
import Emu48LegacyCore
import Foundation

/// .mac50g v1，所有整数均为小端 UInt32。72 字节头依次为魔数、版本、头长、
/// Model、Class、UUID 和基础 ROM 的 SHA-256。随后每块有四字节标签及长度，
/// 最后 32 字节是头和全部块的 SHA-256。小写字母开头的扩展块允许跳过。
package struct CalculatorDocument: Sendable {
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
    // 50g 的最坏情况含 2 MiB 基础 ROM、全部 Flash 页、512 KiB RAM 及设备状态。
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
            // v3 的 STOR 按 Flash、P0、P1、P2 排列。保留原来的所有块头及长度，
            // 只省去 Flash。差量依页号升序排列，每项为页号加一整页 packed 数据。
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

    /// 对照 LegacyMemoryBus.c 的 v3 线格式定位 STOR。这里只检查文档与快照的
    /// 身份和布局，设备字段仍由 C 核心在恢复前检查，解析文档不操作活动机器。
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
        // hpemu48_hash_bytes 计算的是加载时的 packed ROM 身份，不随 Flash 编程改变。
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
