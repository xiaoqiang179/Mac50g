// HP 48GX key positions and electrical bindings checked against the four
// Real Calcs 3.0 GX KMLs (HPcalc #3684) and x48's buttons_gx in
// src/x48_x11.c (Eddie C. Dost). No skin assets are required.
// SPDX-License-Identifier: GPL-2.0-or-later

public enum HP48GXKey: String, CaseIterable, Hashable, Sendable {
    case soft1, soft2, soft3, soft4, soft5, soft6
    case math, program, custom, variables, up, next
    case quote, store, evaluate, left, down, right
    case sine, cosine, tangent, squareRoot, power, reciprocal
    case enter, negate, exponent, delete, backspace
    case alpha, seven, eight, nine, divide
    case leftShift, four, five, six, multiply
    case rightShift, one, two, three, subtract
    case on, zero, decimal, space, add

    /// Faceplate order, top to bottom. ENTER spans the first two columns.
    public static let layout: [[Self]] = [
        [.soft1, .soft2, .soft3, .soft4, .soft5, .soft6],
        [.math, .program, .custom, .variables, .up, .next],
        [.quote, .store, .evaluate, .left, .down, .right],
        [.sine, .cosine, .tangent, .squareRoot, .power, .reciprocal],
        [.enter, .negate, .exponent, .delete, .backspace],
        [.alpha, .seven, .eight, .nine, .divide],
        [.leftShift, .four, .five, .six, .multiply],
        [.rightShift, .one, .two, .three, .subtract],
        [.on, .zero, .decimal, .space, .add]
    ]

    /// KML OutIn. ON drives IR15 independently of the nine scanned rows.
    private var binding: (row: UInt8, mask: UInt16) {
        switch self {
        case .soft1:     (1, 0x10)
        case .soft2:     (8, 0x10)
        case .soft3:     (8, 0x08)
        case .soft4:     (8, 0x04)
        case .soft5:     (8, 0x02)
        case .soft6:     (8, 0x01)
        case .math:      (2, 0x10)
        case .program:   (7, 0x10)
        case .custom:    (7, 0x08)
        case .variables: (7, 0x04)
        case .up:        (7, 0x02)
        case .next:      (7, 0x01)
        case .quote:     (0, 0x10)
        case .store:     (6, 0x10)
        case .evaluate:  (6, 0x08)
        case .left:      (6, 0x04)
        case .down:      (6, 0x02)
        case .right:     (6, 0x01)
        case .sine:      (3, 0x10)
        case .cosine:    (5, 0x10)
        case .tangent:   (5, 0x08)
        case .squareRoot: (5, 0x04)
        case .power:     (5, 0x02)
        case .reciprocal: (5, 0x01)
        case .enter:     (4, 0x10)
        case .negate:    (4, 0x08)
        case .exponent:  (4, 0x04)
        case .delete:    (4, 0x02)
        case .backspace: (4, 0x01)
        case .alpha:     (3, 0x20)
        case .seven:     (3, 0x08)
        case .eight:     (3, 0x04)
        case .nine:      (3, 0x02)
        case .divide:    (3, 0x01)
        case .leftShift: (2, 0x20)
        case .four:      (2, 0x08)
        case .five:      (2, 0x04)
        case .six:       (2, 0x02)
        case .multiply:  (2, 0x01)
        case .rightShift: (1, 0x20)
        case .one:       (1, 0x08)
        case .two:       (1, 0x04)
        case .three:     (1, 0x02)
        case .subtract:  (1, 0x01)
        case .on:        (0, 0x8000)
        case .zero:      (0, 0x08)
        case .decimal:   (0, 0x04)
        case .space:     (0, 0x02)
        case .add:       (0, 0x01)
        }
    }

    public var row: UInt8 { binding.row }
    public var inputMask: UInt16 { binding.mask }

    private static let legends: [String: Self] = [
        "f1": .soft1, "f2": .soft2, "f3": .soft3, "f4": .soft4, "f5": .soft5, "f6": .soft6,
        "mth": .math, "prg": .program, "cst": .custom, "var": .variables, "nxt": .next,
        "'": .quote, "sto": .store, "eval": .evaluate,
        "sin": .sine, "cos": .cosine, "tan": .tangent, "sqrt": .squareRoot,
        "y^x": .power, "^": .power, "1/x": .reciprocal, "+/-": .negate, "eex": .exponent,
        "del": .delete, "spc": .space, ".": .decimal,
        "0": .zero, "1": .one, "2": .two, "3": .three, "4": .four,
        "5": .five, "6": .six, "7": .seven, "8": .eight, "9": .nine,
        "+": .add, "-": .subtract, "*": .multiply, "/": .divide
    ]

    public static func parse(_ value: String) -> Self? {
        let name = value.lowercased()
        return legends[name] ?? allCases.first { $0.rawValue.lowercased() == name }
    }
}
