import AppKit
import Emu48LegacyCore
import Mac50gHost

/// Validate all resources before opening. Construction must leave the current calculator running and the core untouched.
@MainActor
struct CalculatorFile {
    let url: URL
    let model: HPEmu48LegacyModel
    let packedROM: Data
    let skinView: Emu48KMLSkinView?

    enum FileError: Error {
        case unsupportedKML(Character?, Int?)
        case invalidPlatform(String)
        case invalidBackground
        case missingROM
    }

    init(at url: URL, asKML: Bool = false, romOverride: URL? = nil,
         expectedModel: HPEmu48LegacyModel? = nil, existing50gStates: MachineStateStore? = nil) throws {
        self.url = url
        let skin: Emu48KMLSkin?
        let rom: URL
        if asKML {
            let parsed = try Emu48KMLParser().parse(url: url)
            if let hardware = parsed.hardware, hardware.caseInsensitiveCompare("Yorke") != .orderedSame {
                throw FileError.invalidPlatform(hardware)
            }
            guard parsed.calculatorModel != nil else {
                throw FileError.unsupportedKML(parsed.model, parsed.calculatorClass)
            }
            guard parsed.background.size.width > 0, parsed.background.size.height > 0 else {
                throw FileError.invalidBackground
            }
            guard let source = romOverride ?? parsed.romURL else { throw FileError.missingROM }
            skin = parsed
            rom = source
        } else {
            skin = nil
            rom = url
        }

        let data = try CalculatorROM.read(at: rom)
        do {
            let detected = try CalculatorROM.detectModel(in: data, declaredModel: skin?.calculatorModel)
            packedROM = try EmulatorSession.prepareROM(data, patches: skin?.patchURLs ?? [], model: detected)
            model = detected
        } catch CalculatorROM.DetectionError.ambiguous {
            // Match legacy directories by full image digest first. The session still validates all saved content later.
            let packed = try EmulatorSession.prepareROM(data, model: HPEmu48LegacyModel50g)
            guard skin == nil, let existing50gStates,
                  FileManager.default.fileExists(atPath: existing50gStates.stateURL(forROM: packed).path)
            else { throw CalculatorROM.DetectionError.ambiguous }
            model = HPEmu48LegacyModel50g
            packedROM = packed
        }
        if let expectedModel, model != expectedModel { throw CalculatorROM.DetectionError.modelMismatch }
        if let skin {
            skinView = try Emu48KMLSkinView(skin: skin, lcdGeometry: LCDView.geometry(for: model))
        } else {
            skinView = nil
        }
    }
}
