import Foundation

/// 一次字形匹配结果：命中的字符码、显示符号、以及 6 像素宽字形格的左上角。
public struct HP50gGlyphMatch: Equatable, Sendable {
    public let code: Int
    public let symbol: String
    public let column: Int
    public let row: Int
    public let height: Int

    public init(code: Int, symbol: String, column: Int, row: Int, height: Int) {
        self.code = code
        self.symbol = symbol
        self.column = column
        self.row = row
        self.height = height
    }
}

/// 用 HP 50g 系统小字库（FONT6/7/8）对 131×80 单色帧做确定性字形匹配读屏。
/// 纯函数、无副作用；仅做 6 像素有效宽度的精确匹配，不做尺度不变或启发式 OCR。
public enum HP50gGlyphMatcher {
    public static let lcdWidth = 131
    public static let lcdHeight = 80
    private static let visibleWidth = 6

    /// 生成一个“6 列 × 指定行数”窗口的打包指纹：每行低 6 位是一个像素行。
    private static func pack(
        pixels: [UInt8],
        width: Int,
        x: Int,
        y: Int,
        height: Int
    ) -> UInt64 {
        var value: UInt64 = 0
        for row in 0..<height {
            var byte: UInt8 = 0
            for column in 0..<visibleWidth {
                if pixels[(y + row) * width + x + column] == 1 {
                    byte |= UInt8(1 << column)
                }
            }
            value |= UInt64(byte) << (row * 6)
        }
        return value
    }

    private static func pack(glyph: [UInt8], height: Int) -> UInt64 {
        var value: UInt64 = 0
        for row in 0..<height {
            value |= UInt64(glyph[row] & 0x3F) << (row * 6)
        }
        return value
    }

    /// 在帧上做滑窗精确匹配。`fontHeights` 决定尝试哪些高度（先试的高度优先），
    /// 结果按 (row, column) 排序并去掉重叠命中（保留最靠上/靠左、且更高的字形）。
    public static func matches(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight,
        fontHeights: [Int] = [8]
    ) -> [HP50gGlyphMatch] {
        guard width >= visibleWidth, height > 0,
              pixels.count == width * height else {
            return []
        }

        var tables: [(height: Int, codeByPattern: [UInt64: Int])] = []
        for fontHeight in fontHeights {
            let glyphs = HP50gSystemFontData.glyphs[fontHeight] ?? []
            var codeByPattern: [UInt64: Int] = [:]
            codeByPattern.reserveCapacity(glyphs.count)
            for code in glyphs.indices {
                let pattern = pack(glyph: glyphs[code], height: fontHeight)
                if pattern != 0 {
                    codeByPattern[pattern] = code
                }
            }
            tables.append((fontHeight, codeByPattern))
        }

        struct Raw: Comparable {
            let row: Int
            let column: Int
            let height: Int
            let code: Int

            static func < (lhs: Raw, rhs: Raw) -> Bool {
                if lhs.row != rhs.row { return lhs.row < rhs.row }
                if lhs.column != rhs.column { return lhs.column < rhs.column }
                return lhs.height > rhs.height
            }
        }

        var raw: [Raw] = []
        raw.reserveCapacity(width * height)
        for y in 0..<height {
            for x in 0...(width - visibleWidth) {
                for table in tables {
                    guard y + table.height <= height else { continue }
                    let pattern = pack(
                        pixels: pixels, width: width, x: x, y: y,
                        height: table.height
                    )
                    guard pattern != 0 else { break }
                    if let code = table.codeByPattern[pattern] {
                        raw.append(Raw(row: y, column: x, height: table.height, code: code))
                        break
                    }
                }
            }
        }

        raw.sort()
        var kept: [Raw] = []
        kept.reserveCapacity(raw.count)
        for candidate in raw {
            var overlaps = false
            for existing in kept {
                if candidate.column < existing.column + visibleWidth &&
                    existing.column < candidate.column + visibleWidth &&
                    candidate.row < existing.row + existing.height &&
                    existing.row < candidate.row + candidate.height {
                    overlaps = true
                    break
                }
            }
            if !overlaps {
                kept.append(candidate)
            }
        }

        let symbols = HP50gSystemFontData.symbols
        return kept.map {
            HP50gGlyphMatch(
                code: $0.code,
                symbol: $0.code < symbols.count ? symbols[$0.code] : "",
                column: $0.column,
                row: $0.row,
                height: $0.height
            )
        }
    }

    /// 把匹配结果按阅读顺序重建成多行文本；同一行的字形按列排序，列间有明显空隙时
    /// 补一个空格。`lineTolerance` 是归并同一行的行号容差。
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
               let lastRow = lastLine.last?.row,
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
                if previousEnd >= 0,
                   match.column - previousEnd > visibleWidth + 1 {
                    text += " "
                }
                text += match.symbol
                previousEnd = match.column + visibleWidth
            }
            rendered.append(text)
        }
        return rendered.joined(separator: "\n")
    }

    /// 一步到位：匹配并重建文本。
    public static func recognize(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight,
        fontHeights: [Int] = [8]
    ) -> String {
        renderText(from: matches(
            pixels: pixels, width: width, height: height, fontHeights: fontHeights))
    }
}
