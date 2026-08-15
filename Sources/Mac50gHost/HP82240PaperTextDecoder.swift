import Foundation

// -----------------------------------------------------------------------------
// HP 82240B raw-stream → plain-text decoder.
//
// The Roman-8 / ECMA-94 Unicode tables and the decode state machine are
// mechanically adapted from HP82240B 1.18 (emu48/HP82240B/Source/Text.cpp and
// Data.cpp).
// Copyright (c) 2017 Christoph Giesselink
//
// This program is free software; you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation; either version 2 of the License, or
// (at your option) any later version.
// -----------------------------------------------------------------------------

/// Decodes the raw HP 82240B protocol byte stream into the plain-text lines the
/// printer would render, so the printer window can offer a "text mode" next to
/// the simulated thermal paper.
///
/// The decoder mirrors the reference `CData::Write82240` / `CText::WriteChar82240`
/// state machine: ESC sequences switch character set and consume graphic
/// columns, line feeds (0x04 / 0x0A) break lines, and printable bytes are mapped
/// through the Roman-8 or ECMA-94 table. It deliberately breaks lines only at
/// the printer's line feed so each text line matches one printed paper line
/// (the reference's 24-column text-window wrap is a display artifact that is not
/// reproduced here). The self-test command (ESC 254) is ignored in text mode
/// because the printer core synthesises its output as raster data only.
package enum HP82240PaperTextDecoder {
    private static let escape: UInt8 = 27

    /// Decodes `rawData` into one `String` per printed line.
    package static func decode(_ rawData: Data) -> [String] {
        var lines: [String] = []
        var current = ""
        var escapePending = false
        var ecma94 = false
        var graphicsRemaining = 0

        for byte in rawData {
            if byte == escape && !escapePending && graphicsRemaining == 0 {
                escapePending = true
                continue
            }

            if escapePending {
                escapePending = false
                switch byte {
                case 255: // reset printer modes
                    ecma94 = false
                case 254: // self test: raster-only in this core, ignored here
                    break
                case 253, 252: // expanded on / off: no effect on text
                    break
                case 251, 250: // underline on / off: no effect on text
                    break
                case 249: // ECMA 94 character set
                    ecma94 = true
                case 248: // Roman 8 character set
                    ecma94 = false
                default:
                    if byte >= 1 && byte <= 166 {
                        graphicsRemaining = Int(byte)
                    }
                }
                continue
            }

            if graphicsRemaining > 0 {
                graphicsRemaining -= 1
                continue
            }

            if byte == 0x04 || byte == 0x0A {
                lines.append(current)
                current = ""
                continue
            }
            if byte < 0x20 { // unprintable control code
                continue
            }

            if byte < 0x7F {
                current.append(Character(UnicodeScalar(byte)))
            } else {
                let index = Int(byte) - 0x7F
                if ecma94 && index == 2 { // x-bar (0x81)
                    current.append("x")
                    append(0x0304, to: &current)
                } else {
                    let codePoint = ecma94 ? ecma94Table[index] : roman8Table[index]
                    append(codePoint, to: &current)
                }
            }
        }

        if !current.isEmpty {
            lines.append(current)
        }
        return lines
    }

    private static func append(_ codePoint: UInt32, to line: inout String) {
        guard let scalar = UnicodeScalar(codePoint) else { return }
        line.unicodeScalars.append(scalar)
    }

    /// HP82240B Roman-8 table: index 0 maps byte 0x7F, index `n` maps byte
    /// `0x7F + n`.
    private static let roman8Table: [UInt32] = [
        0x2591,
        0x00A0, 0x00F7, 0x00D7, 0x221A, 0x222B, 0x03A3, 0x25B6, 0x03C0,
        0x2202, 0x2264, 0x2265, 0x2260, 0x03B1, 0x2192, 0x2190, 0x00B5,
        0x240A, 0x00B0, 0x00AB, 0x00BB, 0x0370, 0x2081, 0x2082, 0x00B2,
        0x00B3, 0x1D62, 0x2C7C, 0x2025, 0x2071, 0x02B2, 0x1D4F, 0x207F,
        0x2221, 0x00C0, 0x00C2, 0x00C8, 0x00CA, 0x00CB, 0x00CE, 0x00CF,
        0x00B4, 0x0060, 0x02C6, 0x00A8, 0x02DC, 0x00D9, 0x00DB, 0x20A4,
        0x00AF, 0x00DD, 0x00FD, 0x00B0, 0x00C7, 0x00E7, 0x00D1, 0x00F1,
        0x00A1, 0x00BF, 0x00A4, 0x00A3, 0x00A5, 0x00A7, 0x0192, 0x00A2,
        0x00E2, 0x00EA, 0x00F4, 0x00FB, 0x00E1, 0x00E9, 0x00F3, 0x00FA,
        0x00E0, 0x00E8, 0x00F2, 0x00F9, 0x00E4, 0x00EB, 0x00F6, 0x00FC,
        0x00C5, 0x00EE, 0x00D8, 0x00C6, 0x00E5, 0x00ED, 0x00F8, 0x00E6,
        0x00C4, 0x00EC, 0x00D6, 0x00DC, 0x00C9, 0x00EF, 0x00DF, 0x00D4,
        0x00C1, 0x00C3, 0x00E3, 0x00D0, 0x00F0, 0x00CD, 0x00CC, 0x00D3,
        0x00D2, 0x00D5, 0x00F5, 0x0160, 0x0161, 0x00DA, 0x0178, 0x00FF,
        0x00DE, 0x00FE, 0x00B7, 0x00B5, 0x00B6, 0x00BE, 0x00AD, 0x00BC,
        0x00BD, 0x00AA, 0x00BA, 0x00AB, 0x2587, 0x00BB, 0x00B1, 0x00A0,
    ]

    /// HP82240B ECMA-94 table: index 0 maps byte 0x7F, index `n` maps byte
    /// `0x7F + n`. Bytes 0xA0…0xFF are ISO 8859-1 (Latin-1) identity.
    private static let ecma94Table: [UInt32] = {
        var table: [UInt32] = [
            0x2591,
            0x2221, 0x0078, 0x2207, 0x221A, 0x222B, 0x03A3, 0x25B6, 0x03C0,
            0x2202, 0x2264, 0x2265, 0x2260, 0x03B1, 0x2192, 0x2190, 0x2193,
            0x2191, 0x03B3, 0x03B4, 0x03B5, 0x03B7, 0x03B8, 0x03BB, 0x03C1,
            0x03C3, 0x03C4, 0x03C9, 0x0394, 0x03A0, 0x03A9, 0x2587, 0x221E,
        ]
        table.append(contentsOf: (0xA0...0xFF).map(UInt32.init))
        return table
    }()
}
