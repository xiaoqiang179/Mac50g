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
        var remaining = SandboxSegment.maximumContacts
        segments = try groups.map { group in
            guard case let .array(actions) = group, !actions.isEmpty, actions.count <= remaining else {
                throw SandboxError.invalidBatch
            }
            remaining -= actions.count
            return try actions.map { action in
                guard case let .object(values) = action, case let .string(name)? = values["key"],
                      let key = HP50gKey(rawValue: name) else { throw SandboxError.invalidGesture }
                if values.count == 1 { return .tap(key) }
                guard values.count == 2, case let .number(duration)? = values["ms"],
                      let milliseconds = Int(exactly: duration) else { throw SandboxError.invalidGesture }
                let hold = SandboxGesture.hold(key, milliseconds: milliseconds)
                try hold.validate()
                return hold
            }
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
