import Foundation
import Mac50gHost
import os

/// Internal measurement RPC. It has no document, model-facing sandbox,
/// file or destination parameters. The client never supplies a snapshot.
struct InputPreviewRequest: Sendable {
    let sessionID: UUID
    let controlTaskID: UUID?
    let revision: UInt64
    let segments: [[SandboxGesture]]

    init(_ fields: [String: ControlJSONValue]) throws {
        guard case let .string(session)? = fields["sessionID"], let id = UUID(uuidString: session),
              case let .number(number)? = fields["revision"], let revision = UInt64(exactly: number),
              case let .array(groups)? = fields["segments"], !groups.isEmpty,
              groups.count <= SandboxSegment.maximumContacts else { throw SandboxError.invalidFrame }
        self.sessionID = id
        self.revision = revision
        if let task = fields["controlTaskID"] {
            guard case let .string(value) = task, let taskID = UUID(uuidString: value) else {
                throw SandboxError.accessDenied
            }
            controlTaskID = taskID
        } else { controlTaskID = nil }
        guard fields.count == (controlTaskID == nil ? 3 : 4) else { throw SandboxError.invalidFrame }
        // Rehearse exactly the same physical contacts as the private device,
        // including modifier chords. Charge each member of a chord.
        let encoded = try JSONEncoder().encode(groups)
        let input = try JSONDecoder().decode([[SandboxAgentRequest.Gesture]].self, from: encoded)
        var remaining = SandboxSegment.maximumContacts
        segments = try input.map { group in
            let actions = group.map(\.value)
            try SandboxSegment.validate([.init(gestures: actions)])
            remaining -= actions.reduce(0) { $0 + $1.keys.count }
            guard remaining >= 0 else { throw SandboxError.invalidBatch }
            return actions
        }
    }

    // The socket server has one blocking queue per connection. Do not wait on
    // the main actor or let a timed-out helper publish a successful receipt.
    func wait(_ operation: @escaping @MainActor @Sendable () async throws -> [[String: ControlJSONValue]]) throws -> ControlJSONValue {
        let done = DispatchSemaphore(value: 0)
        let reply = OSAllocatedUnfairLock<ControlJSONValue?>(initialState: nil)
        let task = Task { @MainActor in
            defer { done.signal() }
            if let receipts = try? await operation(), !Task.isCancelled {
                reply.withLock { $0 = .array(receipts.map(ControlJSONValue.object)) }
            }
        }
        guard done.wait(timeout: .now() + .seconds(25)) == .success,
              let value = reply.withLock({ $0 }) else {
            task.cancel()
            throw ControlRequestError.internalError("The requested effect could not be established.")
        }
        return value
    }
}
