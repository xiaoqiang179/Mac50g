import Emu48LegacyCore
import Foundation

/// Identify a runnable model from the image before changing the session or applying KML patches.
package enum CalculatorROM {
    package enum DetectionError: Error, Equatable {
        case unrecognized
        case ambiguous
        case modelMismatch
    }

    // Only the unmodified packed Q image qualifies for the isolated 2.15 paths.
    package static func isHP50g215(_ data: Data) -> Bool {
        data.count == 2 << 20 && MachineStateStore.hexDigest(of: data) ==
            "b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca"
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

    /// declaredModel comes from a KML with validated Model/Class. Never substitute the app default.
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

        // Plus SP67 FILES.C::MapRom unpacks the low nibble first. Physical nibble offsets let us check
        // fields that start on a high nibble without copying the full ROM.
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
            // Check the GX R boot sequence and version object because an unpacked SX has the same size as a packed GX.
            guard matches([0x32, 0x96, 0x1B, 0x80], at: 0),
                  matches(Array("Version HP48-".utf8), at: 0x7FFAF) else {
                throw DetectionError.unrecognized
            }
        } else {
            // Versions 2.09, 2.10, and 2.15 share the HP49 ID and fields after the first instruction. Allow version,
            // user Flash, and digest variations. Neither filenames nor HP50 text alone distinguish these images.
            guard matches([0x80, 0x10, 0x08, 0x03, 0x01, 0x00], at: 4),
                  matches(Array("HP49-".utf8), at: 0x740D2),
                  matches(Array("Revision #".utf8), at: 0x740EE) else {
                throw DetectionError.unrecognized
            }
            // The 50g emulator reset path starts with GOTO 0001F and GOSUBL 0014F. See
            // docs/emulator/HP50G_ROM_REVERSE_ENGINEERING.md section 4. Q/50 skins can also use classic
            // boot images such as Calypso 2.10, which require an explicit KML declaration.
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
