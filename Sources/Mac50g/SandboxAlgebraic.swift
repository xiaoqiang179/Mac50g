import Mac50gHost

/// A displayed scalar has the LCD's precision. It never establishes an RPN object or stack depth.
enum SandboxAlgebraic {
    static func value(before: SandboxScreen, after: SandboxScreen, gesture: SandboxGesture) -> String? {
        // ENTER on a previous answer duplicates it. Require a real pending expression immediately before it.
        guard gesture == .tap(.enter), before.display.kind == .entry, before.display.modifiers == 0,
              before.display.text.split(separator: "\n").first?.split(separator: " ").contains("ALG") == true,
              after.display.kind == .algebraic, after.display.modifiers == 0,
              after.display.softKeys.allSatisfy({ $0.state != .absent }) else { return nil }
        let prior = Array(before.pixels[(64 * 131)..<(72 * 131)])
        guard let first = HP50gGlyphMatcher.matches(pixels: prior, height: 8).first,
              first.column == 0, first.symbol != "◄",
              let result = scalar(after.pixels),
              let visible = after.display.text.split(whereSeparator: \.isWhitespace).last,
              visible == result else { return nil }
        return result
    }

    static func scalar(_ pixels: [UInt8]) -> String? {
        guard pixels.count == 131 * 80 else { return nil }
        // The standard ALG answer is right-aligned. The final system-font cell has no spacer.
        // Reject unexplained ink, broken cells and overbars on fractions or radicals.
        let line = Array(pixels[(64 * 131)..<(72 * 131)])
        let glyphs = HP50gGlyphMatcher.matches(pixels: line, height: 8)
        guard let start = glyphs.first?.column, start > 0, glyphs.last?.column == 126,
              (62..<64).allSatisfy({ !pixels[($0 * 131 + start)..<(($0 + 1) * 131)].contains(1) }),
              (0..<8).allSatisfy({ !line[($0 * 131)..<($0 * 131 + start)].contains(1) }) else { return nil }
        var value = ""
        for (index, glyph) in glyphs.enumerated() {
            guard glyph.column == start + 6 * index, glyph.width == (glyph.column == 126 ? 5 : 6) else { return nil }
            value += glyph.symbol
        }
        guard value.wholeMatch(of: #/-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:E[+-]?[0-9]+)?/#) != nil else { return nil }
        return value
    }
}
