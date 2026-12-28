import Foundation
import Mac50gHost

/// Attach a live label to the first physical key of a segment. An Alpha letter on F1–F6 has no such dependency.
struct SandboxExpectation: Codable, Sendable {
    var kind: SandboxDisplay.Kind?
    var modifiers: UInt8?
    var focus: SandboxDisplay.Focus?
    var label: String?
    var program: SandboxUserRPL.Location?

    func validate(for first: SandboxGesture) throws {
        if let modifiers, modifiers > 7 { throw SandboxError.invalidBatch }
        if let label {
            guard first.keys.count == 1, let key = first.keys.first,
                  HP50gKeyboardLayout.softRow.contains(where: { $0.key == key }),
                  !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, label.utf8.count <= 64 else {
                throw SandboxError.invalidBatch
            }
        }
    }

    func matches(_ display: SandboxDisplay, top: Data?, for first: SandboxGesture) -> Bool {
        if let kind, display.kind != kind { return false }
        if let modifiers, display.modifiers != modifiers { return false }
        if let focus, display.focus != focus { return false }
        if let program, !program.matches(display, top: top) { return false }
        if let label {
            guard display.modifiers == (modifiers ?? 0),
                  let slot = display.softKeys.first(where: { $0.key == first.keys.first }),
                  slot.state == .labeled, slot.label == label else { return false }
        }
        return true
    }
}

struct SandboxSegment: Sendable {
    static let maximumContacts = 64
    let gestures: [SandboxGesture]
    var expecting: SandboxExpectation?

    static func keys(_ keys: [HP50gKey], expecting: SandboxExpectation? = nil) -> Self {
        Self(gestures: keys.map(SandboxGesture.tap), expecting: expecting)
    }

    static func validate(_ segments: [Self]) throws {
        guard (1...8).contains(segments.count) else { throw SandboxError.invalidBatch }
        var contacts = 0, milliseconds = 0
        for segment in segments {
            guard let first = segment.gestures.first else { throw SandboxError.invalidBatch }
            try segment.expecting?.validate(for: first)
            for gesture in segment.gestures {
                try gesture.validate()
                contacts += gesture.keys.count
                milliseconds += gesture.milliseconds + (gesture.keys.count - 1) * 120
                guard contacts <= maximumContacts, milliseconds <= 12_000 else { throw SandboxError.invalidBatch }
            }
        }
    }
}

struct SandboxBatchResult: Sendable {
    enum Outcome: Equatable, Sendable {
        case completed, screenChanged, romError, prompt, timedOut, stopped(SandboxStop)
    }

    let requested: Int
    var algebraicValue: String?
    var submitted = 0
    var edges: [SandboxMatrixEdge] = []
    // A complete gesture proves release. Only the screen, raw objects and tape can establish its effect.
    var confirmed: [SandboxGesture] = []
    var evaluation: SandboxUserRPL.Evaluation?
    var screen: SandboxScreen?
    var outcome = Outcome.completed
}

extension CalculatorSandbox {
    func run(_ segments: [SandboxSegment], on route: SandboxRoute) async throws -> SandboxBatchResult {
        try Task.checkCancellation()
        try SandboxSegment.validate(segments)
        let batch = try beginBatch(on: route)
        defer { endBatch(batch) }
        let deadline = ContinuousClock.now + .seconds(30)
        var result = SandboxBatchResult(requested: segments.reduce(0) { $0 + $1.gestures.count })

        func observe(afterInput: Bool = false) async throws -> SandboxScreen {
            let remaining = ContinuousClock.now.duration(to: deadline)
            let timeout = afterInput ? SandboxLimits.computationRead : .seconds(10)
            return try await readScreen(on: route, timeout: min(remaining, timeout), batch: batch)
        }

        do {
            var screen = try await observe()
            result.screen = screen
            for (position, segment) in segments.enumerated() {
                for (index, gesture) in segment.gestures.enumerated() {
                    try Task.checkCancellation()
                    let expectation = index == 0 ? segment.expecting : nil
                    if let expectation, !expectation.matches(screen.display, top: screen.stack?.first, for: gesture) {
                        result.outcome = .screenChanged
                        return result
                    }
                    guard ContinuousClock.now < deadline else { throw SandboxError.busy }
                    // Send just one gesture. A ROM error in a predictable segment must not be dismissed by its suffix.
                    let reply: SandboxObservation
                    do {
                        reply = try await perform(.gesture(gesture, expecting: expectation), on: route, batch: batch)
                    } catch SandboxError.screenChanged {
                        result.outcome = .screenChanged
                        result.screen = try await observe()
                        return result
                    }
                    result.submitted += 1
                    result.screen = nil
                    result.edges += reply.edges
                    if let reason = reply.stop {
                        result.outcome = .stopped(reason)
                        return result
                    }
                    result.confirmed.append(gesture)
                    if gesture == .tap(.evaluate),
                       let evaluation = SandboxUserRPL.Evaluation(screen, at: result.confirmed.count) {
                        result.evaluation = evaluation
                    }
                    let priorDisplay = screen
                    screen = try await observe(afterInput: true)
                    result.screen = screen
                    if result.confirmed.count == result.requested {
                        result.algebraicValue = SandboxAlgebraic.value(before: priorDisplay, after: screen, gesture: gesture)
                    }
                    if screen.display.kind == .error {
                        result.outcome = .romError
                        return result
                    }
                    if screen.display.kind == .prompt {
                        if index + 1 == segment.gestures.count, position + 1 < segments.count,
                           segments[position + 1].expecting?.kind == .prompt { continue }
                        result.outcome = .prompt
                        return result
                    }
                }
            }
        } catch SandboxError.requiresRestore {
            let halt = try await perform(.observe, on: route, batch: batch)
            guard let reason = halt.stop else { throw SandboxError.invalidFrame }
            result.outcome = .stopped(reason)
            result.screen = nil
        } catch {
            guard error is CancellationError || (error as? SandboxError) == .busy else { throw error }
            // Cancellation between gestures can land inside EVAL. Park the same worker without resending the key.
            if result.submitted > 0 {
                let halt = try await Task {
                    try await self.perform(.interruptExecution, on: route, batch: batch)
                }.value
                guard halt.paused, !halt.keyboardPending else { throw SandboxError.inputFailed }
            }
            result.screen = nil
            result.outcome = error is CancellationError ? .stopped(.interrupted) : .timedOut
        }
        return result
    }
}
