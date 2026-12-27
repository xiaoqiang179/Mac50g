import Foundation
import Mac50gHost

/// A keyboard convenience for the RPN program editor. The ROM alone parses names, compiles and evaluates.
enum SandboxUserRPL {
    // Sample the actual operand immediately before EVAL, even inside a key batch.
    // A confirmed EVAL edge alone cannot distinguish a program from an empty stack.
    struct Evaluation: Encodable, Sendable {
        let position: Int
        let depth: Int
        let body: String?

        init?(_ screen: SandboxScreen, at position: Int) {
            let display = screen.display
            guard display.modifiers == 0, let stack = screen.stack,
                  Location.levelOne.matches(display, top: stack.first) else { return nil }
            self.position = position
            depth = stack.count - 1
            // Incomplete, remapped and truncated displays cannot establish a source.
            let rows = display.text.components(separatedBy: "\n")
            guard rows.count > 2, let flags = rows[1].split(separator: "}").last,
                  !flags.contains("USR"), !flags.contains("1US"),
                  let start = rows.lastIndex(where: { $0.hasPrefix("1:") }) else {
                body = nil
                return
            }
            let line = rows[start...].joined(separator: " ").dropFirst(2).trimmingCharacters(in: .whitespaces)
            guard line.hasPrefix("«"), line.hasSuffix("»"), line.count <= 512,
                  !line.contains("…"), !line.contains("..."), !line.contains("◄") else {
                body = nil
                return
            }
            body = line.dropFirst().dropLast().trimmingCharacters(in: .whitespaces)
        }
    }

    enum Location: String, Codable, Sendable {
        case levelOne, editor

        func matches(_ display: SandboxDisplay, top: Data?) -> Bool {
            switch self {
            case .levelOne:
                // Emu48 RPL.C identifies compiled programs by DOCOL (02D9D), low nibble first.
                return display.kind == .mainStack && top?.starts(with: [13, 9, 13, 2, 0]) == true
            case .editor:
                // Equation Writer and the matrix editor share the generic editor classification.
                let header = display.text.split(separator: "\n").first
                return display.kind == .editor && header?.split(separator: " ").contains("PRG") == true
            }
        }
    }

    private static let home = SandboxExpectation(kind: .mainStack, modifiers: 0)
    private static let editor = SandboxExpectation(modifiers: 0, program: .editor)
    private static let program = SandboxExpectation(modifiers: 0, program: .levelOne)

    static let edit = SandboxSegment.keys([.down], expecting: program)
    static let finish = SandboxSegment.keys([.enter], expecting: editor)
    static let evaluate = SandboxSegment.keys([.evaluate], expecting: program)

    static func enter(_ body: String) throws -> [SandboxSegment] {
        // Right Shift + ADD inserts both delimiters. Keep ENTER separate so an unexpected dialog stops entry.
        let segments: [SandboxSegment] = [
            .keys([.rightShift, .add], expecting: home), try insert(body), finish
        ]
        try SandboxSegment.validate(segments)
        return segments
    }

    static func insert(_ text: String) throws -> SandboxSegment {
        guard !text.isEmpty, text.utf8.count <= 3 * SandboxSegment.maximumContacts else {
            throw SandboxError.invalidBatch
        }
        var keys: [HP50gKey] = []
        var locked = false
        for character in text {
            if let letter = letters[character] {
                if !locked {
                    keys += [.alpha, .alpha]
                    locked = true
                }
                keys.append(letter)
            } else if let number = digits[character] {
                keys.append(number)
            } else if character == " " {
                keys.append(.space)
            } else {
                // ALPHA changes physical operators too, for example DIVIDE becomes Z.
                if locked {
                    keys.append(.alpha)
                    locked = false
                }
                switch character {
                case "\n": keys += [.rightShift, .decimal]
                case ".": keys.append(.decimal)
                case "+": keys.append(.add)
                case "-", "−": keys.append(.subtract)
                case "*", "×": keys.append(.multiply)
                case "/", "÷": keys.append(.divide)
                case "^": keys.append(.power)
                default: throw SandboxError.unsupportedCharacter
                }
            }
        }
        if locked { keys.append(.alpha) }
        let segment = SandboxSegment.keys(keys, expecting: editor)
        try SandboxSegment.validate([segment])
        return segment
    }

    private static let letters: [Character: HP50gKey] = Dictionary(uniqueKeysWithValues: SandboxKeyLegends.all.compactMap { key in
        key.alpha.first.map { ($0, key.key) }
    })
    private static let digits: [Character: HP50gKey] = Dictionary(uniqueKeysWithValues: SandboxKeyLegends.all.compactMap { key in
        guard key.normal.count == 1, let digit = key.normal.first, digit.isNumber else { return nil }
        return (digit, key.key)
    })
}
