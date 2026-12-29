import Mac50gHost

enum QWERTYLayout {
    static let pairs = ["()", "[]", "{}", "«»", "\"\"", "''"]
    static let symbols = ["#", "_", ":", ",", "=", "<", ">", "→"]

    // The arrow in the punctuation row inserts a character. The bottom arrows move the cursor.
    static let rows: [[String]] = [
        pairs, symbols,
        "QWERTYUIOP".map(String.init),
        "ASDFGHJKL".map(String.init),
        "⇧ZXCVBNM⌫".map(String.init),
        ["LEFT", "RIGHT", "SPC", "ENTER"]
    ]
}

/// Derive physical contacts from the same legends as the native keyboard, including ALPHA A–Z.
enum QWERTYInput {
    static let strokes: [String: HP50gStroke] = {
        var result: [String: HP50gStroke] = [
            "LEFT": .init(.left), "RIGHT": .init(.right),
            "SPC": .init(.space), "ENTER": .init(.enter), "⌫": .init(.backspace),
            "''": .init(.quote, alpha: false)
        ]
        for descriptor in HP50gKeyboardLayout.rows.joined() {
            let key = descriptor.key
            if let letter = descriptor.alpha {
                result[letter] = .init(key, alpha: true)
                result[letter.lowercased()] = .init(key, alpha: true, shift: .left)
            }
            let shifts: [(String?, HP50gStroke.Shift)] = [
                (descriptor.leftShift, .left), (descriptor.rightShift, .right)
            ]
            for (label, shift) in shifts {
                guard let label else { continue }
                // The face prints angle brackets as ASCII and the tag delimiter as a pair.
                let symbol = switch label {
                case "<< >>": "«»"
                case "::": ":"
                default: label.filter { !$0.isWhitespace }
                }
                // ALPHA produces a single literal instead of completing a pair or inserting ANS.
                if QWERTYLayout.pairs.contains(symbol) || QWERTYLayout.symbols.contains(symbol) {
                    result[symbol] = .init(key, alpha: QWERTYLayout.symbols.contains(symbol), shift: shift)
                }
            }
        }
        return result
    }()
}
