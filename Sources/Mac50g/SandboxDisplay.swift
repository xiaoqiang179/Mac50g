import Mac50gHost

/// Only information visible on this LCD. No previous action or intended result participates in classification.
struct SandboxDisplay: Encodable, Equatable, Sendable {
    enum Kind: String, Codable, Sendable {
        case off, mainStack, algebraic, entry, form, menu, prompt, editor, error, graph, unknown
    }

    struct SoftKey: Encodable, Equatable, Sendable {
        enum State: String, Encodable, Sendable { case labeled, blank, unreadable, absent }
        let key: HP50gKey
        let state: State
        let label: String?
    }

    struct Focus: Codable, Equatable, Sendable {
        let text: String
        let x, y, width, height: Int
    }

    let kind: Kind
    let text: String
    let softKeys: [SoftKey]
    let focus: Focus?
    let modifiers: UInt8
    let unrecognizedInkRatio: Double

    private static let keys: [HP50gKey] = [.soft1, .soft2, .soft3, .soft4, .soft5, .soft6]

    // A partially recognized label is unsafe to use as an input target. Check the entire inverted cell.
    private static func readKeys(_ slots: [HP50gLCDTextElement], _ pixels: [UInt8]) -> [SoftKey] {
        let glyphs = slots.isEmpty ? [] : HP50gGlyphMatcher.menuMatches(pixels: pixels)
        return keys.map { key in
            guard let slot = slots.first(where: { $0.key == key.rawValue }) else {
                return SoftKey(key: key, state: .absent, label: nil)
            }
            let box = slot.bounds
            let columns = box.x..<(box.x + box.width)
            let label = glyphs.filter { columns.contains($0.column) }
            for x in columns where slot.inverted && !label.contains(where: { ($0.column..<($0.column + $0.width)).contains(x) }) {
                if (box.y..<80).contains(where: { pixels[$0 * 131 + x] == 0 }) {
                    return SoftKey(key: key, state: .unreadable, label: nil)
                }
            }
            return label.isEmpty ? SoftKey(key: key, state: .blank, label: "")
                                 : SoftKey(key: key, state: .labeled, label: slot.text)
        }
    }

    static func read(
        pixels: [UInt8], displayOn: Bool, modifiers: UInt8, recognition: HP50gLCDRecognitionResult? = nil
    ) throws -> Self {
        guard pixels.count == 131 * 80, pixels.allSatisfy({ $0 <= 1 }), modifiers <= 7 else {
            throw SandboxError.invalidFrame
        }
        let lcd = recognition ?? HP50gLCDRecognition.recognize(pixels: displayOn ? pixels : [])
        let slots = lcd.elements.filter { $0.key != nil }
        let softKeys = readKeys(slots, pixels)
        let labels = Set(softKeys.compactMap(\.label))
        let body = lcd.elements.filter { $0.key == nil }
        let panel = displayOn ? Panel.find(in: pixels) : nil
        let visible = panel.map { box in body.filter { box.contains($0.bounds) } } ?? body
        let selection = visible.filter { $0.selected == true }
        let focus = selection.count == 1 ? selection.first.map { item in
            let box = item.selectionBounds ?? item.bounds
            return Focus(text: item.text, x: box.x, y: box.y, width: box.width, height: box.height)
        } : nil
        let kind: Kind
        var text = lcd.text
        var unrecognized = lcd.mainRegionUnrecognizedRatio
        if !slots.isEmpty {
            text = text.split(separator: "\n").dropLast().joined(separator: "\n")
        }
        if !displayOn {
            kind = .off
        } else if panel != nil {
            // Stack rows and form labels behind a popup can otherwise merge with its prompt.
            text = lines(visible)
            if text.contains("Error:") { kind = .error }
            else if focus != nil { kind = .menu }
            else { kind = .prompt }
        } else {
            kind = classify(pixels, lcd, body, labels, focus)
            if kind == .graph {
                // Tick marks and curves can match isolated punctuation. The bitmap is authoritative.
                text = lines(body.filter { $0.text.contains(where: { $0.isLetter || $0.isNumber }) })
            } else if kind == .editor, let line = equationLine(pixels) {
                text = line
                unrecognized = 0
            }
        }
        return Self(kind: kind, text: text, softKeys: softKeys, focus: focus, modifiers: modifiers,
                    unrecognizedInkRatio: unrecognized)
    }

    // Equation Writer draws 4×9 parentheses around a line of 6×8 characters. Accept this layout
    // only when every stroke fits. Leave fractions, exponents and damaged glyphs to the bitmap.
    private static func equationLine(_ pixels: [UInt8]) -> String? {
        let area = pixels.prefix(73 * 131)
        guard let first = area.firstIndex(of: 1), let last = area.lastIndex(of: 1),
              last / 131 - first / 131 == 8 else { return nil }
        let top = first / 131
        let line = Array(area[(top * 131)..<((top + 9) * 131)])
        let matches = HP50gGlyphMatcher.matches(pixels: line, height: 9).filter { $0.row == 1 }
        var x = 0, text = ""
        while x < 131 {
            if let glyph = matches.first(where: { $0.column == x }),
               !line[x..<(x + glyph.width)].contains(1) {
                text += glyph.symbol
                x += glyph.width
            } else if (0..<9).allSatisfy({ line[$0 * 131 + x] == 0 }) {
                // A hidden cursor leaves a gap before the next glyph. Skip its blank columns
                // before testing the opening parenthesis's rightmost pixel.
                x += 1
            } else if x <= 127 {
                let rows = (0..<9).map { y in
                    (0..<4).reduce(0) { $0 | (Int(line[y * 131 + x + $1]) << $1) }
                }
                switch rows {
                case [4, 2, 1, 1, 1, 1, 1, 2, 4]: text += "("
                case [1, 2, 4, 4, 4, 4, 4, 2, 1]: text += ")"
                default: return nil
                }
                x += 4
            } else {
                return nil
            }
        }
        return text
    }

    private static func lines(_ elements: [HP50gLCDTextElement]) -> String {
        var rows: [[HP50gLCDTextElement]] = []
        for item in elements {
            if let y = rows.last?.first?.bounds.y, abs(y - item.bounds.y) <= 3 {
                rows[rows.count - 1].append(item)
            } else {
                rows.append([item])
            }
        }
        return rows.map { $0.sorted { $0.bounds.x < $1.bounds.x }.map(\.text).joined(separator: " ") }
            .joined(separator: "\n")
    }

    private static func classify(
        _ pixels: [UInt8], _ lcd: HP50gLCDRecognitionResult, _ body: [HP50gLCDTextElement],
        _ labels: Set<String>, _ focus: Focus?
    ) -> Kind {
        // Look for the ROM's hatched title bar before considering text from a form.
        let title = (0..<12).allSatisfy { pixels[$0] != pixels[$0 + 1] && pixels[$0] != pixels[131 + $0] }
        let header = Set(body.filter { $0.bounds.y < 7 }.map(\.text))
        let directory = body.filter { (7..<16).contains($0.bounds.y) }.map(\.text).joined()
        // The 50g abbreviates Gradians as GRD on the LCD.
        let status = !header.isDisjoint(with: ["RAD", "DEG", "GRD", "GRAD"]) &&
            !header.isDisjoint(with: ["HEX", "DEC", "OCT", "BIN"]) &&
            directory.hasPrefix("{") && directory.contains("}") && directory.count > 2
        if title { return .form }
        if !status && labels.contains("(X,Y)") && !labels.isDisjoint(with: ["CANCL", "TRACE", "ZOOM"]) {
            return .graph
        }
        if header.contains("PRG") || labels.isSuperset(of: ["CURS", "EVAL"]) ||
            (!status && labels.isSuperset(of: ["CMDS", "HELP"])) ||
            labels.isSuperset(of: ["←WID", "WID→"]) || (!status && body.contains { $0.text.contains("◄") }) {
            return .editor
        }
        if focus != nil { return .menu }
        if !labels.isDisjoint(with: ["YES", "NO", "OK", "CANCL", "CANCEL"]) { return .prompt }
        guard status else { return .unknown }
        if header.contains("ALG") {
            // The input line starts at column zero even while its cursor is blinking off.
            let editing = body.contains {
                ($0.bounds.y == 64 && $0.bounds.x == 0 && $0.bounds.height == 8) || $0.text.contains("◄")
            }
            return editing ? .entry : .algebraic
        }
        if body.contains(where: { $0.text.contains("◄") }) { return .entry }
        guard lcd.elements.filter({ $0.key != nil }).count == keys.count,
              !body.contains(where: \.inverted), lcd.mainRegionUnrecognizedRatio < 0.5,
              !lcd.text.lowercased().filter({ !$0.isWhitespace }).contains("error:") else { return .unknown }
        return stackLayout(pixels, lcd, body)
    }

    // The numbered gutter defines the bounds of each object. A value can
    // occupy several lines, and the topmost visible level may be clipped.
    private static func stackLayout(
        _ pixels: [UInt8], _ lcd: HP50gLCDRecognitionResult, _ body: [HP50gLCDTextElement]
    ) -> Kind {
        let top = 16, bottom = 72, lineHeight = 8
        let labels = body.filter {
            $0.bounds.x == 0 && $0.bounds.y >= top && $0.bounds.height == lineHeight && $0.text.hasSuffix(":")
        }.sorted { $0.bounds.y > $1.bounds.y }
        guard let first = labels.last, first.bounds.y < top + lineHeight else { return .unknown }
        var end = bottom
        for (index, label) in labels.enumerated() {
            let start = label.bounds.y
            guard label.text == "\(index + 1):", start + lineHeight <= end else { return .unknown }

            // Drafts start at the left edge even when the cursor blinks off.
            // Multiline values stay in the value column through their last line.
            if start + lineHeight < end {
                let continuation = (start + lineHeight)..<end
                let margin = label.bounds.width
                let usesGutter = continuation.contains { y in
                    pixels[(y * lcd.width)..<(y * lcd.width + margin)].contains(1)
                }
                let reachesEnd = body.contains {
                    $0.bounds.x >= margin && $0.bounds.y + $0.bounds.height == end
                }
                if usesGutter || !reachesEnd { return index == 0 ? .entry : .unknown }
            }

            // A fragment of a panel can leave the gutter intact. Unexplained
            // ink needs visible content in the same level and cannot bridge two.
            let hasContent = body.contains {
                $0.bounds.x >= label.bounds.width && (start..<end).contains($0.bounds.y)
            }
            for box in lcd.unrecognizedRegions where box.y < end && box.y + box.height > start {
                guard hasContent, box.y >= start, box.y + box.height <= end else { return .unknown }
            }
            end = start
        }
        return .mainStack
    }

    /// Locate a closed popup inside the screen. Full-width rules and solid highlights are not dialogs.
    private struct Panel {
        let left, right, top, bottom: Int

        func contains(_ box: HP50gLCDBounds) -> Bool {
            box.x > left && box.x + box.width <= right && box.y > top && box.y + box.height <= bottom
        }

        static func find(in pixels: [UInt8]) -> Self? {
            func black(_ x: Int, _ y: Int) -> Bool { pixels[y * 131 + x] == 1 }
            // A small popup can cover just one multiline value. Require a
            // closed border with room for text, regardless of its position.
            for top in 0..<65 {
                for left in 1..<130 where black(left, top) && !black(left - 1, top) && black(left, top + 1) {
                    guard !black(left + 1, top + 1) else { continue }
                    var right = left
                    while right < 130 && black(right + 1, top) { right += 1 }
                    guard right < 130, right - left > 6 else { continue }
                    for bottom in (top + 1)..<73 {
                        guard black(left, bottom), black(right, bottom) else { break }
                        guard bottom - top >= 8, (left...right).allSatisfy({ black($0, bottom) }) else { continue }
                        // A scroll bar can match a MiniFont letter at the end of the last row.
                        let scroll = (top + 2...bottom - 2).allSatisfy { black(right - 4, $0) }
                        return Self(left: left, right: scroll ? right - 4 : right, top: top, bottom: bottom)
                    }
                }
            }
            return nil
        }
    }
}
