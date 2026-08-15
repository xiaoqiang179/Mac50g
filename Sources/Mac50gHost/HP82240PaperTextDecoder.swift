import Foundation

// -----------------------------------------------------------------------------
// HP 82240B raw-stream → per-line text / graphics decoder.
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

/// One printed paper line, classified for the hybrid printer view.
package struct HP82240PaperLine: Sendable, Equatable {
    /// Text characters written to this line (empty for a graphics-only line).
    package let text: String
    /// Whether any graphic column (an `ESC n` bitmap run) landed on this line.
    package let containsGraphics: Bool
}

/// Decodes the raw HP 82240B protocol byte stream into one line per printed
/// paper line, tagging each line with whether it carries graphic columns.
///
/// The decoder mirrors the reference `CData::Write82240` / `CText::WriteChar82240`
/// state machine — ESC sequences switch character set and start graphic runs,
/// line feeds (0x04 / 0x0A) break lines, and printable bytes are mapped through
/// the Roman-8 or ECMA-94 table — and additionally tracks the 166-column cursor
/// so automatic line wrap matches the raster core exactly. Graphic columns are
/// consumed (and mark the line as graphic) instead of being dropped, so the
/// caller can render text lines as text and graphic lines as paper tape. The
/// self-test command (ESC 254) is ignored because the printer core synthesises
/// its output as raster data only.
package enum HP82240PaperTextDecoder {
    private static let escape: UInt8 = 27
    private static let paperWidth = 166
    private static let glyphColumnCount = 5

    /// Mutable accumulator line, converted to the immutable public line type
    /// only after decoding finishes.
    private struct MutableLine {
        var text = ""
        var containsGraphics = false
    }

    /// Decodes `rawData` into one line per printed paper line.
    package static func decode(_ rawData: Data) -> [HP82240PaperLine] {
        var lines: [MutableLine] = []
        var currentLine = 0
        var currentColumn = 0
        var escapePending = false
        var ecma94 = false
        var expanded = false
        var graphicsRemaining = 0

        func ensureLine(_ index: Int) {
            while lines.count <= index {
                lines.append(MutableLine())
            }
        }

        // Mirrors the core `nextLine`: materialise the current line, then move
        // to the next one (which is only materialised once a column is written).
        func advanceLine() {
            currentColumn = 0
            ensureLine(currentLine)
            currentLine += 1
        }

        // Mirrors the core `setColumn` (including its 166-column wrap).
        func putColumn(isGraphic: Bool) {
            if currentColumn >= paperWidth {
                advanceLine()
            }
            ensureLine(currentLine)
            if isGraphic {
                lines[currentLine].containsGraphics = true
            }
            currentColumn += 1
        }

        // Mirrors the core `setSeparatorColumns`.
        func putSeparatorColumns() {
            guard currentColumn != 0 else { return }
            var count = expanded ? 2 : 1
            while count > 0 && currentColumn < paperWidth {
                putColumn(isGraphic: false)
                count -= 1
            }
        }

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
                    expanded = false
                case 254: // self test: raster-only in this core, ignored here
                    break
                case 253: // start expanded characters
                    expanded = true
                case 252: // return to normal-width characters
                    expanded = false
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
                putColumn(isGraphic: true)
                continue
            }

            if byte == 0x04 || byte == 0x0A {
                advanceLine()
                continue
            }
            if byte < 0x20 { // unprintable control code
                continue
            }

            ensureLine(currentLine)
            if byte < 0x7F {
                lines[currentLine].text.append(
                    Character(UnicodeScalar(byte))
                )
            } else {
                let index = Int(byte) - 0x7F
                if ecma94 && index == 2 { // x-bar (0x81)
                    lines[currentLine].text.append("x")
                    append(0x0304, to: &lines[currentLine].text)
                } else {
                    let codePoint = ecma94
                        ? ecma94Table[index]
                        : roman8Table[index]
                    append(codePoint, to: &lines[currentLine].text)
                }
            }

            putSeparatorColumns()
            let glyphColumns = expanded
                ? glyphColumnCount * 2
                : glyphColumnCount
            for _ in 0..<glyphColumns {
                putColumn(isGraphic: false)
            }
            putSeparatorColumns()
        }

        return lines.map {
            HP82240PaperLine(
                text: $0.text,
                containsGraphics: $0.containsGraphics
            )
        }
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
