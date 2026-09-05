import Foundation

/// 一次字形匹配结果：命中的字符码、显示符号、以及字形格左上角与格子尺寸。
public struct HP50gGlyphMatch: Equatable, Sendable {
    public let code: Int
    public let symbol: String
    public let column: Int
    public let row: Int
    public let width: Int
    public let height: Int

    public init(code: Int, symbol: String, column: Int, row: Int, width: Int, height: Int) {
        self.code = code
        self.symbol = symbol
        self.column = column
        self.row = row
        self.width = width
        self.height = height
    }
}

/// 用 HP 50g 系统小字库对 131×80 单色帧做确定性字形匹配读屏。
/// 纯函数、无副作用；只做精确匹配，不做尺度不变或启发式 OCR。
public enum HP50gGlyphMatcher {
    public static let lcdWidth = 131
    public static let lcdHeight = 80

    /// header 区域默认行数：两行 6 行高的 MiniFont 加一行分隔线。
    public static let defaultHeaderLines = 16

    private struct RawMatch: Comparable {
        let row: Int
        let column: Int
        let width: Int
        let height: Int
        let code: Int

        static func < (lhs: RawMatch, rhs: RawMatch) -> Bool {
            if lhs.row != rhs.row { return lhs.row < rhs.row }
            if lhs.column != rhs.column { return lhs.column < rhs.column }
            return lhs.height > rhs.height
        }
    }

    private static func pack(
        pixels: [UInt8],
        width: Int,
        x: Int,
        y: Int,
        glyphWidth: Int,
        height: Int,
        inverted: Bool
    ) -> UInt64 {
        var value: UInt64 = 0
        for row in 0..<height {
            var byte: UInt8 = 0
            for column in 0..<glyphWidth {
                let pixel = pixels[(y + row) * width + x + column]
                let ink = inverted ? (pixel == 0 ? 1 : 0) : (pixel == 1 ? 1 : 0)
                if ink == 1 {
                    byte |= UInt8(1 << column)
                }
            }
            value |= UInt64(byte) << (row * 6)
        }
        return value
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
        return codeByPattern
    }

    private static func dedupe(_ raw: [RawMatch]) -> [RawMatch] {
        let sorted = raw.sorted()
        var kept: [RawMatch] = []
        kept.reserveCapacity(sorted.count)
        for candidate in sorted {
            var overlaps = false
            for existing in kept {
                if candidate.column < existing.column + existing.width &&
                    existing.column < candidate.column + candidate.width &&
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
        return kept
    }

    private static func matchGlyphs(
        pixels: [UInt8],
        width: Int,
        height: Int,
        glyphWidth: Int,
        fontHeight: Int,
        codeByPattern: [UInt64: Int],
        inverted: Bool,
        rowRange: Range<Int>? = nil
    ) -> [HP50gGlyphMatch] {
        let rows = rowRange ?? 0..<height
        var raw: [RawMatch] = []
        for y in rows {
            for x in 0...(width - glyphWidth) {
                guard y + fontHeight <= height else { continue }
                let pattern = pack(
                    pixels: pixels, width: width, x: x, y: y,
                    glyphWidth: glyphWidth, height: fontHeight, inverted: inverted)
                guard pattern != 0 else { continue }
                if let code = codeByPattern[pattern] {
                    raw.append(RawMatch(row: y, column: x, width: glyphWidth,
                                        height: fontHeight, code: code))
                }
            }
        }
        let symbols = HP50gSystemFontData.symbols
        return dedupe(raw).map {
            HP50gGlyphMatch(
                code: $0.code,
                symbol: $0.code < symbols.count ? symbols[$0.code] : "",
                column: $0.column,
                row: $0.row,
                width: $0.width,
                height: $0.height
            )
        }
    }

    private static func systemFontMatches(
        pixels: [UInt8],
        width: Int,
        height: Int,
        fontHeights: [Int],
        inverted: Bool = false,
        rowRange: Range<Int>? = nil
    ) -> [HP50gGlyphMatch] {
        var all: [HP50gGlyphMatch] = []
        for fontHeight in fontHeights {
            guard let glyphs = HP50gSystemFontData.glyphs[fontHeight] else { continue }
            let table = self.table(glyphs: glyphs, height: fontHeight, glyphWidth: 6)
            all.append(contentsOf: matchGlyphs(
                pixels: pixels, width: width, height: height,
                glyphWidth: 6, fontHeight: fontHeight,
                codeByPattern: table, inverted: inverted, rowRange: rowRange))
        }
        let sorted = all.sorted {
            $0.row != $1.row ? $0.row < $1.row :
                ($0.column != $1.column ? $0.column < $1.column : $0.height > $1.height)
        }
        var kept: [HP50gGlyphMatch] = []
        for candidate in sorted {
            let overlaps = kept.contains {
                candidate.column < $0.column + $0.width &&
                    $0.column < candidate.column + candidate.width &&
                    candidate.row < $0.row + $0.height &&
                    $0.row < candidate.row + candidate.height
            }
            if !overlaps {
                kept.append(candidate)
            }
        }
        return kept
    }

    private static func miniFontMatches(
        pixels: [UInt8],
        width: Int,
        height: Int,
        inverted: Bool,
        rowRange: Range<Int>? = nil
    ) -> [HP50gGlyphMatch] {
        let table = self.table(
            glyphs: HP50gSystemFontData.miniGlyphs, height: 6, glyphWidth: 4)
        return matchGlyphs(
            pixels: pixels, width: width, height: height,
            glyphWidth: 4, fontHeight: 6, codeByPattern: table,
            inverted: inverted, rowRange: rowRange)
    }

    /// 主区/编辑行的 SYSTEM FONT 字形（黑字白底，6 像素宽）。
    public static func matches(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight,
        fontHeights: [Int] = [8]
    ) -> [HP50gGlyphMatch] {
        guard width >= 6, height > 0, pixels.count == width * height else {
            return []
        }
        return systemFontMatches(
            pixels: pixels, width: width, height: height, fontHeights: fontHeights)
    }

    /// 顶部 header/状态行的 Type 27 MiniFont 字形（黑字白底，4 像素宽）。
    public static func headerMatches(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight
    ) -> [HP50gGlyphMatch] {
        guard width >= 4, height > 0, pixels.count == width * height else {
            return []
        }
        return miniFontMatches(
            pixels: pixels, width: width, height: height, inverted: false)
    }

    /// 底部菜单软标签的 MiniFont 字形（白字黑底，反相，4 像素宽）。
    /// 仅在检测到完整的六格软键框时返回结果，避免把局部黑块误判为菜单。
    public static func menuMatches(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight
    ) -> [HP50gGlyphMatch] {
        guard width >= 4, height > 0, pixels.count == width * height else {
            return []
        }
        let top = menuRegionTop(pixels: pixels, width: width, height: height)
        guard top < height else { return [] }

        var borderBlack = 0
        let borderRow = top * width
        for x in 0..<width where pixels[borderRow + x] == 1 {
            borderBlack += 1
        }
        guard borderBlack >= width - 5 else { return [] }

        return miniFontMatches(
            pixels: pixels, width: width, height: height,
            inverted: true, rowRange: top..<height)
    }

    /// 从底部向上找连续“以黑为底”的菜单区域顶部行号；无菜单时返回 height。
    private static func menuRegionTop(
        pixels: [UInt8],
        width: Int,
        height: Int
    ) -> Int {
        var top = height
        for y in stride(from: height - 1, through: 0, by: -1) {
            var black = 0
            let rowStart = y * width
            for x in 0..<width where pixels[rowStart + x] == 1 {
                black += 1
            }
            if black * 2 > width {
                top = y
            } else {
                break
            }
        }
        return top
    }

    /// 找出行范围内「以黑为底」的连续行段（>50% 像素为黑），用于识别反色/高亮选中的项。
    /// 选中的菜单条目通常是整行反色（白字黑底），普通正文黑字白底不会命中。
    private static func invertedBands(
        pixels: [UInt8],
        width: Int,
        height: Int,
        rowRange: Range<Int>
    ) -> [Range<Int>] {
        var bands: [Range<Int>] = []
        var start: Int? = nil
        for y in rowRange {
            var black = 0
            let rowStart = y * width
            for x in 0..<width where pixels[rowStart + x] == 1 {
                black += 1
            }
            if black * 2 > width {
                if start == nil { start = y }
            } else if let s = start {
                bands.append(s..<y)
                start = nil
            }
        }
        if let s = start {
            bands.append(s..<rowRange.upperBound)
        }
        return bands
    }

    /// 把反色行段收紧到「字形完全落在段内」的起始行范围；段高不足字号时返回 nil。
    private static func invertedRows(forBand band: Range<Int>, fontHeight: Int) -> Range<Int>? {
        let end = band.upperBound - fontHeight + 1
        guard end > band.lowerBound else { return nil }
        return band.lowerBound..<end
    }

    /// 把匹配结果按阅读顺序重建为多行文本；列间出现空隙即补一个空格。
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
                if previousEnd >= 0, match.column > previousEnd {
                    text += " "
                }
                text += match.symbol
                previousEnd = match.column + match.width
            }
            rendered.append(text)
        }
        return rendered.joined(separator: "\n")
    }

    /// 主区/编辑行文本（SYSTEM FONT，全帧）。
    public static func recognize(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight
    ) -> String {
        renderText(from: matches(pixels: pixels, width: width, height: height))
    }

    /// 跨区域去重：同位置命中多个字号时保留更高的字形，避免边界重复。
    private static func dedupeAcrossRegions(
        _ matches: [HP50gGlyphMatch]
    ) -> [HP50gGlyphMatch] {
        let sorted = matches.sorted {
            $0.row != $1.row ? $0.row < $1.row :
                ($0.column != $1.column ? $0.column < $1.column : $0.height > $1.height)
        }
        var kept: [HP50gGlyphMatch] = []
        for candidate in sorted {
            let overlaps = kept.contains {
                candidate.column < $0.column + $0.width &&
                    $0.column < candidate.column + candidate.width &&
                    candidate.row < $0.row + $0.height &&
                    $0.row < candidate.row + candidate.height
            }
            if !overlaps {
                kept.append(candidate)
            }
        }
        return kept
    }

    /// 整屏文本：header + 主区 + 菜单。`headerLines` 为 header 区域行数。
    public static func recognizeDisplay(
        pixels: [UInt8],
        width: Int = lcdWidth,
        height: Int = lcdHeight,
        headerLines: Int = defaultHeaderLines
    ) -> String {
        let menuTop = menuRegionTop(pixels: pixels, width: width, height: height)
        let headerEnd = min(max(headerLines, 0), height)
        let mainEnd = menuTop < height ? menuTop : height

        var all: [HP50gGlyphMatch] = []
        all.append(contentsOf: miniFontMatches(
            pixels: pixels, width: width, height: height,
            inverted: false, rowRange: 0..<headerEnd))
        if mainEnd > headerEnd {
            // 主显示区既可能是栈（SYSTEM FONT8）也可能是对话框（MiniFont），
            // 两种字号都尝试，命中各自区域即可互补。
            all.append(contentsOf: miniFontMatches(
                pixels: pixels, width: width, height: height,
                inverted: false, rowRange: headerEnd..<mainEnd))
            all.append(contentsOf: systemFontMatches(
                pixels: pixels, width: width, height: height,
                fontHeights: [8], rowRange: headerEnd..<mainEnd))
            // 反色/高亮（白字黑底）：header 标题/状态栏与主区选中项都可能是反色，正色匹配会漏掉；
            // 在 header + 主区（0..<mainEnd）内按「以黑为底」的行段做反相匹配，避免把正文白底误判成反色字。
            for band in invertedBands(
                pixels: pixels, width: width, height: height,
                rowRange: 0..<mainEnd
            ) {
                if let rows = invertedRows(forBand: band, fontHeight: 6) {
                    all.append(contentsOf: miniFontMatches(
                        pixels: pixels, width: width, height: height,
                        inverted: true, rowRange: rows))
                }
                if let rows = invertedRows(forBand: band, fontHeight: 8) {
                    all.append(contentsOf: systemFontMatches(
                        pixels: pixels, width: width, height: height,
                        fontHeights: [8], inverted: true, rowRange: rows))
                }
            }
        }
        let body = renderText(from: dedupeAcrossRegions(all))
        // 软键是固定位置的六个槽位，不能按普通文字间距拼接，否则空键会导致错位。
        if width == lcdWidth, menuTop < height,
           (0..<width).filter({ pixels[menuTop * width + $0] == 1 }).count >= width - 5 {
            let matches = menuMatches(pixels: pixels, width: width, height: height)
            let labels = (0..<6).map { slot in
                let start = slot * 22
                let label = renderText(from: matches.filter {
                    $0.column >= start && $0.column + $0.width <= start + 21
                })
                // 白色内容存在但未匹配时不能声称该键为空。
                let hasContent = (menuTop..<height).contains { row in
                    (start..<(start + 21)).contains { pixels[row * width + $0] == 0 }
                }
                let value = label.isEmpty ? (hasContent ? "[未识别]" : "[空]") : label
                return "F\(slot + 1): \(value)"
            }
            return [body, labels.joined(separator: " | ")].filter { !$0.isEmpty }
                .joined(separator: "\n")
        }
        if menuTop < height {
            all.append(contentsOf: miniFontMatches(
                pixels: pixels, width: width, height: height,
                inverted: true, rowRange: menuTop..<height))
        }
        return renderText(from: dedupeAcrossRegions(all))
    }
}
