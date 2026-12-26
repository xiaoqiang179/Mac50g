import Mac50gHost

/// These are markings on the physical keyboard. An empty string means no legend is printed.
struct SandboxKeyLegend: Codable, Equatable, Sendable {
    let key: HP50gKey
    let normal: String
    let leftShift: String
    let rightShift: String
    let alpha: String
    // For F1–F6, read the current menu label from this one-based LCD slot, even when blank.
    let liveLCDSlot: Int?
}

enum SandboxKeyLegends {
    // Match the control protocol's key order without duplicating the panel's layout or its labels.
    static let all: [SandboxKeyLegend] = {
        let keys = HP50gKeyboardLayout.rows.flatMap { $0 } + HP50gKeyboardLayout.directions
        let byKey = Dictionary(uniqueKeysWithValues: keys.map { ($0.key, $0) })
        return HP50gKey.allCases.map { key in
            guard let entry = byKey[key] else { preconditionFailure("Missing HP 50g legend for \(key.rawValue)") }
            let slot = HP50gKeyboardLayout.softRow.firstIndex { $0.key == key }.map { $0 + 1 }
            return SandboxKeyLegend(
                key: key, normal: entry.title, leftShift: entry.leftShift ?? "",
                rightShift: entry.rightShift ?? "", alpha: entry.alpha ?? "", liveLCDSlot: slot
            )
        }
    }()
}
