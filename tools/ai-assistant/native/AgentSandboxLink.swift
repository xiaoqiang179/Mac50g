import Darwin
import Foundation

/// The app, never the page, selects the controller for this connection.
@MainActor
package protocol AgentSandboxDevice: AnyObject {
    func call(_ arguments: Data) async throws -> Data
    func stop()
}

package struct AgentSandboxFailure: Error {
    package let code: String
    package let beforeDispatch: Bool

    package init(_ code: String, beforeDispatch: Bool = false) {
        self.code = code
        self.beforeDispatch = beforeDispatch
    }
}

/// A single private MCP tool on an inherited full-duplex socket. Keep stdout for the sidecar URL.
/// There is no path, listener, document handle or forwarding to the foreground control service.
@MainActor
package final class AgentSandboxLink {
    private let device: any AgentSandboxDevice
    private let file: FileHandle
    private let writer = DispatchQueue(label: "Mac50g.AgentSandboxLink.write")
    private var initialized = false
    private var ready = false
    private var closed = false
    private var onRetired: (() -> Void)?
    private var pending: (id: Int, task: Task<Void, Never>)?
    private var lastID = -1

    package init(device: any AgentSandboxDevice, process: Process) throws {
        var pair: [Int32] = [-1, -1]
        guard socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0 else { throw AgentSandboxFailure("disconnected") }
        let host = FileHandle(fileDescriptor: pair[0], closeOnDealloc: true)
        let client = FileHandle(fileDescriptor: pair[1], closeOnDealloc: true)
        var enabled: Int32 = 1
        guard fcntl(pair[0], F_SETFD, FD_CLOEXEC) == 0, fcntl(pair[1], F_SETFD, FD_CLOEXEC) == 0,
              setsockopt(pair[0], SOL_SOCKET, SO_NOSIGPIPE, &enabled, socklen_t(MemoryLayout<Int32>.size)) == 0 else {
            throw AgentSandboxFailure("disconnected")
        }
        self.device = device
        file = host
        process.standardInput = client
        // Read notifications during a long operation. Never wait for socket I/O on the main actor.
        let reader = DispatchQueue(label: "Mac50g.AgentSandboxLink.read")
        Task { [weak self] in
            var buffer = Data()
            while self?.closed == false {
                let chunk: Data? = await withCheckedContinuation { completion in
                    reader.async {
                        // A short RPC frame must not wait for the remaining bytes of a FileHandle read.
                        var bytes = [UInt8](repeating: 0, count: 16_384)
                        var count: Int
                        repeat { count = recv(host.fileDescriptor, &bytes, 16_384, 0) }
                        while count < 0 && errno == EINTR
                        completion.resume(returning: count > 0 ? Data(bytes.prefix(count)) : nil)
                    }
                }
                guard let chunk, !chunk.isEmpty else { break }
                buffer.append(chunk)
                guard buffer.count <= 128 * 1024 else { break }
                while let end = buffer.firstIndex(of: 10) {
                    guard let self, !self.closed else { return }
                    let line = buffer[..<end]
                    buffer.removeSubrange(...end)
                    do { try self.receive(line) }
                    catch { self.stop(); return }
                }
            }
            self?.stop()
        }
    }

    package func cancel() { pending?.task.cancel() }

    /// Only the outstanding document reply may leave this link. The sidecar closes its end after flushing the log.
    package func retireAfterReply(_ completion: @escaping () -> Void) {
        guard !closed, pending != nil, onRetired == nil else { completion(); return }
        onRetired = completion
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(5))
            self?.stop()
        }
    }

    package func stop() {
        guard !closed else { return }
        closed = true
        cancel()
        pending = nil
        // Wake the reader and any blocked writer before releasing their shared descriptor.
        shutdown(file.fileDescriptor, SHUT_RDWR)
        device.stop()
        let completion = onRetired
        onRetired = nil
        completion?()
    }

    private func receive(_ data: Data) throws {
        guard onRetired == nil else { return }
        guard let request = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              request["jsonrpc"] as? String == "2.0", let method = request["method"] as? String else {
            throw AgentSandboxFailure("invalidFrame")
        }
        let params = request["params"] as? [String: Any]
        if method == "notifications/initialized", initialized {
            ready = true
            return
        }
        if method == "notifications/cancelled" {
            if let id = params?["requestId"] as? Int, pending?.id == id { cancel() }
            return
        }
        // The bundled SDK issues increasing numeric IDs. Never execute a replay on this pipe.
        guard let id = request["id"] as? Int, id > lastID else { throw AgentSandboxFailure("invalidFrame") }
        lastID = id
        switch method {
        case "initialize" where !initialized:
            initialized = true
            send(id, result: ["protocolVersion": "2025-11-25", "capabilities": ["tools": [:] as [String: Any]],
                              "serverInfo": ["name": "Mac50g-Sandbox", "version": "1"]])
        case "ping":
            send(id, result: [:])
        case "tools/list" where ready:
            send(id, result: ["tools": [["name": "sandbox", "inputSchema": ["type": "object"]]]])
        case "tools/call" where ready:
            guard params?["name"] as? String == "sandbox", let body = params?["arguments"] as? [String: Any] else {
                send(id, error: -32602)
                return
            }
            guard pending == nil else { failure(id, "busy", beforeDispatch: true); return }
            let encoded = try JSONSerialization.data(withJSONObject: body)
            let task = Task { [weak self, device] in
                guard let self, !self.closed else { return }
                defer { self.pending = nil }
                do {
                    try Task.checkCancellation()
                    let answer = try await device.call(encoded)
                    try Task.checkCancellation()
                    guard let value = try JSONSerialization.jsonObject(with: answer) as? [String: Any] else {
                        throw AgentSandboxFailure("invalidFrame")
                    }
                    self.send(id, result: ["content": [], "structuredContent": value])
                } catch {
                    // Never forward native error text, which can include user data or file paths.
                    let failure = error as? AgentSandboxFailure
                    self.failure(id, Task.isCancelled ? "cancelled" : failure?.code ?? "disconnected",
                                 beforeDispatch: failure?.beforeDispatch == true)
                }
            }
            pending = (id, task)
        default:
            send(id, error: -32601)
        }
    }

    private func failure(_ id: Int, _ code: String, beforeDispatch: Bool = false) {
        // A missing or late acknowledgement cannot establish that the device received no input.
        var result: [String: Any] = ["isError": true, "content": [["type": "text", "text": code]]]
        if beforeDispatch { result["structuredContent"] = ["inputSent": false] }
        send(id, result: result)
    }

    private func send(_ id: Int, result: [String: Any] = [:], error: Int? = nil) {
        guard !closed else { return }
        var reply: [String: Any] = ["id": id, "jsonrpc": "2.0"]
        if let error { reply["error"] = ["code": error, "message": "Invalid private operation"] }
        else { reply["result"] = result }
        guard let data = try? JSONSerialization.data(withJSONObject: reply, options: .withoutEscapingSlashes),
              data.count <= 2 << 20 else { stop(); return }
        writer.async { [weak self, file] in
            do { try file.write(contentsOf: data + Data([10])) }
            catch { Task { @MainActor in self?.stop() } }
        }
    }
}
