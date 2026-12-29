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
                let sample = session.copyCalculatorReadback(includingProtection: true)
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
        // A copy stays frozen until its first gesture. Use its first
        // observation immediately as one of the two stable samples.
        let initial = try await sandbox.perform(.observe, on: route)
        var screen = try await sandbox.readScreen(on: route, following: initial)
        guard screen.display.modifiers == 0, screen.capturedPaper?.data.isEmpty == true,
              let sourceStamp = PreviewEvidence.stamp(source),
              try PreviewEvidence.stamp(screen) == sourceStamp else { throw SandboxError.invalidSnapshot }

        var receipts: [[String: ControlJSONValue]] = []
        for gestures in segments {
            let start = screen
            var path: [String] = []
            for gesture in gestures {
                try checkOwner()
                let reply = try await sandbox.perform(.gesture(gesture), on: route)
                guard reply.stop == nil, reply.edges == gesture.edges else { throw SandboxError.inputFailed }
                let next = try await sandbox.readScreen(on: route, timeout: .seconds(4), following: reply)
                try checkOwner()
                try PreviewEvidence.validate(next, after: screen)
                path.append(try PreviewEvidence.stamp(next))
                screen = next
            }
            receipts.append(try PreviewEvidence.receipt(from: start, to: screen, path: path))
        }

        // Manual input stays available throughout the preview. Never return a
        // measurement for stale data, even if the user re-entered identical values.
        let fresh = try await liveSample()
        guard PreviewEvidence.stamp(fresh) == sourceStamp, source.paper == fresh.paper else {
            throw SandboxError.screenChanged
        }
        return receipts
    }
}
