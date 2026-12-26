import CryptoKit
import Emu48LegacyCore
import Foundation

private struct Export: Encodable {
    let formatVersion = 2
    let source: Source
    let layout = Layout()
    let miniFontLayout = MiniFontLayout()
    let characters: [CharacterEntry]
    let fonts: [Font]
    let miniFont: Font
}

private struct MiniFontLayout: Encodable {
    let glyphCount = 256
    let slotWidth = 4
    let visibleWidth = 4
    let rowCount = 6
    let glyphNibbleCount = 6
    let rplProlog = "0x026FE"
    let rplObjectLengthNibbles = "0x00607"
    let glyphIndex = "character code 0...255"
    let glyphEncoding = "12 hex digits: six row bytes, top to bottom"
    let bitOrder = "row-byte bit 0 is the leftmost pixel; high nibble is zero"
}

private struct Source: Encodable {
    let fileName: String
    let packedByteCount: Int
    let sha256: String
}

private struct Layout: Encodable {
    let glyphCount = 256
    let slotWidth = 8
    let visibleWidth = 6
    let rowCount = 8
    let glyphNibbleCount = 16
    let rplProlog = "0x02BCC"
    let rplObjectLengthNibbles = "0x0101D"
    let glyphIndex = "character code 0...255"
    let glyphEncoding = "16 hex digits: eight row bytes, top to bottom"
    let bitOrder = "row-byte bit 0 is the leftmost pixel"
}

private struct CharacterEntry: Encodable {
    let code: Int
    let hex: String
    let symbol: String?
    let description: String
}

private struct Font: Encodable {
    let command: String
    let objectName: String
    let height: Int
    let bankSelectAddress: String
    let physicalBank: Int
    let objectSaturnAddress: String
    let objectExpandedNibbleOffset: String
    let objectPackedByteOffset: String
    let objectPackedNibble: String
    let glyphSaturnAddress: String
    let glyphExpandedNibbleOffset: String
    let glyphPackedByteOffset: String
    let glyphPackedNibble: String
    let glyphRowsHex: [String]
}

private enum ExtractorError: LocalizedError {
    case usage
    case emptyROM
    case coreStatus(String, HPEmu48LegacyStatus)

    var errorDescription: String? {
        switch self {
        case .usage:
            return "Usage: HP50gFontExtractor ROM [OUTPUT.json] [OUTPUT.swift]"
        case .emptyROM:
            return "The ROM file is empty."
        case .coreStatus(let operation, let status):
            return "\(operation) failed with C ABI status \(status.rawValue)."
        }
    }
}

private func swiftRows(from hex: String) -> String {
    stride(from: 0, to: hex.count, by: 2).map { offset in
        let start = hex.index(hex.startIndex, offsetBy: offset)
        let end = hex.index(start, offsetBy: 2)
        return "0x" + hex[start..<end]
    }.joined(separator: ",")
}

private func swiftStringLiteral(_ value: String) -> String {
    var result = "\""
    for scalar in value.unicodeScalars {
        switch scalar.value {
        case 0x22: result += "\\\""
        case 0x5C: result += "\\\\"
        case 0x0A: result += "\\n"
        case 0x0D: result += "\\r"
        case 0x09: result += "\\t"
        case 0x00...0x1F, 0x7F:
            result += String(format: "\\u{%02X}", scalar.value)
        default:
            result.unicodeScalars.append(scalar)
        }
    }
    result += "\""
    return result
}

private func swiftSource(for export: Export) -> Data {
    var lines = [
        "// Generated from assets/hp50g-system-fonts-2.15.json (HP 50g ROM 2.15).",
        "// Do not edit by hand. See docs/reference/HP50G_SYSTEM_FONT_EXTRACTION.md to regenerate.",
        "// SPDX-License-Identifier: GPL-2.0-or-later",
        "",
        "/// HP 50g SYSTEM FONT6/7/8, Type 27 MiniFont, and character code mapping.",
        "public enum HP50gSystemFontData {",
        "    /// SYSTEM fonts use 8 rows per character, with bit 0 at the left and 6 visible columns.",
        "    public static let glyphs: [Int: [[UInt8]]] = ["
    ]
    for font in export.fonts {
        lines.append("        \(font.height): [")
        for (code, hex) in font.glyphRowsHex.enumerated() {
            lines.append(String(
                format: "            [%@],  // 0x%02X",
                swiftRows(from: hex), code
            ))
        }
        lines.append("        ],")
    }
    lines += [
        "    ]",
        "",
        "    /// Type 27 MiniFont uses 6 rows per character, with bit 0 at the left and 4 visible columns.",
        "    public static let miniGlyphs: [[UInt8]] = ["
    ]
    for (code, hex) in export.miniFont.glyphRowsHex.enumerated() {
        lines.append(String(
            format: "        [%@],  // 0x%02X",
            swiftRows(from: hex), code
        ))
    }
    lines += [
        "    ]",
        "",
        "    /// Maps HP 50g character codes to Unicode display strings for the API. Control codes map to empty strings.",
        "    public static let symbols: [String] = ["
    ]
    for entry in export.characters {
        lines.append(String(
            format: "        %@,  // 0x%02X",
            swiftStringLiteral(entry.symbol ?? ""), entry.code
        ))
    }
    lines += ["    ]", "}", ""]
    return Data(lines.joined(separator: "\n").utf8)
}

private let controlDescriptions = [
    "null", "start of heading", "start of text", "end of text",
    "end of transmission", "enquiry", "acknowledge", "bell",
    "backspace", "tab", "linefeed", "vertical tab", "form feed",
    "carriage return", "shift out", "shift in", "device escape",
    "device control 1", "device control 2", "device control 3",
    "device control 4", "negative acknowledge", "synchronous idle",
    "end transmission block", "cancel", "end of medium", "substitute",
    "escape", "cursor (insert)", "cursor (overtype)",
    "ellipsis (left)", "ellipsis (right)"
]

private let calculatorSymbols: [(String, String)] = [
    ("∠", "angle"), ("x̅", "x bar"), ("∇", "gradient"),
    ("√", "square root"), ("∫", "integration"), ("Σ", "Sigma"),
    ("►", "store"), ("π", "pi"), ("∂", "derivation"),
    ("≤", "less than or equal"), ("≥", "greater than or equal"),
    ("≠", "not equal"), ("α", "alpha"), ("→", "right arrow"),
    ("←", "left arrow"), ("↓", "down arrow"), ("↑", "up arrow"),
    ("γ", "gamma"), ("δ", "delta"), ("ε", "epsilon"), ("η", "eta"),
    ("θ", "theta"), ("λ", "lambda"), ("ρ", "rho"), ("σ", "sigma"),
    ("τ", "tau"), ("ω", "omega"), ("Δ", "Delta"), ("Π", "Pi"),
    ("Ω", "Omega"), ("■", "box"), ("∞", "infinity"), ("€", "euro")
]

private func characterEntry(code: Int) -> CharacterEntry {
    let hex = String(format: "%02X", code)
    switch code {
    case 0...27:
        return CharacterEntry(
            code: code,
            hex: hex,
            symbol: nil,
            description: controlDescriptions[code]
        )
    case 28:
        return CharacterEntry(
            code: code, hex: hex, symbol: "◄", description: controlDescriptions[code]
        )
    case 29:
        return CharacterEntry(
            code: code, hex: hex, symbol: "█", description: controlDescriptions[code]
        )
    case 30, 31:
        return CharacterEntry(
            code: code, hex: hex, symbol: "…", description: controlDescriptions[code]
        )
    case 32...126:
        return CharacterEntry(
            code: code,
            hex: hex,
            symbol: String(UnicodeScalar(code)!),
            description: "ASCII"
        )
    case 127:
        return CharacterEntry(
            code: code, hex: hex, symbol: "▒", description: "shaded box"
        )
    case 128...160:
        let mapping = calculatorSymbols[code - 128]
        return CharacterEntry(
            code: code, hex: hex, symbol: mapping.0, description: mapping.1
        )
    case 173:
        return CharacterEntry(code: code, hex: hex, symbol: "−", description: "negative")
    case 181:
        return CharacterEntry(code: code, hex: hex, symbol: "μ", description: "mu")
    case 223:
        return CharacterEntry(code: code, hex: hex, symbol: "β", description: "beta")
    default:
        return CharacterEntry(
            code: code,
            hex: hex,
            symbol: String(UnicodeScalar(code)!),
            description: "ISO-8859-1"
        )
    }
}

private func hexAddress<T: FixedWidthInteger>(_ value: T, width: Int) -> String {
    String(format: "0x%0*llX", width, UInt64(value))
}

private func extractFont(height: UInt8) throws -> Font {
    var rows = [UInt8](repeating: 0, count: Int(HPEmu48LegacySystemFontByteCount))
    var info = HPEmu48LegacySystemFontInfo()
    let status = rows.withUnsafeMutableBufferPointer {
        hpemu48_legacy_extract_hp50g_system_font(
            height,
            $0.baseAddress,
            $0.count,
            &info
        )
    }
    guard status == HPEmu48LegacyStatusOK else {
        throw ExtractorError.coreStatus("FONT\(height) extraction", status)
    }
    let glyphRowsHex = stride(from: 0, to: rows.count, by: 8).map { offset in
        rows[offset..<(offset + 8)].map { String(format: "%02X", $0) }.joined()
    }
    return Font(
        command: "FONT\(height)",
        objectName: "SYSTEM \(height)",
        height: Int(height),
        bankSelectAddress: hexAddress(info.bankSelectAddress, width: 5),
        physicalBank: Int(info.physicalBank),
        objectSaturnAddress: hexAddress(info.objectSaturnAddress, width: 5),
        objectExpandedNibbleOffset: hexAddress(info.objectExpandedNibbleOffset, width: 6),
        objectPackedByteOffset: hexAddress(info.objectPackedByteOffset, width: 6),
        objectPackedNibble: info.objectPackedHighNibble == 0 ? "low" : "high",
        glyphSaturnAddress: hexAddress(info.glyphSaturnAddress, width: 5),
        glyphExpandedNibbleOffset: hexAddress(info.glyphExpandedNibbleOffset, width: 6),
        glyphPackedByteOffset: hexAddress(info.glyphPackedByteOffset, width: 6),
        glyphPackedNibble: info.glyphPackedHighNibble == 0 ? "low" : "high",
        glyphRowsHex: glyphRowsHex
    )
}

private func extractMiniFont() throws -> Font {
    var rows = [UInt8](repeating: 0, count: Int(HPEmu48LegacyMiniFontByteCount))
    var info = HPEmu48LegacySystemFontInfo()
    let status = rows.withUnsafeMutableBufferPointer {
        hpemu48_legacy_extract_hp50g_minifont(
            $0.baseAddress,
            $0.count,
            &info
        )
    }
    guard status == HPEmu48LegacyStatusOK else {
        throw ExtractorError.coreStatus("Type 27 MiniFont extraction", status)
    }
    let glyphRowsHex = stride(from: 0, to: rows.count, by: 6).map { offset in
        rows[offset..<(offset + 6)].map { String(format: "%02X", $0) }.joined()
    }
    return Font(
        command: "MINIFONT",
        objectName: "Type 27 MiniFont",
        height: Int(info.height),
        bankSelectAddress: hexAddress(info.bankSelectAddress, width: 5),
        physicalBank: Int(info.physicalBank),
        objectSaturnAddress: hexAddress(info.objectSaturnAddress, width: 5),
        objectExpandedNibbleOffset: hexAddress(info.objectExpandedNibbleOffset, width: 6),
        objectPackedByteOffset: hexAddress(info.objectPackedByteOffset, width: 6),
        objectPackedNibble: info.objectPackedHighNibble == 0 ? "low" : "high",
        glyphSaturnAddress: hexAddress(info.glyphSaturnAddress, width: 5),
        glyphExpandedNibbleOffset: hexAddress(info.glyphExpandedNibbleOffset, width: 6),
        glyphPackedByteOffset: hexAddress(info.glyphPackedByteOffset, width: 6),
        glyphPackedNibble: info.glyphPackedHighNibble == 0 ? "low" : "high",
        glyphRowsHex: glyphRowsHex
    )
}

private func run() throws {
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard (1...3).contains(arguments.count) else {
        throw ExtractorError.usage
    }
    let romURL = URL(fileURLWithPath: arguments[0])
    let rom = try Data(contentsOf: romURL)
    guard !rom.isEmpty else { throw ExtractorError.emptyROM }
    let loadStatus = rom.withUnsafeBytes {
        hpemu48_legacy_load_packed_rom($0.bindMemory(to: UInt8.self).baseAddress, $0.count)
    }
    guard loadStatus == HPEmu48LegacyStatusOK else {
        throw ExtractorError.coreStatus("ROM loading", loadStatus)
    }
    defer { hpemu48_legacy_unload_rom() }

    let sha256 = SHA256.hash(data: rom).map { String(format: "%02x", $0) }.joined()

    let export = try Export(
        source: Source(
            fileName: romURL.lastPathComponent,
            packedByteCount: rom.count,
            sha256: sha256
        ),
        characters: (0..<256).map(characterEntry),
        fonts: [6, 7, 8].map { try extractFont(height: UInt8($0)) },
        miniFont: try extractMiniFont()
    )
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    var data = try encoder.encode(export)
    data.append(0x0A)
    if arguments.count == 2 {
        try data.write(to: URL(fileURLWithPath: arguments[1]), options: .atomic)
    } else if arguments.count == 3 {
        try data.write(to: URL(fileURLWithPath: arguments[1]), options: .atomic)
        try swiftSource(for: export).write(
            to: URL(fileURLWithPath: arguments[2]), options: .atomic)
    } else {
        FileHandle.standardOutput.write(data)
    }
}

do {
    try run()
} catch {
    FileHandle.standardError.write(Data("Error: \(error.localizedDescription)\n".utf8))
    exit(EXIT_FAILURE)
}
