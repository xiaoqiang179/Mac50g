import Foundation
import Mac50gAIAssistant

extension SandboxAgent: AgentSandboxDevice {
    func call(_ arguments: Data) async throws -> Data {
        do {
            return try await respond(to: arguments)
        } catch let error as SandboxError {
            // Carry only a known code across the private link, never a native diagnostic or file path.
            throw AgentSandboxFailure(error.rawValue)
        }
    }
}
