import Foundation
import Mac50gHost

/// A private observation, never a foreground result. Only the display has a diagnostic JSON representation.
struct SandboxScreen: Sendable {
    let route: SandboxRoute
    let sequence: UInt64
    let display: SandboxDisplay
    let pixels: [UInt8]
    let status: CalculatorReadback.Status
    let stack: [Data]?
    // Kept local for comparison only. A dialog's temporary objects are never
    // exposed as visible user operands by the sandbox evidence encoder.
    let capturedStack: [Data]?
    let protectedState: String?
    let presses: UInt64
    let usage: SandboxUsage
    private let paper: HP82240PaperReadback

    // Keep the roll and cost tied to this sample. A later observation may already belong to another attempt.
    var capturedPaper: (id: UUID, data: Data)? {
        guard case let .captured(id, data) = paper else { return nil }
        return (id, data)
    }

    func png(scale: Int = 6) throws -> Data {
        try LCDImageRenderer.pngData(pixels: pixels, width: 131, height: 80, scale: scale)
    }

    func diagnosticJSON() throws -> Data {
        // Never serialize a private route, raw stack objects, input history or the paper roll.
        struct Report: Encodable {
            let display: SandboxDisplay
            let physicalKeys: [SandboxKeyLegend]
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return try encoder.encode(Report(display: display, physicalKeys: SandboxKeyLegends.all))
    }

    struct Changes: Sendable {
        let softKeys: [HP50gKey]
        // Empty means no new output. Nil means a new roll, missing data or a broken prefix.
        let appendedPaper: Data?
    }

    func changes(since before: Self) throws -> Changes {
        guard before.route == route, before.sequence < sequence else { throw SandboxError.wrongSession }
        let keys = display.softKeys.enumerated().compactMap { index, slot -> HP50gKey? in
            guard before.display.softKeys[index] == slot else { return slot.key }
            guard slot.state != .absent else { return nil }
            // Two different icons can both be unreadable. Compare all 21×7 pixels in their own slot.
            for y in 73..<80 {
                let start = y * 131 + index * 22
                let row = start..<(start + 21)
                if before.pixels[row] != pixels[row] { return slot.key }
            }
            return nil
        }
        guard case let .captured(id, data) = paper, case let .captured(oldID, prefix) = before.paper,
              id == oldID, data.starts(with: prefix) else { return Changes(softKeys: keys, appendedPaper: nil) }
        return Changes(softKeys: keys, appendedPaper: data.dropFirst(prefix.count))
    }

    // Raw objects may remain readable behind a dialog. Do not retain such objects as the agent's stack.
    static func stable(_ first: SandboxObservation, _ last: SandboxObservation) throws -> Self? {
        guard first.route == last.route else { throw SandboxError.wrongSession }
        let a = first.readback, b = last.readback
        guard first.stop == nil, last.stop == nil,
              last.sequence > first.sequence, last.sequence - first.sequence == 1, first.cpuIdle, last.cpuIdle,
              !first.keyboardPending, !last.keyboardPending,
              let status = b.status, let pixels = b.pixels, let modifiers = b.modifiers,
              let presses = b.inputProgress?.presses, a.inputProgress?.presses == presses,
              a.pixels == pixels, a.modifiers == modifiers, a.status?.displayOn == status.displayOn,
              a.status?.contrast == status.contrast, a.status?.annunciators == status.annunciators,
              a.stack == b.stack, a.paper == b.paper, a.protectedState == b.protectedState else { return nil }
        let display = try SandboxDisplay.read(pixels: pixels, displayOn: status.displayOn, modifiers: modifiers)
        let captured: [Data]?
        if case let .captured(levels) = b.stack { captured = levels } else { captured = nil }
        return Self(route: last.route, sequence: last.sequence, display: display, pixels: pixels,
                    status: status, stack: display.kind == .mainStack ? captured : nil, capturedStack: captured,
                    protectedState: b.protectedState, presses: presses, usage: last.usage, paper: b.paper)
    }
}

extension CalculatorSandbox {
    /// Observe twice without waking the device. A cold boot can briefly present an uninitialized LCD.
    nonisolated func readScreen(
        on route: SandboxRoute, timeout: Duration? = nil, coldBoot: Bool = false, batch: UUID? = nil,
        following reply: SandboxObservation? = nil
    ) async throws -> SandboxScreen {
        let deadline = ContinuousClock.now + (timeout ?? (coldBoot ? SandboxLimits.bootRead : .seconds(5)))
        var previous = reply
        // A completed gesture already supplies a first read. Sample again
        // after release instead of restarting a full polling cycle.
        let interval = Duration.milliseconds(reply == nil ? 120 : 20)
        while ContinuousClock.now < deadline {
            try Task.checkCancellation()
            if previous != nil { try await Task.sleep(until: min(deadline, ContinuousClock.now + interval), clock: .continuous) }
            let current = try await perform(.observe, on: route, batch: batch)
            guard current.stop == nil else { throw SandboxError.requiresRestore }
            guard ContinuousClock.now < deadline else { break }
            if let previous, let screen = try SandboxScreen.stable(previous, current),
               !coldBoot || (screen.status.displayOn && screen.pixels.contains(1)) {
                try await requireCurrent(screen)
                try Task.checkCancellation()
                guard ContinuousClock.now < deadline else { break }
                return screen
            }
            previous = current
        }
        throw SandboxError.busy
    }
}
