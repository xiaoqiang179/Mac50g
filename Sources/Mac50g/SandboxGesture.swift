import Foundation
import Mac50gHost
import os

/// One atomic physical gesture. A caller cannot leave a key down across requests.
enum SandboxGesture: Codable, Equatable, Sendable {
    case tap(HP50gKey)
    case hold(HP50gKey, milliseconds: Int)
    case chord([HP50gKey], milliseconds: Int = 60)

    var keys: [HP50gKey] {
        switch self {
        case let .tap(key), let .hold(key, _): [key]
        case let .chord(keys, _): keys
        }
    }

    var milliseconds: Int {
        switch self {
        case .tap: 60
        case let .hold(_, duration), let .chord(_, duration): duration
        }
    }

    func validate() throws {
        if case let .chord(keys, _) = self, !(2...3).contains(keys.count) { throw SandboxError.invalidGesture }
        guard (50...1_500).contains(milliseconds), targets.count == keys.count,
              Set(targets).count == keys.count else { throw SandboxError.invalidGesture }
    }

    private var targets: [KeyboardMatrixKey] { keys.flatMap { KeyboardMatrixKey.targets(for: $0) } }

    var edges: [SandboxMatrixEdge] {
        targets.map { SandboxMatrixEdge($0, pressed: true) } +
            targets.reversed().map { SandboxMatrixEdge($0, pressed: false) }
    }

    func accepts(_ actual: [SandboxMatrixEdge], interrupted: Bool) -> Bool {
        if !interrupted { return actual == edges }
        // The worker's cancellation barrier releases the keys still held in matrix order.
        let downs = actual.prefix(while: \.pressed)
        let ups = actual.dropFirst(downs.count)
        guard downs.count <= keys.count, edges.starts(with: downs), ups.count == downs.count else { return false }
        return downs.allSatisfy { down in
            ups.contains { !$0.pressed && $0.row == down.row && $0.mask == down.mask }
        }
    }
}

/// Only the helper installs this recorder. The worker calls it after a successful C ABI write.
@MainActor
final class SandboxKeyboard {
    private let trace = OSAllocatedUnfairLock(initialState: [SandboxMatrixEdge]())

    func attach(to session: EmulatorSession) {
        session.setMatrixObserver { [trace] edge in trace.withLock { $0.append(SandboxMatrixEdge(edge)) } }
    }

    func drain() -> [SandboxMatrixEdge] {
        trace.withLock { events in
            defer { events.removeAll(keepingCapacity: true) }
            return events
        }
    }

    func play(_ gesture: SandboxGesture, on session: EmulatorSession, id: UUID,
              check: () async throws -> Void) async throws {
        let sample = session.copyCalculatorReadback()
        guard sample.identity?.id == id, sample.status?.keyboardPending == false,
              let before = sample.inputProgress, trace.withLock({ $0.isEmpty }) else {
            throw SandboxError.inputFailed
        }
        let expected = gesture.edges
        let deadline = ContinuousClock.now + .seconds(3)
        func wait(until time: ContinuousClock.Instant? = nil, edges: Int = 0) async throws {
            repeat {
                try await check()
                guard ContinuousClock.now < deadline else { throw SandboxError.inputFailed }
                if let time {
                    if ContinuousClock.now >= time { return }
                } else if trace.withLock({ $0.count >= edges }) {
                    guard trace.withLock({ $0 == Array(expected.prefix(edges)) }) else { throw SandboxError.inputFailed }
                    return
                }
                try await Task.sleep(for: .milliseconds(5))
            } while true
        }

        try await check()
        if case let .tap(key) = gesture {
            guard session.enqueueControlTap(key, holdMilliseconds: 60, sessionID: id) else {
                throw SandboxError.inputFailed
            }
            try await wait(edges: 2)
        } else {
            // Keep each edge visible to the ROM scanner. Measure the hold from the last accepted down.
            let keys = gesture.keys
            for (index, key) in (keys + keys.reversed()).enumerated() {
                session.holdKey(key, down: index < keys.count)
                try await wait(edges: index + 1)
                if index + 1 < expected.count {
                    let delay = index + 1 == keys.count ? gesture.milliseconds : 60
                    try await wait(until: .now + .milliseconds(delay))
                }
            }
        }
        let final = session.copyCalculatorReadback()
        guard final.status?.keyboardPending == false,
              final.inputProgress?.presses == before.presses + UInt64(gesture.keys.count) else {
            throw SandboxError.inputFailed
        }
        if case .tap = gesture, final.inputProgress?.confirms(1, since: before) != true {
            throw SandboxError.inputFailed
        }
    }
}
