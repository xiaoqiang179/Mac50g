enum HP50gKey: CaseIterable, Hashable, Sendable {
    case zero, one, two, three, four, five, six, seven, eight, nine
    case decimal, enter, add, subtract, multiply, divide
    case on

    var matrixBinding: (row: UInt8, mask: UInt16)? {
        switch self {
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
        case .on: return nil
        }
    }
}
