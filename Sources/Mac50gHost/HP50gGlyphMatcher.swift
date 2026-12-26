import Foundation

/// Matched character code and symbol, with the glyph cell’s top-left origin and dimensions.
public struct HP50gGlyphMatch: Equatable, Sendable {
    public let code: Int
    public let symbol: String
    public let column: Int
    public let row: Int
    public let width: Int
    public let height: Int
    public let inverted: Bool

    public init(code: Int, symbol: String, column: Int, row: Int, width: Int, height: Int, inverted: Bool = false) {
        self.code = code
        self.symbol = symbol
        self.column = column
        self.row = row
        self.width = width
        self.height = height
        self.inverted = inverted
    }
}

/// Deterministic glyph matching on a 131×80 monochrome frame using the HP 50g small system fonts.
/// This pure matcher requires exact pixels and performs no scale-invariant or heuristic OCR.
public enum HP50gGlyphMatcher {
    public static let lcdWidth = 131
    public static let lcdHeight = 80

    /// The default header accommodates two six-row MiniFont lines and a separator.
    public static let defaultHeaderLines = 16

    static func valid(_ pixels: [UInt8], _ width: Int, _ height: Int) -> Bool {
        width > 0 && height > 0 && pixels.count / width == height && pixels.count % width == 0
    }

    private static func pack(rows: [UInt8], height: Int, glyphWidth: Int) -> UInt64 {
        var value: UInt64 = 0
        let mask = UInt8((1 << glyphWidth) - 1)
        for row in 0..<height {
            value |= UInt64(rows[row] & mask) << (row * 6)
        }
        return value
    }

    private static func table(
        glyphs: [[UInt8]],
        height: Int,
        glyphWidth: Int
    ) -> [UInt64: Int] {
        var codeByPattern: [UInt64: Int] = [:]
        codeByPattern.reserveCapacity(glyphs.count)
        for code in glyphs.indices {
            let pattern = pack(rows: glyphs[code], height: height, glyphWidth: glyphWidth)
            if pattern != 0 {
                codeByPattern[pattern] = code
            }
        }
        if glyphWidth == 4 {
            // ROM prompts use alternate bitmaps, so a character may have several exact templates.
            for (code, rows) in [(0x45, [7,1,7,1,7,0]), (0x4E, [9,11,15,13,9,0]),
                                 (0x4F, [7,5,5,5,7,0]), (0x43, [7,1,1,1,7,0])] {
                let pattern = pack(rows: rows.map(UInt8.init), height: height, glyphWidth: glyphWidth)
                if codeByPattern[pattern] == nil { codeByPattern[pattern] = code }
            }
        }
        return codeByPattern
    }

    // Title hatching and full-width separators can resemble punctuation at line ends.
    // Remove decorations only when adjacent rows confirm them. Preserve ordinary inverse bars and local text.
    static func removingDecoration(_ pixels: [UInt8], width: Int, height: Int) -> [UInt8] {
        guard width >= 10, height >= 2 else { return pixels }
        var cleaned = pixels
        for y in 1..<height {
            let base = y * width
            var start = 0
            for x in 0...width {
                if x == width || pixels[base + x] == pixels[base + x - width] ||
                    (x > start && pixels[base + x] == pixels[base + x - 1]) {
                    if x - start >= 10 {
                        for i in (base + start)..<(base + x) {
                            cleaned[i] = 0
                            cleaned[i - width] = 0
                        }
                    }
                    if x < width { start = x + (pixels[base + x] == pixels[base + x - width] ? 1 : 0) }
                }
            }
            if y + 1 < height, pixels[base..<(base + width)].allSatisfy({ $0 == 1 }),
               !pixels[(base - width)..<base].contains(1),
               !pixels[(base + width)..<(base + 2 * width)].contains(1) {
                for i in base..<(base + width) { cleaned[i] = 0 }
            }
        }
        return cleaned
    }

    private static let leftBrace = pack(rows: [4,2,2,1,2,2,4,0], height: 8, glyphWidth: 3)
    private static let rightBrace = pack(rows: [1,2,2,4,2,2,1,0], height: 8, glyphWidth: 3)
    private static let leftParen = pack(rows: [2,1,1,1,1,1,2,0], height: 8, glyphWidth: 3)
    private static let rightParen = pack(rows: [1,2,2,2,2,2,1,0], height: 8, glyphWidth: 3)
    private static let miniTable = table(glyphs: HP50gSystemFontData.miniGlyphs, height: 6, glyphWidth: 4)
    private static let systemTables = Dictionary(uniqueKeysWithValues:
        HP50gSystemFontData.glyphs.map { ($0.key, table(glyphs: $0.value, height: $0.key, glyphWidth: 6)) })

    private struct Candidate {
        let match: HP50gGlyphMatch
        let ink: Range<Int>
        let count: Int
    }

    // Scan down each column and test both polarities on one sample. The rightmost cell may lack its spacer.
    // Invert only on-screen bits to avoid inventing strokes beyond the display edge.
    private static func candidates(
        _ pixels: [UInt8], width: Int, rows: Range<Int>, size: Int, mini: Bool,
        inverted: Bool? = nil
    ) -> [Candidate] {
        let advance = mini ? 4 : 6
        guard width >= advance - 1, rows.count >= size,
              let patterns = mini ? miniTable : systemTables[size] else { return [] }
        // Each row occupies six bits, with start positions 0, 6, 12, and so on.
        let rowMask = (0..<size).reduce(UInt64(0)) { $0 | (1 << (6 * $1)) }
        let compactMask = rowMask * 7
        let polarities = inverted.map { [$0] } ?? [false, true]
        var result: [Candidate] = []
        let minimum = mini ? 3 : 2
        for x in 0...(width - minimum) {
            let visible = min(advance, width - x)
            let mask = rowMask * ((1 << visible) - 1)
            var bits: UInt64 = 0
            for y in rows {
                var line: UInt64 = 0
                let offset = y * width + x
                for dx in 0..<visible { line |= UInt64(pixels[offset + dx] & 1) << dx }
                bits = (bits >> 6) | (line << (6 * (size - 1)))
                guard y >= rows.lowerBound + size - 1, bits != 0, bits != mask else { continue }
                for inverse in polarities {
                    var pattern = inverse ? bits ^ mask : bits
                    var cellWidth = visible
                    var code = visible >= advance - 1 ? patterns[pattern] : nil
                    // The ROM uses narrow stack parentheses. With two columns left, require a complete two-column glyph.
                    if !mini && size == 8 && code == nil {
                        let compact = pattern & compactMask
                        switch compact {
                        case leftBrace: code = 0x7B
                        case rightBrace: code = 0x7D
                        case leftParen: code = 0x28
                        case rightParen: code = 0x29
                        default: break
                        }
                        cellWidth = min(visible, 3)
                        pattern = compact
                    }
                    if mini && code == nil {
                        pattern &= compactMask
                        if let compact = patterns[pattern], [0x28, 0x29, 0x3A].contains(compact) {
                            code = compact
                            cellWidth = 3
                        }
                    }
                    // Solid blocks and checkerboards often mark cursors, borders, and titles. Exclude them from text.
                    guard let code, ![0x1D, 0x7F, 0xA8, 0xAF].contains(code) else { continue }
                    let top = y + 1 - size
                    if [0x2D, 0x5F, 0xAD].contains(code), x > 0 {
                        let stroke = top + pattern.trailingZeroBitCount / 6
                        if pixels[stroke * width + x - 1] == (inverse ? 0 : 1) { continue }
                    }
                    var columns = 0
                    for dy in 0..<size { columns |= Int((pattern >> (6 * dy)) & 63) }
                    let ink = (x + columns.trailingZeroBitCount)..<(x + Int.bitWidth - columns.leadingZeroBitCount)
                    // A wide MiniFont glyph fills all four columns and still needs a spacing column.
                    if mini && columns & 8 != 0 && x + 4 < width &&
                        (top...y).allSatisfy({ pixels[$0 * width + x + 4] == (inverse ? 1 : 0) }) {
                        cellWidth = 5
                    }
                    let match = HP50gGlyphMatch(
                        code: code, symbol: HP50gSystemFontData.symbols[code],
                        column: x, row: y + 1 - size, width: cellWidth, height: size, inverted: inverse)
                    result.append(Candidate(match: match, ink: ink, count: pattern.nonzeroBitCount))
                }
            }
        }
        return result
    }

    // Compare all sizes and polarities before deduplication so stray punctuation cannot displace digits or minus signs.
    private static func resolve(_ candidates: [Candidate]) -> [HP50gGlyphMatch] {
        let grouped = Dictionary(grouping: candidates, by: { $0.match.row })
        let scores = candidates.map { candidate in
            let m = candidate.match
            let step = m.height == 6 && m.width <= 5 ? 4 : 6
            // Two compact punctuation marks can form a single larger glyph such as lowercase o.
            var score = candidate.count + m.height + (m.height == 8 && candidate.count >= 8 ? 12 : 0)
            for other in grouped[m.row] ?? [] {
                let n = other.match
                guard m.height == n.height, m.inverted == n.inverted else { continue }
                let distance = abs(m.column - n.column)
                if distance == step || (step == 4 && distance == 5 && max(m.width, n.width) == 5) {
                    score += 16
                }
                if distance == step * 2 { score += 6 }
            }
            return score
        }
        let order = candidates.indices.sorted {
            scores[$0] == scores[$1] ? $0 < $1 : scores[$0] > scores[$1]
        }
        var kept: [Candidate] = []
        for index in order {
            let c = candidates[index]
            if !kept.contains(where: {
                c.ink.overlaps($0.ink) && c.match.row < $0.match.row + $0.match.height &&
                    $0.match.row < c.match.row + c.match.height
            }) { kept.append(c) }
        }
        return kept.map(\.match).sorted {
            $0.row == $1.row ? $0.column < $1.column : $0.row < $1.row
        }
    }

    /// Black-on-white SYSTEM FONT glyphs in the main area or edit line, 6 pixels wide.
    public static func matches(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight,
        fontHeights: [Int] = [8]
    ) -> [HP50gGlyphMatch] {
        guard width >= 5, valid(pixels, width, height) else {
            return []
        }
        return resolve(fontHeights.flatMap {
            candidates(pixels, width: width, rows: 0..<height, size: $0, mini: false, inverted: false)
        })
    }

    /// Black-on-white Type 27 MiniFont glyphs in the header or status rows, 4 pixels wide.
    public static func headerMatches(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight
    ) -> [HP50gGlyphMatch] {
        guard width >= 3, valid(pixels, width, height) else {
            return []
        }
        return resolve(candidates(pixels, width: width, rows: 0..<height, size: 6, mini: true, inverted: false))
    }

    /// Inverted white-on-black MiniFont glyphs in the bottom soft-key menu, 4 pixels wide.
    /// Require a border aligned with all six slots to avoid mistaking a local dark block for a menu.
    public static func menuMatches(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight
    ) -> [HP50gGlyphMatch] {
        guard width >= 3, valid(pixels, width, height) else {
            return []
        }
        let top = menuRegionTop(pixels: pixels, width: width, height: height)
        guard top < height else { return [] }
        return menuGlyphs(pixels, width: width, top: top, height: height)
    }

    private static func menuGlyphs(_ pixels: [UInt8], width: Int, top: Int, height: Int) -> [HP50gGlyphMatch] {
        let labels = candidates(pixels, width: width, rows: (top + 1)..<height,
                                size: 6, mini: true, inverted: true)
        return resolve(labels.filter {
            let x = $0.match.column
            return pixels[top * width + x] == 1 && x % 22 + $0.match.width <= 21
        })
    }

    // Six 21-pixel slots have one white column between them. ROM prompts may draw only some keys.
    static func menuRegionTop(pixels: [UInt8], width: Int, height: Int) -> Int {
        guard width == lcdWidth, height >= 7 else { return height }
        let top = height - 7
        var slots = 0
        var descenders: [Int] = []
        for slot in 0..<6 {
            let start = slot * 22
            let border = pixels[top * width + start]
            if border == 1 { slots += 1 }
            for y in top..<height {
                if slot > 0 && pixels[y * width + start - 1] != 0 { return height }
                if border == 0 || y == top {
                    for x in start..<(start + 21) where pixels[y * width + x] != border { return height }
                } else if y == height - 1 {
                    for x in start..<(start + 21) where pixels[y * width + x] == 0 { descenders.append(x) }
                }
            }
        }
        guard slots >= 2 else { return height }
        // The last row is part of MiniFont. Accept gaps only inside an exact inverted glyph cell.
        if !descenders.isEmpty {
            let glyphs = menuGlyphs(pixels, width: width, top: top, height: height)
            for x in descenders where !glyphs.contains(where: { $0.column <= x && x < $0.column + $0.width }) {
                return height
            }
        }
        return top
    }

    /// Rebuild lines in reading order and insert one space for a gap between columns.
    public static func renderText(
        from matches: [HP50gGlyphMatch],
        lineTolerance: Int = 3
    ) -> String {
        let sorted = matches.sorted {
            $0.row != $1.row ? $0.row < $1.row : $0.column < $1.column
        }
        var lines: [[HP50gGlyphMatch]] = []
        for match in sorted {
            if let lastLine = lines.last,
               let lastRow = lastLine.first?.row,
               abs(match.row - lastRow) <= lineTolerance {
                lines[lines.count - 1].append(match)
            } else {
                lines.append([match])
            }
        }

        var rendered: [String] = []
        rendered.reserveCapacity(lines.count)
        for line in lines {
            let ordered = line.sorted { $0.column < $1.column }
            var text = ""
            var previousEnd = -1
            for match in ordered {
                if previousEnd >= 0, match.column > previousEnd {
                    text += " "
                }
                text += match.symbol
                previousEnd = match.column + match.width + (match.code == 0x7B && match.width == 3 ? 1 : 0)
            }
            rendered.append(text)
        }
        return rendered.joined(separator: "\n")
    }

    /// Main area and edit line text from SYSTEM FONT matches across the full frame.
    public static func recognize(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight
    ) -> String {
        renderText(from: matches(pixels: pixels, width: width, height: height))
    }

    /// The first form line can also use large glyphs, so leave the title region unrestricted.
    public static func displayMatches(
        pixels: [UInt8], width: Int = lcdWidth, height: Int = lcdHeight
    ) -> [HP50gGlyphMatch] {
        guard valid(pixels, width, height) else { return [] }
        return scan(removingDecoration(pixels, width: width, height: height), width: width, height: height)
    }

    static func scan(_ pixels: [UInt8], width: Int, height: Int) -> [HP50gGlyphMatch] {
        let top = menuRegionTop(pixels: pixels, width: width, height: height)
        let small = candidates(pixels, width: width, rows: 0..<top, size: 6, mini: true)
        let large = candidates(pixels, width: width, rows: 0..<top, size: 8, mini: false)
        return resolve(small + large) + menuMatches(pixels: pixels, width: width, height: height)
    }

    /// Keep the old argument for compatibility. Matching across the full frame determines glyph size.
    public static func recognizeDisplay(
        pixels: [UInt8], width: Int = lcdWidth, height: Int = lcdHeight,
        headerLines _: Int = defaultHeaderLines
    ) -> String {
        guard valid(pixels, width, height) else { return "" }
        let matches = displayMatches(pixels: pixels, width: width, height: height)
        return renderDisplayText(from: matches, pixels: pixels, width: width, height: height)
    }

    static func renderDisplayText(
        from matches: [HP50gGlyphMatch], pixels: [UInt8], width: Int, height: Int
    ) -> String {
        let menuTop = menuRegionTop(pixels: pixels, width: width, height: height)
        let body = renderText(from: matches.filter { $0.row < menuTop })
        let labels = menuLabels(matches, pixels: pixels, width: width, top: menuTop, height: height)
            .enumerated().map { "F\($0.offset + 1): \($0.element)" }
        return [body, labels.joined(separator: " | ")].filter { !$0.isEmpty }.joined(separator: "\n")
    }

    static func menuLabels(
        _ matches: [HP50gGlyphMatch], pixels: [UInt8], width: Int, top: Int, height: Int
    ) -> [String] {
        guard top < height else { return [] }
        return (0..<6).map { slot in
            let start = slot * 22
            guard pixels[top * width + start] == 1 else { return "[空]" }
            let label = renderText(from: matches.filter {
                $0.row >= top && $0.column >= start && $0.column + $0.width <= start + 21
            })
            if !label.isEmpty { return label }
            let content = (top..<height).contains { row in
                (start..<(start + 21)).contains { pixels[row * width + $0] == 0 }
            }
            return content ? "[未识别]" : "[空]"
        }
    }

    public static func mainRegionUnrecognizedRatio(
        pixels: [UInt8], width: Int = lcdWidth, height: Int = lcdHeight,
        headerLines: Int = defaultHeaderLines
    ) -> Double {
        HP50gLCDRecognition.recognize(pixels: pixels, width: width, height: height,
                                      headerLines: headerLines).mainRegionUnrecognizedRatio
    }
}
