// Checked all 50 regular contacts against Carl Reinke’s Calypso 2K KML (GPL-2.0-or-later). See NOTICE.md.
// ON has a separate wake line outside the scan matrix. Recheck the per-key table in KeyboardShortcutsTests after edits.
// SPDX-License-Identifier: GPL-2.0-or-later

public enum HP50gKey: String, CaseIterable, Codable, Hashable, Sendable {
    case soft1, soft2, soft3, soft4, soft5, soft6
    case apps, mode, toolbox
    case variables, store, next
    case history, evaluate, quote, symbolic, backspace
    case power, squareRoot, sine, cosine, tangent
    case exponent, negate, variable, reciprocal
    case alpha, leftShift, rightShift
    case zero, one, two, three, four, five, six, seven, eight, nine
    case decimal, enter, add, subtract, multiply, divide
    case space, right, down, left, up, on

    public var matrixBinding: (row: UInt8, mask: UInt16)? {
        switch self {
        case .soft1: return (5, 0x01)
        case .soft2: return (5, 0x02)
        case .soft3: return (5, 0x04)
        case .soft4: return (5, 0x08)
        case .soft5: return (5, 0x10)
        case .soft6: return (5, 0x20)
        case .apps: return (5, 0x80)
        case .mode: return (4, 0x80)
        case .toolbox: return (3, 0x80)
        case .variables: return (2, 0x80)
        case .store: return (1, 0x80)
        case .next: return (0, 0x80)
        case .history: return (4, 0x40)
        case .evaluate: return (3, 0x40)
        case .quote: return (2, 0x40)
        case .symbolic: return (1, 0x40)
        case .backspace: return (0, 0x40)
        case .power: return (4, 0x20)
        case .squareRoot: return (3, 0x20)
        case .sine: return (2, 0x20)
        case .cosine: return (1, 0x20)
        case .tangent: return (0, 0x20)
        case .exponent: return (4, 0x10)
        case .negate: return (3, 0x10)
        case .variable: return (2, 0x10)
        case .reciprocal: return (1, 0x10)
        case .zero: return (3, 0x01)
        case .one: return (3, 0x02)
        case .two: return (2, 0x02)
        case .three: return (1, 0x02)
        case .four: return (3, 0x04)
        case .five: return (2, 0x04)
        case .six: return (1, 0x04)
        case .seven: return (3, 0x08)
        case .eight: return (2, 0x08)
        case .nine: return (1, 0x08)
        case .decimal: return (2, 0x01)
        case .enter: return (0, 0x01)
        case .add: return (0, 0x02)
        case .subtract: return (0, 0x04)
        case .multiply: return (0, 0x08)
        case .divide: return (0, 0x10)
        case .alpha: return (7, 0x08)
        case .leftShift: return (7, 0x04)
        case .rightShift: return (7, 0x02)
        case .space: return (1, 0x01)
        case .right: return (6, 0x01)
        case .down: return (6, 0x02)
        case .left: return (6, 0x04)
        case .up: return (6, 0x08)
        case .on: return nil
        }
    }

    public static func debugKey(named name: String) -> Self? {
        let normalizedName = normalizeDebugName(name)
        return allCases.first {
            normalizeDebugName($0.rawValue) == normalizedName
        }
    }

    private static func normalizeDebugName(_ name: String) -> String {
        name.lowercased().filter { $0.isLetter || $0.isNumber }
    }
}
