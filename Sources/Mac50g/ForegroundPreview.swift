import Foundation
import Mac50gHost

/// Measure observable effects on a disposable ROM copy. A preview never owns
/// foreground input and never replaces the user's private exploration session.
@MainActor
enum ForegroundPreview {
    static func measure(
        session: EmulatorSession, handler: CalculatorControlHandler, taskID: UUID?,
        sessionID: UUID, revision: UInt64, executable: URL, segments: [[SandboxGesture]]
    ) async throws -> [[String: ControlJSONValue]] {
        guard !segments.isEmpty else { throw SandboxError.invalidBatch }
        var contacts = 0
        for gestures in segments {
            try SandboxSegment.validate([.init(gestures: gestures)])
            contacts += gestures.reduce(0) { $0 + $1.keys.count }
            guard contacts <= SandboxSegment.maximumContacts else { throw SandboxError.invalidBatch }
        }

        let deadline = ContinuousClock.now + .seconds(20)
        func checkOwner() throws {
            try Task.checkCancellation()
            guard ContinuousClock.now < deadline else { throw SandboxError.busy }
            if let taskID, !handler.ownsControlTask(taskID) { throw SandboxError.accessDenied }
        }

        func liveSample() async throws -> CalculatorReadback {
            // An unlock can enqueue cancellation after the worker's last
            // sample. Observe until it drains without acquiring or cancelling
            // user input. A new session or physical edge invalidates the plan.
            let settle = min(deadline, ContinuousClock.now + .seconds(1))
            while ContinuousClock.now < settle {
                try checkOwner()
                guard handler.permitsManualInput else { throw SandboxError.busy }
                let sample = session.copyCalculatorReadback()
                guard sample.identity?.id == sessionID, sample.inputProgress?.presses == revision else {
                    throw SandboxError.wrongSession
                }
                guard let status = sample.status, status.displayOn else { throw SandboxError.busy }
                if status.cpuIdle && !status.keyboardPending {
                    guard sample.modifiers == 0, sample.pixels != nil, case .captured = sample.stack,
                          case .captured = sample.paper else { throw SandboxError.busy }
                    return sample
                }
                try await Task.sleep(for: .milliseconds(20))
            }
            throw SandboxError.busy
        }

        let source = try await liveSample()
        // A single byte of private printer output already disqualifies this proposal.
        let sandbox = CalculatorSandbox(executableURL: executable, limits: .init(paperBytes: 1, seconds: 4))
        let watchdog = Task { @MainActor in
            while !Task.isCancelled {
                do { try await Task.sleep(for: .milliseconds(100)) }
                catch { return }
                do {
                    try checkOwner()
                } catch {
                    sandbox.stop()
                    return
                }
            }
        }
        defer {
            watchdog.cancel()
            sandbox.stop()
        }

        let owner = SandboxOwner(conversationID: UUID(), taskRevision: 1)
        let copy = sandbox.approveCopy(for: owner, sessionID: sessionID, through: handler, taskID: taskID)
        let route = try await sandbox.start(for: owner, from: session, access: .readWrite, copy: copy)
        var screen = try await sandbox.readScreen(on: route)
        guard screen.display.kind == .mainStack, screen.display.modifiers == 0, screen.pixels == source.pixels,
              let initial = screen.stack, source.stack == .captured(initial), screen.capturedPaper?.data.isEmpty == true
        else { throw SandboxError.invalidSnapshot }

        var receipts: [[String: ControlJSONValue]] = []
        for gestures in segments {
            try checkOwner()
            let batch = try await sandbox.run([.init(gestures: gestures)], on: route)
            try checkOwner()
            guard batch.outcome == .completed, batch.confirmed == gestures,
                  batch.edges == gestures.flatMap(\.edges), batch.evaluation == nil, let next = batch.screen
            else { throw SandboxError.inputFailed }
            let singleTap: Bool
            if segments.count == 1, gestures.count == 1, case .tap = gestures[0] { singleTap = true }
            else { singleTap = false }
            receipts.append(try await receipt(before: screen, after: next, sandbox: sandbox, singleTap: singleTap))
            screen = next
        }

        // Manual input stays available throughout the preview. Never return a
        // measurement for stale data, even if the user re-entered identical values.
        let fresh = try await liveSample()
        guard source.stack == fresh.stack, source.pixels == fresh.pixels, source.paper == fresh.paper else {
            throw SandboxError.screenChanged
        }
        return receipts
    }

    private static func receipt(
        before: SandboxScreen, after: SandboxScreen, sandbox: CalculatorSandbox, singleTap: Bool
    ) async throws -> [String: ControlJSONValue] {
        let changes = try after.changes(since: before)
        guard let old = before.stack, after.display.modifiers == 0, after.status.displayOn,
              changes.appendedPaper?.isEmpty == true, after.usage.paperBytes == 0 else {
            throw SandboxError.screenChanged
        }
        let new: [Data]
        let navigation: Bool
        switch after.display.kind {
        case .mainStack:
            guard let levels = after.stack else { throw SandboxError.invalidFrame }
            new = levels
            navigation = !changes.softKeys.isEmpty
            // A soft-key page change must leave the complete area above its
            // seven-pixel strip unchanged, including the mode and directory.
            let lines = navigation ? HP50gGlyphMatcher.lcdHeight - 7 : HP50gGlyphMatcher.defaultHeaderLines
            let count = HP50gGlyphMatcher.lcdWidth * lines
            guard before.pixels.prefix(count) == after.pixels.prefix(count) else { throw SandboxError.screenChanged }
        case .menu, .form:
            guard singleTap, after.display.focus != nil || after.display.softKeys.contains(where: { $0.state == .labeled })
            else { throw SandboxError.screenChanged }
            // A panel deliberately hides operands. Compare its underlying
            // memory locally, never promote that sample to the user's stack.
            let first = try await sandbox.perform(.observe, on: after.route)
            let second = try await sandbox.perform(.observe, on: after.route)
            guard let stable = try SandboxScreen.stable(first, second), stable.pixels == after.pixels,
                  stable.display == after.display, stable.presses == after.presses,
                  try stable.changes(since: after).appendedPaper?.isEmpty == true,
                  case let .captured(levels) = second.readback.stack else { throw SandboxError.invalidSnapshot }
            new = levels
            navigation = true
        default:
            throw SandboxError.screenChanged
        }
        if navigation && (!singleTap || new != old) { throw SandboxError.screenChanged }
        // Only fingerprints cross the control channel. The caller must still
        // establish scope and verify each real input against the current device.
        func identities(_ levels: [Data]) -> ControlJSONValue {
            .array(levels.map { .string(MachineStateStore.hexDigest(of: $0)) })
        }
        var result = ["before": identities(old), "after": identities(new),
                      "lcd": .string(MachineStateStore.hexDigest(of: Data(after.pixels)))]
        if navigation { result["navigation"] = .bool(true) }
        return result
    }
}
