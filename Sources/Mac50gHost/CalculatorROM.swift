import Emu48LegacyCore
import Foundation

/// 在修改当前会话或应用 KML 补丁前，按镜像内容选择可运行的机型。
package enum CalculatorROM {
    package enum DetectionError: Error, Equatable {
        case unrecognized
        case ambiguous
        case modelMismatch
    }

    package static func detectModel(
        at url: URL,
        declaredModel: HPEmu48LegacyModel? = nil
    ) throws -> HPEmu48LegacyModel {
        try detectModel(in: read(at: url), declaredModel: declaredModel)
    }

    package static func read(at url: URL) throws -> Data {
        guard url.isFileURL else { throw DetectionError.unrecognized }
        let file = url.resolvingSymlinksInPath()
        let attributes = try file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard attributes.isRegularFile == true, let size = attributes.fileSize,
              layout(for: size) != nil else { throw DetectionError.unrecognized }
        return try Data(contentsOf: file)
    }

    /// declaredModel 来自已校验 Model/Class 的 KML，不能用应用的默认机型代替。
    package static func detectModel(
        in data: Data,
        declaredModel: HPEmu48LegacyModel? = nil
    ) throws -> HPEmu48LegacyModel {
        guard let (model, unpacked) = layout(for: data.count) else {
            throw DetectionError.unrecognized
        }
        if unpacked && !data.withUnsafeBytes({ $0.allSatisfy { $0 <= 0x0F } }) {
            throw DetectionError.unrecognized
        }

        // Plus SP67 FILES.C::MapRom 按低、高半字节顺序展开。地址均用物理
        // nibble 表示，包含从高半字节开始的字段。检查时无需复制整份 ROM。
        func nibble(_ address: Int) -> UInt8 {
            if unpacked { return data[data.startIndex + address] }
            let byte = data[data.startIndex + address / 2]
            return address.isMultiple(of: 2) ? byte & 0x0F : byte >> 4
        }
        func matches(_ bytes: [UInt8], at address: Int) -> Bool {
            for (index, byte) in bytes.enumerated() {
                let offset = address + 2 * index
                if nibble(offset) != byte & 0x0F || nibble(offset + 1) != byte >> 4 { return false }
            }
            return true
        }

        if model == HPEmu48LegacyModel48GX {
            // GX R 的启动序列和版本对象。展开的 SX 恰好与 packed GX 等大。
            guard matches([0x32, 0x96, 0x1B, 0x80], at: 0),
                  matches(Array("Version HP48-".utf8), at: 0x7FFAF) else {
                throw DetectionError.unrecognized
            }
        } else {
            // 2.09、2.10 和 2.15 共用 HP49 系列标识和首条指令后的字段。不要限制
            // 版本号、用户 Flash 或完整摘要。只凭文件名或含有 HP50 字样无法区分。
            guard matches([0x80, 0x10, 0x08, 0x03, 0x01, 0x00], at: 4),
                  matches(Array("HP49-".utf8), at: 0x740D2),
                  matches(Array("Revision #".utf8), at: 0x740EE) else {
                throw DetectionError.unrecognized
            }
            // 50g 模拟器版的复位入口 GOTO 0001F、GOSUBL 0014F，见
            // docs/emulator/HP50G_ROM_REVERSE_ENGINEERING.md §4。经典引导镜像也可被
            // Q/50 皮肤使用（如 Calypso 的 2.10），此时需要 KML 明确指定。
            if declaredModel == nil &&
                !(matches([0xE6, 0x01], at: 0) && matches([0xE8, 0x2A, 0x01], at: 0x1F)) {
                throw DetectionError.ambiguous
            }
        }
        if let declaredModel, declaredModel != model { throw DetectionError.modelMismatch }
        return model
    }

    private static func layout(for size: Int) -> (model: HPEmu48LegacyModel, unpacked: Bool)? {
        for model in [HPEmu48LegacyModel48GX, HPEmu48LegacyModel50g] {
            guard let info = hpemu48_legacy_model_info(model)?.pointee, info.canLoad != 0 else { continue }
            if size == Int(info.packedROMBytes) { return (model, false) }
            if size == 2 * Int(info.packedROMBytes) { return (model, true) }
        }
        return nil
    }
}
