import Foundation
import Mac50gL10n

/// Owned by the native foreground gate. The byte image never enters a model request, trace, or preferences.
struct AgentUndo: Sendable {
    let task: UUID
    let session: UUID
    let snapshot: Data
    let initialPresses: UInt64
    var lastPresses: UInt64

    enum Failure: LocalizedError {
        case unavailable, busy, changed, card, invalid

        var errorDescription: String? {
            switch self {
            case .unavailable: L10n.calculator("control.undoUnavailable")
            case .busy: L10n.calculator("control.undoBusy")
            case .changed: L10n.calculator("control.undoConflict")
            case .card: L10n.calculator("control.undoCard")
            case .invalid: L10n.calculator("control.undoInvalid")
            }
        }
    }
}
