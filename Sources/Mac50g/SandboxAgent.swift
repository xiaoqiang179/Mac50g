import Foundation
import Mac50gHost

/// Only this adapter owns the helper. Export goes through the local document chooser.
@MainActor
final class SandboxAgent {
    private let foreground: EmulatorSession
    private let sandbox: CalculatorSandbox
    private weak var documents: CalculatorDocumentCoordinator?
    private weak var controlService: CalculatorControlService?
    private let taskControlled: Bool
    private var registeredTask: UUID?
    private var route: SandboxRoute?
    private var checkpoints: [(name: String, handle: SandboxCheckpoint)] = []
    private var inFlight = false
    private var generation: UInt64 = 0

    #if DEBUG
    // The isolated host checks for orphaned helpers without disclosing process IDs to Node.
    var processIdentifier: Int32? { sandbox.processIdentifier }
    #endif

    init(foreground: EmulatorSession, executableURL: URL? = Bundle.main.executableURL,
         documents: CalculatorDocumentCoordinator? = nil, controlService: CalculatorControlService? = nil) {
        self.foreground = foreground
        self.documents = documents
        self.controlService = controlService
        taskControlled = controlService != nil
        sandbox = CalculatorSandbox(executableURL: executableURL)
    }

    func stop() {
        if let registeredTask { controlService?.endControlTask(registeredTask) }
        registeredTask = nil
        generation &+= 1
        retire()
    }

    private func retire() {
        sandbox.stop()
        route = nil
        checkpoints.removeAll()
    }

    func respond(to data: Data, willDispatch: () -> Void = {}) async throws -> Data {
        try Task.checkCancellation()
        guard !inFlight else { throw SandboxError.busy }
        guard data.count <= 32 * 1024 else { throw SandboxError.invalidFrame }
        // Task lifecycle belongs to the trusted sidecar. No model-dispatched device action can register a writer.
        if let fields = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let action = fields["action"] as? String, action == "beginControl" || action == "endControl" {
            guard let controlService, fields.count == 2, let text = fields["controlTaskID"] as? String,
                  let id = UUID(uuidString: text) else { throw SandboxError.accessDenied }
            if action == "beginControl" {
                guard controlService.beginControlTask(id) else { throw SandboxError.accessDenied }
                registeredTask = id
            } else if registeredTask == id {
                // An already revoked task may finish after its replacement. Never touch the new lease.
                controlService.endControlTask(id)
                registeredTask = nil
            }
            return Data(#"{"ok":true}"#.utf8)
        }
        let request: SandboxAgentRequest
        do {
            request = try JSONDecoder().decode(SandboxAgentRequest.self, from: data)
        } catch let error as SandboxError {
            throw error
        } catch {
            throw SandboxError.invalidFrame
        }

        // Keep the reservation through recognition and encoding, including the gaps between worker requests.
        inFlight = true
        let current = generation
        defer {
            inFlight = false
            // A cancelled exchange or an exited helper invalidates all handles, even before the next start.
            if current != generation || sandbox.processIdentifier == nil { retire() }
        }
        do {
            // Conversation cleanup remains possible after its foreground task has finished.
            switch request.action {
            case .close: break
            default: try requireActiveTask()
            }
            if case let .handoff(source, openDocument) = request.action {
                // The product transfers a method for a new foreground execution. Keep legacy fixtures isolated.
                guard !taskControlled else { throw SandboxError.accessDenied }
                let active = try activeRoute(for: request.owner)
                guard active.launch.instanceID == source.instance, active.sessionID == source.session,
                      active.stateRevision == source.revision else { throw SandboxError.wrongSession }
                willDispatch()
                try await sandbox.verifySource(on: active, expectedSequence: source.sequence)
                try Task.checkCancellation()
                guard current == generation else { throw SandboxError.wrongSession }
                if !openDocument { return try JSONEncoder().encode(["ready": true]) }
                guard let documents, documents.current != nil else { throw SandboxError.accessDenied }
                let opened = await documents.openSandbox {
                    // A native panel pumps the main run loop. Check the owner again after the user responds.
                    try Task.checkCancellation()
                    guard current == self.generation, self.route == active else { throw SandboxError.wrongSession }
                    let file = try await self.sandbox.takeDocument(on: active, expectedSequence: source.sequence)
                    guard current == self.generation else { throw SandboxError.wrongSession }
                    self.retire()
                    return file
                }
                // Saving can succeed before the user cancels the separate switch. Release stale handles then too.
                return try JSONEncoder().encode(["opened": opened, "retired": sandbox.processIdentifier == nil])
            }
            let reply = try await execute(request, willDispatch: willDispatch)
            try Task.checkCancellation()
            guard current == generation else { throw SandboxError.wrongSession }
            guard var reply else { return Data("{}".utf8) }
            try requireActiveTask()
            if !taskControlled, documents?.current != nil { reply.canOpenDocument = true }
            let encoder = JSONEncoder()
            encoder.outputFormatting = .withoutEscapingSlashes
            return try encoder.encode(reply)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as SandboxError {
            throw error
        } catch {
            // Never return a host path, Swift diagnostic or partial image on the private channel.
            throw SandboxError.invalidFrame
        }
    }

    private func requireActiveTask() throws {
        guard taskControlled else { return }
        guard let registeredTask, controlService?.ownsControlTask(registeredTask) == true else {
            throw SandboxError.accessDenied
        }
    }

    // Mark the boundary before the first possible device or lifecycle effect.
    // Argument and ownership failures before it are safe to revise independently of their names.
    private func execute(_ request: SandboxAgentRequest, willDispatch: () -> Void) async throws -> Receipt? {
        switch request.action {
        case .handoff: throw SandboxError.invalidFrame
        case .start(let copyTask):
            if let copyTask {
                guard let controlService, registeredTask == copyTask, controlService.ownsControlTask(copyTask),
                      let sessionID = foreground.copyCalculatorReadback().identity?.id else {
                    throw SandboxError.accessDenied
                }
                let approval = controlService.approveCopy(to: sandbox, owner: request.owner,
                                                          sessionID: sessionID, taskID: copyTask)
                willDispatch()
                let next = try await sandbox.start(for: request.owner, from: foreground, access: .readWrite, copy: approval)
                route = next
                checkpoints.removeAll()
                // A copied calculator may be powered off. Observing it must not wake or reset it.
                do {
                    let copied = try await observe(next, legends: true)
                    guard controlService.ownsControlTask(copyTask), !Task.isCancelled else { throw SandboxError.accessDenied }
                    return copied
                } catch {
                    retire()
                    throw error
                }
            }
            let fresh = route?.launch.owner.conversationID != request.owner.conversationID
            willDispatch()
            if fresh {
                retire()
                route = try await sandbox.start(for: request.owner, from: foreground, access: .readWrite)
            } else if let active = route, active.launch.owner != request.owner {
                route = try await sandbox.continueSession(on: active, for: request.owner, access: .readWrite).route
            }
            return try await observe(try activeRoute(for: request.owner), coldBoot: fresh, legends: true)
        case .close:
            if route != nil { _ = try activeRoute(for: request.owner) }
            willDispatch()
            retire()
            return nil
        case .observe:
            let active = try activeRoute(for: request.owner)
            willDispatch()
            return try await observe(active)
        case .restart:
            let active = try activeRoute(for: request.owner)
            willDispatch()
            let next = try await sandbox.restart(on: active, from: foreground)
            checkpoints.removeAll()
            route = next
            return try await observe(next, coldBoot: true, legends: true)
        case .save:
            let active = try activeRoute(for: request.owner)
            willDispatch()
            // The second sample is captured atomically with the checkpoint. A later read could describe
            // a different cursor, completed operation or paper roll by the time the model sees the name.
            let previous = try await sandbox.perform(.observe, on: active)
            let saved = try await sandbox.perform(.saveCheckpoint, on: active)
            guard let handle = saved.checkpoint else { throw SandboxError.invalidSnapshot }
            let name = UUID().uuidString.lowercased()
            // Mirror the helper's eight slots even if the screen changed during this save.
            if checkpoints.count == 8 { checkpoints.removeFirst() }
            checkpoints.append((name, handle))
            guard let screen = try SandboxScreen.stable(previous, saved) else { throw SandboxError.busy }
            try sandbox.requireCurrent(screen)
            var reply = try Receipt(screen: screen)
            reply.checkpoint = name
            return reply
        case let .restore(name):
            let active = try activeRoute(for: request.owner)
            guard let index = checkpoints.firstIndex(where: { $0.name == name }) else {
                throw SandboxError.staleCheckpoint
            }
            willDispatch()
            let restored = try await sandbox.restore(checkpoints[index].handle, on: active)
            guard route == active else { throw SandboxError.wrongSession }
            checkpoints.removeSubrange((index + 1)...)
            route = restored.route
            return try await observe(restored.route)
        case let .run(segments):
            let active = try activeRoute(for: request.owner)
            willDispatch()
            let batch = try await sandbox.run(segments, on: active)
            try Task.checkCancellation()
            var reply: Receipt
            if let screen = batch.screen {
                try sandbox.requireCurrent(screen)
                reply = try Receipt(screen: screen)
            } else {
                // A frozen or timed-out machine has usage and a sequence, but no reliable result.
                let sample = try await sandbox.perform(.observe, on: active)
                reply = Receipt(route: active, sequence: sample.sequence, usage: sample.usage)
            }
            reply.record(batch)
            return reply
        }
    }

    private func activeRoute(for owner: SandboxOwner) throws -> SandboxRoute {
        guard let route, route.launch.owner == owner else { throw SandboxError.wrongSession }
        return route
    }

    private func observe(_ route: SandboxRoute, coldBoot: Bool = false, legends: Bool = false) async throws -> Receipt {
        var reply: Receipt
        do {
            let screen = try await sandbox.readScreen(on: route, coldBoot: coldBoot)
            try sandbox.requireCurrent(screen)
            reply = try Receipt(screen: screen)
        } catch SandboxError.requiresRestore {
            let sample = try await sandbox.perform(.observe, on: route)
            guard let reason = sample.stop else { throw SandboxError.invalidFrame }
            reply = Receipt(route: route, sequence: sample.sequence, usage: sample.usage)
            reply.outcome = "stopped"
            reply.stop = reason
        }
        if legends { reply.legends = SandboxKeyLegends.all }
        return reply
    }
}

// Explicitly project only the clean device's evidence. Never encode a machine snapshot or a helper request.
private struct Receipt: Encodable {
    var canOpenDocument: Bool?
    let role: String
    let conversation: String
    let task: UInt64
    let instance: String
    let session: String
    let revision: UInt64
    let sequence: UInt64
    let usage: SandboxUsage
    var outcome = "completed"
    var stop: SandboxStop?
    var checkpoint: String?
    var requested = 0
    var algebraicValue: String?
    var submitted = 0
    var confirmed: [[HP50gKey]] = []
    var edges: [SandboxMatrixEdge] = []
    var evaluation: SandboxUserRPL.Evaluation?
    var display: SandboxDisplay?
    var png: Data?
    var stack: [Data]?
    var paper: Data?
    var paperID: String?
    var paperText: String?
    var paperLines: Int?
    var graphicsLines: Int?
    var legends: [SandboxKeyLegend]?

    init(route: SandboxRoute, sequence: UInt64, usage: SandboxUsage) {
        role = route.role
        conversation = route.launch.owner.conversationID.uuidString.lowercased()
        task = route.launch.owner.taskRevision
        instance = route.launch.instanceID.uuidString.lowercased()
        session = route.sessionID.uuidString.lowercased()
        revision = route.stateRevision
        self.sequence = sequence
        self.usage = usage
    }

    init(screen: SandboxScreen) throws {
        self.init(route: screen.route, sequence: screen.sequence, usage: screen.usage)
        display = screen.display
        png = try screen.png(scale: 4)
        stack = screen.stack
        if let roll = screen.capturedPaper {
            let lines = HP82240PaperTextDecoder.decode(roll.data)
            paper = roll.data
            paperID = roll.id.uuidString.lowercased()
            paperText = lines.map(\.text).joined(separator: "\n")
            paperLines = lines.count
            graphicsLines = lines.filter(\.containsGraphics).count
        }
    }

    mutating func record(_ batch: SandboxBatchResult) {
        requested = batch.requested
        submitted = batch.submitted
        confirmed = batch.confirmed.map(\.keys)
        edges = batch.edges
        if batch.screen != nil { evaluation = batch.evaluation }
        switch batch.outcome {
        case .completed:
            outcome = "completed"
            algebraicValue = batch.algebraicValue
        case .screenChanged: outcome = "screenChanged"
        case .romError: outcome = "romError"
        case .prompt: outcome = "prompt"
        case .timedOut: outcome = "timedOut"
        case let .stopped(reason):
            outcome = "stopped"
            stop = reason
        }
    }
}
