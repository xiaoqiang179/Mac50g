import Foundation
import Mac50gHost

/// One local approval for the observed foreground session. Never encode it or infer it from Auto-run.
@MainActor
final class SandboxCopyApproval {
    let owner: SandboxOwner
    let sessionID: UUID
    let control: CalculatorControlHandler
    let taskID: UUID?

    init(owner: SandboxOwner, sessionID: UUID, through control: CalculatorControlHandler, taskID: UUID? = nil) {
        self.owner = owner
        self.sessionID = sessionID
        self.control = control
        self.taskID = taskID
    }
}

/// Compare the restored device before its first instruction. Never transfer a user roll with the machine.
struct SandboxMachineImage: Sendable {
    let envelope: Data
    let pixels: [UInt8]
    let status: CalculatorReadback.Status
    let stack: ControlStackReadback
    let modifiers: UInt8?

    init?(_ bytes: Data, rom: Data, readback: CalculatorReadback) {
        guard let pixels = readback.pixels, let status = readback.status,
              status.cpuIdle, !status.keyboardPending else { return nil }
        envelope = MachineStateStore.encodeEnvelope(rom: rom, payload: bytes)
        self.pixels = pixels
        self.status = status
        stack = readback.stack
        modifiers = readback.modifiers
    }

    func matches(_ restored: CalculatorReadback) -> Bool {
        restored.pixels == pixels && restored.stack == stack && restored.status == status &&
            restored.modifiers == modifiers
    }
}

/// A checkpoint stays in the process that owns the printer. Only the handle crosses the socket.
struct SandboxSavedState: Sendable {
    let machine: SandboxMachineImage
    let printer: HP82240PrinterPipeline.Checkpoint
    let readback: CalculatorReadback
}

struct SandboxCheckpoint: Codable, Equatable, Sendable {
    let id: UUID
    let instanceID: UUID
    let conversationID: UUID

    func validate(for launch: SandboxLaunch) throws {
        guard instanceID == launch.instanceID, conversationID == launch.owner.conversationID else {
            throw SandboxError.staleCheckpoint
        }
    }
}

/// Retain the rollback boundary for diagnostics without copying abandoned objects or paper into later replies.
struct SandboxRestoration: Sendable {
    let previous: SandboxRoute
    let checkpoint: SandboxCheckpoint
    let current: SandboxRoute
}

// This response exists only on the private app-to-helper channel. A normal observation
// and the agent's evidence have no field capable of carrying a calculator document.
enum SandboxHandoff: String, Codable, Sendable {
    case verifySource, takeDocument
}

struct SandboxHandoffReply: Codable, Sendable {
    let route: SandboxRoute
    let sequence: UInt64
    let operation: SandboxHandoff
    var failure: SandboxError?
    var document: Data?
}

extension CalculatorReadback {
    /// Match the published result even in a menu where no RPN stack was reported to the model.
    /// Idle timers can advance the cycle counter without changing the calculator's evidence.
    func matchesSandboxSource(_ previous: Self) -> Bool {
        guard let status, let prior = previous.status, let identity,
              status.cpuIdle, prior.cpuIdle, !status.keyboardPending, !prior.keyboardPending,
              let presses = inputProgress?.presses, let pixels, let modifiers else { return false }
        return identity.id == previous.identity?.id && presses == previous.inputProgress?.presses &&
            status.displayOn == prior.displayOn && status.contrast == prior.contrast &&
            status.annunciators == prior.annunciators && modifiers == previous.modifiers &&
            pixels == previous.pixels && stack == previous.stack && paper == previous.paper
    }
}
